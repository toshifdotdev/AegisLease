import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { CreateCanarySecretInput } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { lockWorkspacePlan } from "../billing/plan-lock";
import { HttpError } from "../../utils/http-error";
import { parseListPagination, buildPagination, type ListPagination } from "../../utils/pagination";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  assertServiceTokenScope,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { sha256Hex } from "../auth/crypto-auth";
import { decryptSecret } from "../crypto/envelope";
import { resolveEnvelopeKek } from "../crypto/org-kek";
import { executeProjectKillSwitchInternal } from "../leases/lease.service";
import { deleteSecret, upsertSecret } from "../vault/vault.service";
import { dispatchProjectWebhooks } from "../webhooks/webhook.service";

async function assertCanaryRoom(organizationId: string, tx?: Prisma.TransactionClient) {
  const check = async (client: Prisma.TransactionClient) => {
    const { tier, quota } = await lockWorkspacePlan(client, organizationId);
    const count = await client.canaryToken.count({ where: { organizationId } });
    if (count >= quota.maxCanaries) {
      throw new HttpError(403, `Canary limit reached for ${tier} tier (${quota.maxCanaries} max)`, "PLAN_QUOTA_EXCEEDED");
    }
  };
  return tx ? check(tx) : prisma.$transaction(check);
}

/**
 * Mints a realistic decoy Canary Honey-Secret inside the target environment's Vault.
 * If an attacker steals the `.env` bundle or CI dump and probes the canary URL/token,
 * AegisLease logs a CRITICAL SHA-256 event, fires webhooks, and optionally executes
 * the Project Emergency Kill-Switch automatically!
 */
export async function createCanarySecret(
  principal: AuthenticatedPrincipal,
  input: CreateCanarySecretInput,
  publicApiBaseUrl: string
) {
  assertServiceTokenScope(principal, input.projectId, input.environment, {
    isMutation: true,
  });

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    include: { environments: true },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  await assertOrgRole(principal, project.organizationId, "ADMIN");

  const environment = project.environments.find(
    (e) => e.name === input.environment
  );
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  // Planting over a real secret would replace its value with the trap URL and
  // break every app that reads it, so the key must be new in this environment.
  const clash = await prisma.secret.findUnique({
    where: { environmentId_key: { environmentId: environment.id, key: input.keyName } },
    select: { id: true },
  });
  if (clash) {
    throw new HttpError(
      409,
      `${input.keyName} already exists in ${environment.name}. Pick a key name that isn't in use.`,
      "SECRET_EXISTS"
    );
  }

  await assertCanaryRoom(project.organizationId);

  const rawCanaryToken = `cny_${crypto.randomBytes(20).toString("hex")}`;
  const tokenHash = sha256Hex(rawCanaryToken);
  const canaryTrapUrl = `${publicApiBaseUrl.replace(
    /\/+$/,
    ""
  )}/api/canary/${rawCanaryToken}`;

  // Store the Canary URL directly inside the encrypted Secret Vault for that environment!
  await upsertSecret(principal, {
    projectId: project.id,
    environment: input.environment,
    key: input.keyName,
    value: canaryTrapUrl,
  });

  let canary;
  try {
    canary = await prisma.$transaction(async (tx) => {
      // Planting the decoy can't share this transaction, so recount under the lock.
      await assertCanaryRoom(project.organizationId, tx);
      return tx.canaryToken.create({
        data: {
          organizationId: project.organizationId,
          projectId: project.id,
          environmentId: environment.id,
          keyName: input.keyName,
          tokenPrefix: rawCanaryToken.slice(0, 12),
          tokenHash,
          autoKillSwitch: input.autoKillSwitch,
        },
      });
    });
  } catch (err) {
    const planted = await prisma.secret.findUnique({
      where: { environmentId_key: { environmentId: environment.id, key: input.keyName } },
      select: { id: true },
    });
    if (planted) await deleteSecret(principal, planted.id).catch(() => undefined);
    throw err;
  }

  await recordAuditEvent({
    organizationId: project.organizationId,
    projectId: project.id,
    actor: principal.email,
    action: "CANARY_CREATED",
    targetId: canary.id,
    metadata: {
      keyName: canary.keyName,
      environment: environment.name,
      autoKillSwitch: canary.autoKillSwitch,
    },
  });

  return {
    id: canary.id,
    keyName: canary.keyName,
    environment: environment.name,
    autoKillSwitch: canary.autoKillSwitch,
    canaryUrl: canaryTrapUrl,
    createdAt: canary.createdAt,
  };
}

