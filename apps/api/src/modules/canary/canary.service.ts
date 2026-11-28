import crypto from "node:crypto";
import type { CreateCanarySecretInput } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { parseListPagination, buildPagination, type ListPagination } from "../../utils/pagination";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  assertServiceTokenScope,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { sha256Hex } from "../auth/crypto-auth";
import { executeProjectKillSwitchInternal } from "../leases/lease.service";
import { upsertSecret } from "../vault/vault.service";
import { dispatchProjectWebhooks } from "../webhooks/webhook.service";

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

  const canary = await prisma.canaryToken.create({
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
      include: {
        environment: { select: { name: true } },
      },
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
