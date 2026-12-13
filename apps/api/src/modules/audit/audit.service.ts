import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { PLAN_QUOTAS, type AuditAction } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { redis } from "../../config/redis";
import { buildPagination } from "../../utils/pagination";
import { sendCriticalAlertEmail } from "../email/email.service";
import { HttpError } from "../../utils/http-error";
import { canonicalJsonStringify } from "../../utils/canonical-json";
import { withTransactionRetry } from "../../utils/transaction-retry";
import type { UpdateAuditRetentionPolicyInput } from "@aegislease/shared";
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
export { canonicalJsonStringify };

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

/**
 * Serializes chain appends per organization, so concurrent requests never fork prevHash.
 *
 * Lock order is the workspace row, then the chain. The audit row's foreign key takes a
 * key-share lock on the workspace row; taken after the chain lock, it would deadlock
 * with a transaction that holds the row FOR UPDATE (plan checks, billing, membership
 * changes) and then appends. Take any FOR UPDATE on the workspace row before the
 * first audit entry of a transaction. A caller that will update the row passes "update".
 */
async function lockAuditChain(tx: Prisma.TransactionClient, organizationId: string | null, row: "share" | "update" = "share") {
  if (organizationId && row === "update") {
    await tx.$executeRaw`SELECT 1 FROM "Organization" WHERE id = ${organizationId} FOR NO KEY UPDATE`;
  } else if (organizationId) {
    await tx.$executeRaw`SELECT 1 FROM "Organization" WHERE id = ${organizationId} FOR KEY SHARE`;
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${computeChainLockId(organizationId)});`;
}

async function insertChainedAuditRow(
  tx: Prisma.TransactionClient,
  params: RecordAuditParams
) {
  const orgId = params.organizationId ?? null;
  await lockAuditChain(tx, orgId);

  const latest = await tx.auditLog.findFirst({
    where: { organizationId: orgId },
    orderBy: { sequence: "desc" },
    select: { entryHash: true },
  });

  // With every earlier entry pruned, the chain continues from the retention anchor.
  const anchor = !latest && orgId
    ? (await tx.organization.findUnique({ where: { id: orgId }, select: { auditChainAnchorHash: true } }))?.auditChainAnchorHash
    : null;
  const prevHash = latest?.entryHash ?? anchor ?? GENESIS_AUDIT_HASH;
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
const CRITICAL_ALERT_ACTIONS = new Set([
  "CANARY_TRIGGERED",
  "KILL_SWITCH_TRIGGERED",
  "REFRESH_TOKEN_REUSE",
  // A login the database hasn't confirmed gone may still work.
  "LEASE_REVOCATION_STALLED",
  // Revoking access on that database may not work.
  "REVOCATION_DRILL_FAILED",
]);
const CRITICAL_ALERT_SUPPRESSION_SECONDS = 300;

async function notifyOrgAdminsOfCriticalEvent(entry: {
  organizationId: string | null;
  action: string;
  targetId: string | null;
  metadata: unknown;
}): Promise<void> {
  if (!entry.organizationId) return;

  const suppressionKey = `aegis:alert:${entry.organizationId}:${entry.action}:${entry.targetId ?? "none"}`;
  const fresh = await redis.set(
    suppressionKey,
    "1",
    "EX",
    CRITICAL_ALERT_SUPPRESSION_SECONDS,
    "NX"
  );
  if (fresh !== "OK") return; // same event already alerted within the window

  const [org, admins] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: entry.organizationId },
      select: { name: true },
    }),
    prisma.orgMember.findMany({
      where: {
        organizationId: entry.organizationId,
        role: { in: ["OWNER", "ADMIN"] },
      },
      include: { user: { select: { email: true } } },
    }),
  ]);
  if (!org) return;

  const details =
    typeof entry.metadata === "object" && entry.metadata !== null
      ? (entry.metadata as Record<string, unknown>)
      : { targetId: entry.targetId };

  for (const admin of admins) {
    sendCriticalAlertEmail(admin.user.email, org.name, entry.action, details);
  }
}

export async function recordAuditEvent(
  params: RecordAuditParams,
  tx?: Prisma.TransactionClient
) {
  const entry = tx
    ? await insertChainedAuditRow(tx, params)
    : await withTransactionRetry(() => prisma.$transaction((innerTx) =>
        insertChainedAuditRow(innerTx, params)
      ));

  redis
    .publish(AUDIT_STREAM_CHANNEL, JSON.stringify(entry))
    .catch(() => undefined);

  // Best-effort CRITICAL alerting to OWNER/ADMIN inboxes (dev mode logs),
  // suppressed per (org, action, target) for 5 minutes to survive storms.
  if (CRITICAL_ALERT_ACTIONS.has(params.action)) {
    void notifyOrgAdminsOfCriticalEvent({
      organizationId: entry.organizationId,
      action: entry.action,
      targetId: entry.targetId,
      metadata: entry.metadata,
    }).catch(() => undefined);
  }

  return entry;
}

/** Keep the per-code watermark in the same transaction as its audit entry.
 * Redis selects at most one reporter per minute. A delayed or failed reporter
 * cannot lose the next batch or count a committed batch a second time.
 */
export async function recordProxyDenialAudit(
  organizationId: string, projectId: string, leaseId: string, code: string, totalForCode: number,
) {
  await prisma.$transaction(async (tx) => {
    await lockAuditChain(tx, organizationId);
    const last = await tx.auditLog.findFirst({
      where: { organizationId, targetId: leaseId, action: "PROXY_REQUEST_DENIED", metadata: { path: ["code"], equals: code } },
      orderBy: { sequence: "desc" }, select: { metadata: true },
    });
    const previous = (last?.metadata as { totalForCode?: number } | null)?.totalForCode ?? 0;
    if (totalForCode <= previous) return;
    await recordAuditEvent({ organizationId, projectId, targetId: leaseId, actor: "proxy",
      action: "PROXY_REQUEST_DENIED", metadata: { code, count: totalForCode - previous, totalForCode } }, tx);
  });
}

export interface AuditIntegrityReport {
  valid: boolean;
  organizationId: string;
  totalEntries: number;
  headHash: string;
  verifiedAt: string;
  /** Retention removed every entry up to and including this sequence. */
  prunedThroughSequence?: number;
  prunedAt?: string;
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
  const { organization } = await assertOrgRole(principal, organizationId, "READER");

  const [logs, anchor] = await Promise.all([
    prisma.auditLog.findMany({
      where: { organizationId },
      orderBy: { sequence: "asc" },
    }),
    prisma.organization.findUnique({
      where: { id: organization.id },
      select: { auditChainAnchorHash: true, auditChainAnchorSequence: true, auditPrunedAt: true },
    }),
  ]);

  // After retention removed the oldest entries, the chain starts at the last removed hash.
  const pruned = anchor?.auditChainAnchorHash
    ? { prunedThroughSequence: anchor.auditChainAnchorSequence ?? undefined, prunedAt: anchor.auditPrunedAt?.toISOString() }
    : {};
  let expectedPrevHash = anchor?.auditChainAnchorHash ?? GENESIS_AUDIT_HASH;

  for (const row of logs) {
    if (row.prevHash !== expectedPrevHash) {
      return {
        valid: false,
        organizationId,
        totalEntries: logs.length,
        headHash: logs[logs.length - 1]?.entryHash ?? GENESIS_AUDIT_HASH,
        verifiedAt: new Date().toISOString(),
        ...pruned,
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
        ...pruned,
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
    ...pruned,
  };
}

export interface AuditListFilters {
  limit?: number;
  offset?: number;
  projectId?: string;
  /** Any of these actions. */
  actions?: AuditAction[];
  /** Case-insensitive part of the actor. */
  actor?: string;
  targetId?: string;
  from?: Date;
  to?: Date;
  /** Only entries with a lower sequence, for paging back from a live view. */
  beforeSequence?: number;
}

export async function listOrganizationAuditLogs(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  options: AuditListFilters
) {
  const { organization } = await assertOrgRole(principal, organizationId, "READER");
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);
  const where: Prisma.AuditLogWhereInput = {
    organizationId,
    ...(options.projectId ? { projectId: options.projectId } : {}),
    ...(options.actions?.length ? { action: { in: options.actions } } : {}),
    ...(options.actor ? { actor: { contains: options.actor, mode: "insensitive" as const } } : {}),
    ...(options.targetId ? { targetId: options.targetId } : {}),
    ...(options.from || options.to ? { createdAt: { ...(options.from && { gte: options.from }), ...(options.to && { lte: options.to }) } } : {}),
    ...(options.beforeSequence ? { sequence: { lt: options.beforeSequence } } : {}),
  };

  const [entries, total, settings] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { sequence: "desc" },
      skip: offset,
      take: limit,
    }),
    prisma.auditLog.count({ where }),
    prisma.organization.findUnique({
      where: { id: organization.id },
      select: { auditRetentionDays: true, auditChainAnchorSequence: true, auditPrunedAt: true },
    }),
  ]);

  return {
    entries,
    pagination: buildPagination(total, offset, limit),
    retentionDays: settings?.auditRetentionDays ?? null,
    prunedThroughSequence: settings?.auditChainAnchorSequence ?? null,
    prunedAt: settings?.auditPrunedAt ?? null,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Audit retention policy, SIEM export, and retention pruning.
// ─────────────────────────────────────────────────────────────────────────────

export async function updateAuditRetentionPolicy(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  input: UpdateAuditRetentionPolicyInput
) {
  // Shortening retention deletes history, including the record of whoever shortened it.
  if (principal.authType !== "JWT") throw new HttpError(403, "Change audit retention from the console", "FORBIDDEN");
  const { organization } = await assertOrgRole(principal, organizationId, "OWNER");
  // A longer period than the plan allows can't be chosen. A period saved on a
  // higher plan is kept after a downgrade, so nothing is pruned by a plan change.
  const { maxAuditRetentionDays } = PLAN_QUOTAS[organization.planTier];
  if (input.auditRetentionDays > maxAuditRetentionDays && input.auditRetentionDays > organization.auditRetentionDays) {
    throw new HttpError(403, `Your plan keeps audit entries for up to ${maxAuditRetentionDays} days`, "PLAN_QUOTA_EXCEEDED");
  }

  const updated = await prisma.organization.update({
    where: { id: organization.id },
    data: { auditRetentionDays: input.auditRetentionDays },
    select: { id: true, auditRetentionDays: true },
  });

  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "AUDIT_RETENTION_UPDATED",
    targetId: organization.id,
    metadata: { auditRetentionDays: input.auditRetentionDays },
  });

  return updated;
}

const CEF_SEVERITY: Record<string, number> = {
  CANARY_TRIGGERED: 9,
  KILL_SWITCH_TRIGGERED: 9,
  REFRESH_TOKEN_REUSE: 8,
};

function toCefLine(entry: {
  sequence: number;
  organizationId: string | null;
  actor: string;
  action: string;
  targetId: string | null;
  metadata: unknown;
  createdAt: Date;
}): string {
  const severity = CEF_SEVERITY[entry.action] ?? 3;
  const meta = typeof entry.metadata === "string" ? entry.metadata : JSON.stringify(entry.metadata ?? {});
  // CEF escaping for = | \ and newlines, written via split/join to keep the
  // source free of regex-escape ambiguity.
  const escaped = meta
    .split("\\").join("\\\\")
    .split("=").join("\\=")
    .split(String.fromCharCode(13)).join("\\r")
    .split(String.fromCharCode(10)).join("\\n")
    .slice(0, 900);
  return [
    "CEF:0",
    "AegisLease",
    "AuditLedger",
    "1.0",
    entry.action,
    entry.action,
    String(severity),
    [
      `rt=${entry.createdAt.getTime()}`,
      `org=${entry.organizationId ?? "-"}`,
      `seq=${entry.sequence}`,
      `suser=${entry.actor}`,
      `target=${entry.targetId ?? "-"}`,
      `msg=${escaped}`,
    ].join(" "),
  ].join("|");
}

export async function exportOrganizationAuditLogs(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  options: { format: "jsonl" | "cef"; from?: Date; to?: Date }
): Promise<{ body: string; contentType: string; entries: number }> {
  await assertOrgRole(principal, organizationId, "READER");

  const where = {
    organizationId,
    ...(options.from ? { createdAt: { gte: options.from } } : {}),
    ...(options.to ? { createdAt: { ...(options.from ? { gte: options.from } : {}), lte: options.to } } : {}),
  };

  const MAX_EXPORT_ENTRIES = 100_000;
  const lines: string[] = [];
  let cursor = 0;
  let total = 0;

  while (total < MAX_EXPORT_ENTRIES) {
    const batch = await prisma.auditLog.findMany({
      where,
      orderBy: { sequence: "asc" },
      cursor: cursor > 0 ? { sequence: cursor } : undefined,
      skip: cursor > 0 ? 1 : 0,
      take: 1000,
    });
    if (batch.length === 0) break;

    for (const entry of batch) {
      lines.push(
        options.format === "cef"
          ? toCefLine(entry)
          : JSON.stringify({
              // Every input of entryHash is included, so a SIEM can recompute the chain itself.
              sequence: entry.sequence,
              organizationId: entry.organizationId,
              projectId: entry.projectId,
              action: entry.action,
              actor: entry.actor,
              targetId: entry.targetId,
              metadata: entry.metadata,
              prevHash: entry.prevHash,
              entryHash: entry.entryHash,
              createdAt: entry.createdAt.toISOString(),
            })
      );
    }
    total += batch.length;
    cursor = batch[batch.length - 1]!.sequence;
    if (batch.length < 1000) break;
  }

  return {
    body: lines.join("\n") + (lines.length > 0 ? "\n" : ""),
    contentType:
      options.format === "cef"
        ? "text/plain; charset=utf-8"
        : "application/x-ndjson; charset=utf-8",
    entries: lines.length,
  };
}

/**
 * Deletes audit entries older than each organization's retention policy.
 * Runs on the reaper's background timer; the SHA-256 chain stays verifiable
 * for the retained window (older entries are intentionally expired, not
 * tampered — verify handles the head of the chain).
 */
export async function pruneAuditLogsPastRetention(): Promise<number> {
  const orgs = await prisma.organization.findMany({
    select: { id: true, auditRetentionDays: true },
  });

  let pruned = 0;
  const now = Date.now();
  for (const org of orgs) {
    const cutoff = new Date(now - org.auditRetentionDays * 24 * 60 * 60 * 1000);
    pruned += await pruneOrganizationAuditLog(org.id, cutoff, org.auditRetentionDays);
  }
  return pruned;
}

/**
 * Removes the oldest part of one organization's chain, up to the newest entry
 * older than `cutoff`. Only a prefix is ever removed, so the rest still links
 * up, and that entry's hash becomes the anchor verification starts from. The
 * prune itself is recorded in the chain.
 */
async function pruneOrganizationAuditLog(organizationId: string, cutoff: Date, retentionDays: number): Promise<number> {
  return prisma.$transaction(async (tx) => {
    // Same lock as appends, so no entry is chained onto a row being removed.
    // The workspace row is updated below, so it's locked for that first.
    await lockAuditChain(tx, organizationId, "update");
    const boundary = await tx.auditLog.findFirst({
      where: { organizationId, createdAt: { lt: cutoff } },
      orderBy: { sequence: "desc" },
      select: { sequence: true, entryHash: true },
    });
    if (!boundary) return 0;
    const { count } = await tx.auditLog.deleteMany({
      where: { organizationId, sequence: { lte: boundary.sequence } },
    });
    const prunedAt = new Date();
    await tx.organization.update({
      where: { id: organizationId },
      data: { auditChainAnchorHash: boundary.entryHash, auditChainAnchorSequence: boundary.sequence, auditPrunedAt: prunedAt },
    });
    await recordAuditEvent({
      organizationId,
      actor: "system:retention",
      action: "AUDIT_PRUNED",
      targetId: organizationId,
      metadata: { prunedCount: count, throughSequence: boundary.sequence, anchorHash: boundary.entryHash, retentionDays },
    }, tx);
    return count;
  });
}