const CANARY_FIELDS = {
  id: true,
  keyName: true,
  tokenPrefix: true,
  autoKillSwitch: true,
  triggeredCount: true,
  lastTriggeredAt: true,
  lastAttackerIp: true,
  lastUserAgent: true,
  acknowledgedAt: true,
  acknowledgedBy: true,
  createdAt: true,
  environment: { select: { name: true } },
} as const;

/** A trip is open until an admin marks it handled; a later trip opens it again. */
export const isCanaryTripOpen = (c: { lastTriggeredAt: Date | null; acknowledgedAt: Date | null }) =>
  !!c.lastTriggeredAt && (!c.acknowledgedAt || c.lastTriggeredAt > c.acknowledgedAt);

async function loadCanaryForAdmin(principal: AuthenticatedPrincipal, canaryId: string) {
  const canary = await prisma.canaryToken.findUnique({
    where: { id: canaryId },
    include: { environment: true },
  });
  if (!canary) {
    throw new HttpError(404, "Canary not found", "NOT_FOUND");
  }
  assertServiceTokenScope(principal, canary.projectId, canary.environment.name, { isMutation: true });
  await assertOrgRole(principal, canary.organizationId, "ADMIN");
  return canary;
}

/** Marks the latest trip as handled, which clears it from the Inbox. */
export async function acknowledgeCanaryTrip(principal: AuthenticatedPrincipal, canaryId: string) {
  const canary = await loadCanaryForAdmin(principal, canaryId);
  if (!isCanaryTripOpen(canary)) {
    throw new HttpError(409, "This canary has no trip waiting to be handled", "NOTHING_TO_ACKNOWLEDGE");
  }
  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.canaryToken.update({
      where: { id: canary.id },
      data: { acknowledgedAt: new Date(), acknowledgedBy: principal.email },
      select: CANARY_FIELDS,
    });
    await recordAuditEvent({
      organizationId: canary.organizationId,
      projectId: canary.projectId,
      actor: principal.email,
      action: "CANARY_ACKNOWLEDGED",
      targetId: canary.id,
      metadata: { keyName: canary.keyName, environment: canary.environment.name, triggeredCount: canary.triggeredCount },
    }, tx);
    return u;
  });
  return updated;
}

/**
 * Removes a canary. Its decoy secret is deleted too, but only while the secret
 * still holds this canary's trap URL, so a real value stored under the same key
 * later is never touched.
 */
export async function removeCanary(principal: AuthenticatedPrincipal, canaryId: string) {
  const canary = await loadCanaryForAdmin(principal, canaryId);
  const secret = await prisma.secret.findUnique({
    where: { environmentId_key: { environmentId: canary.environmentId, key: canary.keyName } },
    include: { versions: true },
  });
  let decoyDeleted = false;
  const current = secret?.versions.find((v) => v.version === secret.currentVersion);
  if (secret && current) {
    const value = decryptSecret(
      {
        ciphertext: current.ciphertext,
        iv: current.iv,
        authTag: current.authTag,
        encryptedDek: current.encryptedDek,
        dekIv: current.dekIv,
        dekAuthTag: current.dekAuthTag,
        kekVersion: current.kekVersion,
      },
      await resolveEnvelopeKek(current, canary.organizationId)
    );
    const token = /\/api\/canary\/(cny_[0-9a-f]+)/.exec(value)?.[1];
    if (token && sha256Hex(token) === canary.tokenHash) {
      await deleteSecret(principal, secret.id);
      decoyDeleted = true;
    }
  }
  await prisma.$transaction(async (tx) => {
    await tx.canaryToken.delete({ where: { id: canary.id } });
    await recordAuditEvent({
      organizationId: canary.organizationId,
      projectId: canary.projectId,
      actor: principal.email,
      action: "CANARY_REMOVED",
      targetId: canary.id,
      metadata: { keyName: canary.keyName, environment: canary.environment.name, triggeredCount: canary.triggeredCount, decoyDeleted },
    }, tx);
  });
  return { id: canary.id, removed: true, decoyDeleted };
}

