import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { AuditAction } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { redis } from "../../config/redis";
import { buildPagination } from "../../utils/pagination";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";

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

/**
 * Deterministically serializes JSON objects with sorted keys so PostgreSQL JSONB
 * round-trips always produce the exact same canonical string during verification.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort();
  const entries = sortedKeys
    .filter((k) => record[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(record[k])}`);
  return `{${entries.join(",")}}`;
}

function computeChainLockId(organizationId: string | null): number {
  const key = `aegis:audit:lock:${organizationId ?? "global"}`;
  const digest = crypto.createHash("sha256").update(key).digest();
  // Positive 31-bit signed int for pg_advisory_xact_lock
  return digest.readInt32BE(0) & 0x7fffffff;
}

export function computeAuditEntryHash(input: {
  prevHash: string;
  organizationId: string | null;
  projectId: string | null;
  actor: string;
  action: string;
  targetId: string | null;
  canonicalMetadataJson: string;
  createdAtIso: string;
}): string {
  const payload = [
    input.prevHash,
    input.organizationId ?? "",
    input.projectId ?? "",
    input.actor,
    input.action,
    input.targetId ?? "",
    input.canonicalMetadataJson,
    input.createdAtIso,
  ].join("|");

  return crypto.createHash("sha256").update(payload, "utf8").digest("hex");
}

async function insertChainedAuditRow(
  tx: Prisma.TransactionClient,
  params: RecordAuditParams
) {
  const orgId = params.organizationId ?? null;
  const lockId = computeChainLockId(orgId);

  // Serialize chain appends per organization so concurrent requests never fork prevHash
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockId});`;

  const latest = await tx.auditLog.findFirst({
    where: { organizationId: orgId },
    orderBy: { sequence: "desc" },
    select: { entryHash: true },
  });

  const prevHash = latest?.entryHash ?? GENESIS_AUDIT_HASH;
  const createdAt = new Date();
  const metadataObj = params.metadata ?? {};
  const canonicalMetadataJson = canonicalJsonStringify(metadataObj);

  const entryHash = computeAuditEntryHash({
    prevHash,
    organizationId: orgId,
    projectId: params.projectId ?? null,
    actor: params.actor,
    action: params.action,
    targetId: params.targetId ?? null,
    canonicalMetadataJson,
    createdAtIso: createdAt.toISOString(),
  });

  return tx.auditLog.create({
    data: {
      organizationId: orgId,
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
}

/**
 * Appends a tamper-evident SHA-256 hash-chained audit entry (per organization)
 * and publishes the event to Redis Pub/Sub for live SSE dashboard streaming.
 */
export async function recordAuditEvent(
  params: RecordAuditParams,
  tx?: Prisma.TransactionClient
) {
  const entry = tx
    ? await insertChainedAuditRow(tx, params)
    : await prisma.$transaction((innerTx) =>
        insertChainedAuditRow(innerTx, params)
      );

  redis
    .publish(AUDIT_STREAM_CHANNEL, JSON.stringify(entry))
    .catch(() => undefined);

  return entry;
}

export interface AuditIntegrityReport {
  valid: boolean;
  organizationId: string;
  totalEntries: number;
  headHash: string;
  verifiedAt: string;
  brokenAtSequence?: number;
  brokenEntryId?: string;
  reason?: "PREV_HASH_MISMATCH" | "ENTRY_HASH_TAMPERED";
  expectedHash?: string;
  actualHash?: string;
}

/**
 * Recomputes every SHA-256 hash from GENESIS_AUDIT_HASH in sequence order to
 * mathematically detect any modified column or deleted audit row.
 */
export async function verifyOrganizationAuditChain(
  principal: AuthenticatedPrincipal,
  organizationId: string
): Promise<AuditIntegrityReport> {
  await assertOrgRole(principal, organizationId, "READER");

  const logs = await prisma.auditLog.findMany({
    where: { organizationId },
    orderBy: { sequence: "asc" },
  });

  let expectedPrevHash = GENESIS_AUDIT_HASH;

  for (const row of logs) {
    if (row.prevHash !== expectedPrevHash) {
      return {
        valid: false,
        organizationId,
        totalEntries: logs.length,
        headHash: logs[logs.length - 1]?.entryHash ?? GENESIS_AUDIT_HASH,
        verifiedAt: new Date().toISOString(),
        brokenAtSequence: row.sequence,
        brokenEntryId: row.id,
        reason: "PREV_HASH_MISMATCH",
        expectedHash: expectedPrevHash,
        actualHash: row.prevHash,
      };
    }

    const recomputed = computeAuditEntryHash({
      prevHash: row.prevHash,
      organizationId: row.organizationId,
      projectId: row.projectId,
      actor: row.actor,
      action: row.action,
      targetId: row.targetId,
      canonicalMetadataJson: canonicalJsonStringify(row.metadata),
      createdAtIso: row.createdAt.toISOString(),
    });

    if (recomputed !== row.entryHash) {
      return {
        valid: false,
        organizationId,
        totalEntries: logs.length,
        headHash: logs[logs.length - 1]?.entryHash ?? GENESIS_AUDIT_HASH,
        verifiedAt: new Date().toISOString(),
        brokenAtSequence: row.sequence,
        brokenEntryId: row.id,
        reason: "ENTRY_HASH_TAMPERED",
        expectedHash: recomputed,
        actualHash: row.entryHash,
      };
    }

    expectedPrevHash = row.entryHash;
  }

  return {
    valid: true,
    organizationId,
    totalEntries: logs.length,
    headHash: expectedPrevHash,
    verifiedAt: new Date().toISOString(),
  };
}

export async function listOrganizationAuditLogs(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  options: { limit?: number; offset?: number; projectId?: string }
) {
  await assertOrgRole(principal, organizationId, "READER");
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);
  const where = {
    organizationId,
    ...(options.projectId ? { projectId: options.projectId } : {}),
  };

  const [entries, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { sequence: "desc" },
      skip: offset,
      take: limit,
    }),
    prisma.auditLog.count({ where }),
  ]);

  return { entries, pagination: buildPagination(total, offset, limit) };
}
