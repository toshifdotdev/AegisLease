import crypto from "node:crypto";
import type { CreateBurnLinkInput, SecretEnvelope } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { redis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import { dispatchProjectWebhooks } from "../webhooks/webhook.service";
import { executeProjectKillSwitchInternal } from "../leases/lease.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { sha256Hex } from "../auth/crypto-auth";
import { decryptSecret, encryptSecret } from "../crypto/envelope";
import { keyring } from "../crypto/keyring";
import { getOrgKek, resolveEnvelopeKek } from "../crypto/org-kek";

const BURN_REDIS_PREFIX = "aegis:burn:";

interface StoredBurnPayload {
  envelope: SecretEnvelope;
  label: string | null;
  organizationId: string | null;
  tokenPrefix: string;
  createdAt: string;
  expiresAt: string;
  honey?: {
    projectId: string;
    organizationId: string;
    autoKillSwitch: boolean;
  } | null;
}

function getBurnRedisKey(rawToken: string): string {
  // Store by SHA-256 hash so Redis key inspection cannot reconstruct a burn URL
  return `${BURN_REDIS_PREFIX}${sha256Hex(rawToken)}`;
}

/**
 * Creates a one-time burn-after-reading secret stored strictly in Redis RAM
 * using AES-256-GCM envelope encryption.
 */
export async function createBurnLink(
  input: CreateBurnLinkInput,
  principal?: AuthenticatedPrincipal
) {
  let organizationId: string | null = null;
  if (input.organizationId && principal) {
    await assertOrgRole(principal, input.organizationId, "READER");
    organizationId = input.organizationId;
  }

  // Honey-burn links are deliberate tripwires: creating one requires an
  // authenticated ADMIN of the baited project, otherwise anyone could fire
  // a kill switch against a project they do not own.
  let honey: StoredBurnPayload["honey"] = null;
  if (input.honey) {
    if (!principal) {
      throw new HttpError(401, "Honey-burn links require authentication", "UNAUTHORIZED");
    }
    const baitProject = await prisma.project.findUnique({
      where: { id: input.honey.projectId },
    });
    if (!baitProject) {
      throw new HttpError(404, "Bait project not found", "NOT_FOUND");
    }
    await assertOrgRole(principal, baitProject.organizationId, "ADMIN");
    honey = {
      projectId: baitProject.id,
      organizationId: baitProject.organizationId,
      autoKillSwitch: input.honey.autoKillSwitch,
    };
  }

  const rawToken = `brn_${crypto.randomBytes(24).toString("base64url")}`;
  const tokenPrefix = rawToken.slice(0, 12);
  const activeKek = keyring.getActiveKek();
  const orgKek = organizationId ? await getOrgKek(organizationId) : null;
  const envelope = orgKek
    ? encryptSecret(input.payload, orgKek.hex, orgKek.version, "org")
    : encryptSecret(input.payload, activeKek.hex, activeKek.version);

  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + input.ttlSeconds * 1000);

  const stored: StoredBurnPayload = {
    envelope,
    label: input.label ?? null,
    organizationId,
    tokenPrefix,
    createdAt: createdAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    honey,
  };

  await redis.set(
    getBurnRedisKey(rawToken),
    JSON.stringify(stored),
    "EX",
    input.ttlSeconds
  );

  await recordAuditEvent({
    organizationId,
    actor: principal?.email ?? "anonymous",
    action: "BURN_LINK_CREATED",
    targetId: tokenPrefix,
    metadata: {
      label: stored.label,
      ttlSeconds: input.ttlSeconds,
      expiresAt: stored.expiresAt,
    },
  });

  return {
    token: rawToken,
    tokenPrefix,
    label: stored.label,
    ttlSeconds: input.ttlSeconds,
    expiresAt: stored.expiresAt,
  };
}

/**
 * Non-destructive metadata check so WhatsApp/Slack/Discord link-preview bots
 * hitting GET do not burn the one-time secret before the human clicks "Reveal".
 */
export async function peekBurnLinkMetadata(rawToken: string) {
  const redisKey = getBurnRedisKey(rawToken);
  const [rawJson, ttlRemaining] = await Promise.all([
    redis.get(redisKey),
    redis.ttl(redisKey),
  ]);

  if (!rawJson || ttlRemaining <= 0) {
    throw new HttpError(
      410,
      "This one-time secret link has already been viewed or expired",
      "BURN_LINK_GONE"
    );
  }

  const parsed = JSON.parse(rawJson) as StoredBurnPayload;
  return {
    active: true,
    label: parsed.label,
    createdAt: parsed.createdAt,
    expiresAt: parsed.expiresAt,
    ttlRemainingSeconds: ttlRemaining,
  };
}

/**
 * Atomically reads and destroys the encrypted secret in a single Redis `GETDEL`
 * command, guaranteeing single-read semantics even under concurrent requests.
 */
export async function consumeBurnLink(rawToken: string, consumerIp = "unknown") {
  const redisKey = getBurnRedisKey(rawToken);
  const rawJson = await redis.getdel(redisKey);

  if (!rawJson) {
    throw new HttpError(
      410,
      "This one-time secret link has already been burned or expired",
      "BURN_LINK_GONE"
    );
  }

  const stored = JSON.parse(rawJson) as StoredBurnPayload;
  const kekHex = await resolveEnvelopeKek(
    stored.envelope,
    stored.organizationId
  );
  const plaintext = decryptSecret(stored.envelope, kekHex);

  await recordAuditEvent({
    organizationId: stored.organizationId,
    actor: `recipient:${consumerIp}`,
    action: "BURN_LINK_CONSUMED",
    targetId: stored.tokenPrefix,
    metadata: {
      label: stored.label,
      burnedAt: new Date().toISOString(),
      honey: stored.honey ? true : undefined,
    },
  });

  // Honey-burn tripwire: revealing the bait raises a CRITICAL canary event —
  // the payload is still delivered so the intruder does not suspect the trap.
  if (stored.honey) {
    await recordAuditEvent({
      organizationId: stored.honey.organizationId,
      projectId: stored.honey.projectId,
      actor: `intruder:${consumerIp}`,
      action: "CANARY_TRIGGERED",
      targetId: stored.tokenPrefix,
      metadata: {
        severity: "CRITICAL",
        vector: "honey-burn-link",
        consumerIp,
        label: stored.label,
        autoKillSwitch: stored.honey.autoKillSwitch,
      },
    });

    dispatchProjectWebhooks(stored.honey.projectId, "CANARY_TRIGGERED", {
      severity: "CRITICAL",
      vector: "honey-burn-link",
      tokenPrefix: stored.tokenPrefix,
      consumerIp,
    }).catch(() => undefined);

    if (stored.honey.autoKillSwitch) {
      await executeProjectKillSwitchInternal(
        stored.honey.projectId,
        stored.honey.organizationId,
        "system:honey-burn-tripwire",
        `honey_burn_link_consumed:${stored.tokenPrefix}`
      );
    }
  }

  return {
    payload: plaintext,
    label: stored.label,
    burnedAt: new Date().toISOString(),
  };
}
