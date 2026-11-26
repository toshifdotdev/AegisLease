import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { AuditAction } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { redis } from "../../config/redis";

export const GENESIS_AUDIT_HASH =
  "0000000000000000000000000000000000000000000000000000000000000000";
export const AUDIT_STREAM_CHANNEL = "aegis:audit:live";

export interface RecordAuditParams {
  organizationId?: string | null;
  projectId?: string | null;
  actor: string;
  action: AuditAction;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

export function computeAuditEntryHash(input: {
  prevHash: string;
  organizationId: string | null;
  projectId: string | null;
  actor: string;
  action: string;
  targetId: string | null;
  metadataJson: string;
  createdAtIso: string;
}): string {
  const payload = [
    input.prevHash,
    input.organizationId ?? "",
    input.projectId ?? "",
    input.actor,
    input.action,
    input.targetId ?? "",
    input.metadataJson,
    input.createdAtIso,
  ].join("|");

  return crypto.createHash("sha256").update(payload, "utf8").digest("hex");
}

/**
 * Appends a tamper-evident SHA-256 hash-chained audit entry and publishes
 * the event to Redis Pub/Sub for live SSE dashboard streaming.
 */
export async function recordAuditEvent(
  params: RecordAuditParams,
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;
  const latest = await client.auditLog.findFirst({
    orderBy: { sequence: "desc" },
    select: { entryHash: true },
  });

  const prevHash = latest?.entryHash ?? GENESIS_AUDIT_HASH;
  const createdAt = new Date();
  const metadataObj = params.metadata ?? {};
  const metadataJson = JSON.stringify(metadataObj);

  const entryHash = computeAuditEntryHash({
    prevHash,
    organizationId: params.organizationId ?? null,
    projectId: params.projectId ?? null,
    actor: params.actor,
    action: params.action,
    targetId: params.targetId ?? null,
    metadataJson,
    createdAtIso: createdAt.toISOString(),
  });

  const entry = await client.auditLog.create({
    data: {
      organizationId: params.organizationId ?? null,
      projectId: params.projectId ?? null,
      actor: params.actor,
      action: params.action,
      targetId: params.targetId ?? null,
      metadata: metadataObj as Prisma.InputJsonValue,
      prevHash,
      entryHash,
      createdAt,
    },
  });

  redis
    .publish(AUDIT_STREAM_CHANNEL, JSON.stringify(entry))
    .catch(() => undefined);

  return entry;
}
