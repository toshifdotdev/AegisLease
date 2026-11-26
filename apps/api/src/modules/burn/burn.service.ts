import crypto from "node:crypto";
import type { CreateBurnLinkInput, SecretEnvelope } from "@aegislease/shared";
import { redis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { sha256Hex } from "../auth/crypto-auth";
import { decryptSecret, encryptSecret } from "../crypto/envelope";
import { keyring } from "../crypto/keyring";

const BURN_REDIS_PREFIX = "aegis:burn:";

interface StoredBurnPayload {
  envelope: SecretEnvelope;
  label: string | null;
  organizationId: string | null;
  tokenPrefix: string;
  createdAt: string;
  expiresAt: string;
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

  const rawToken = `brn_${crypto.randomBytes(24).toString("base64url")}`;
  const tokenPrefix = rawToken.slice(0, 12);
  const activeKek = keyring.getActiveKek();
  const envelope = encryptSecret(
    input.payload,
    activeKek.hex,
    activeKek.version
  );

  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + input.ttlSeconds * 1000);

  const stored: StoredBurnPayload = {
    envelope,
    label: input.label ?? null,
    organizationId,
    tokenPrefix,
    createdAt: createdAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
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
  const kekHex = keyring.getKekForVersion(stored.envelope.kekVersion);
  const plaintext = decryptSecret(stored.envelope, kekHex);

  await recordAuditEvent({
    organizationId: stored.organizationId,
    actor: `recipient:${consumerIp}`,
    action: "BURN_LINK_CONSUMED",
    targetId: stored.tokenPrefix,
    metadata: {
      label: stored.label,
      burnedAt: new Date().toISOString(),
    },
  });

  return {
    payload: plaintext,
    label: stored.label,
    burnedAt: new Date().toISOString(),
  };
}