/** The most recent trips of one canary, read from the audit chain. */
export async function listCanaryTrips(principal: AuthenticatedPrincipal, canaryId: string) {
  const canary = await prisma.canaryToken.findUnique({
    where: { id: canaryId },
    select: { id: true, projectId: true, organizationId: true },
  });
  if (!canary) {
    throw new HttpError(404, "Canary not found", "NOT_FOUND");
  }
  assertServiceTokenScope(principal, canary.projectId);
  await assertOrgRole(principal, canary.organizationId, "READER");
  const rows = await prisma.auditLog.findMany({
    where: { organizationId: canary.organizationId, action: "CANARY_TRIGGERED", targetId: canary.id },
    orderBy: { sequence: "desc" },
    take: 25,
    select: { id: true, createdAt: true, metadata: true },
  });
  return {
    trips: rows.map((r) => {
      const m = (r.metadata ?? {}) as Record<string, unknown>;
      return {
        id: r.id,
        at: r.createdAt,
        attackerIp: typeof m.attackerIp === "string" ? m.attackerIp : null,
        userAgent: typeof m.userAgent === "string" ? m.userAgent : null,
        method: typeof m.method === "string" ? m.method : null,
        killSwitch: m.autoKillSwitch === true,
      };
    }),
  };
}

export async function listProjectCanaries(
  principal: AuthenticatedPrincipal,
  projectId: string,
  pagination?: ListPagination
) {
  assertServiceTokenScope(principal, projectId);
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "READER");

  const where = { projectId };
  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [canaries, total] = await Promise.all([
    prisma.canaryToken.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
      // Never return tokenHash: it identifies the trap.
      select: CANARY_FIELDS,
    }),
    prisma.canaryToken.count({ where }),
  ]);

  return { canaries, pagination: buildPagination(total, offset, limit) };
}

/**
 * Unauthenticated Honeypot Trap Handler invoked whenever an external party
 * probes `/api/canary/:rawCanaryToken`.
 */
export async function triggerCanaryTripwire(params: {
  rawCanaryToken: string;
  attackerIp: string;
  userAgent: string;
  method: string;
  path: string;
}): Promise<{ matched: boolean; killSwitchExecuted: boolean }> {
  const tokenHash = sha256Hex(params.rawCanaryToken);
  const canary = await prisma.canaryToken.findUnique({
    where: { tokenHash },
    include: { environment: true },
  });

  if (!canary) {
    return { matched: false, killSwitchExecuted: false };
  }

  await prisma.canaryToken.update({
    where: { id: canary.id },
    data: {
      triggeredCount: { increment: 1 },
      lastTriggeredAt: new Date(),
      lastAttackerIp: params.attackerIp,
      lastUserAgent: params.userAgent.slice(0, 250),
    },
  });

  await recordAuditEvent({
    organizationId: canary.organizationId,
    projectId: canary.projectId,
    actor: `intruder:${params.attackerIp}`,
    action: "CANARY_TRIGGERED",
    targetId: canary.id,
    metadata: {
      severity: "CRITICAL",
      keyName: canary.keyName,
      environment: canary.environment.name,
      attackerIp: params.attackerIp,
      userAgent: params.userAgent.slice(0, 200),
      method: params.method,
      autoKillSwitch: canary.autoKillSwitch,
    },
  });

  dispatchProjectWebhooks(canary.projectId, "CANARY_TRIGGERED", {
    severity: "CRITICAL",
    canaryId: canary.id,
    keyName: canary.keyName,
    environment: canary.environment.name,
    attackerIp: params.attackerIp,
    userAgent: params.userAgent.slice(0, 200),
  }).catch(() => undefined);

  let killSwitchExecuted = false;
  if (canary.autoKillSwitch) {
    await executeProjectKillSwitchInternal(
      canary.projectId,
      canary.organizationId,
      "system:canary-tripwire",
      `canary_tripwire_triggered:${canary.keyName}`
    );
    killSwitchExecuted = true;
  }

  return { matched: true, killSwitchExecuted };
}
