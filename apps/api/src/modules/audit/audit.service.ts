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
  // Without Redis the duplicate check can't run: send anyway. A repeated critical
  // alert is better than none during an outage.
  const fresh = await redis.set(
    suppressionKey,
    "1",
    "EX",
    CRITICAL_ALERT_SUPPRESSION_SECONDS,
    "NX"
  ).catch(() => "OK");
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

const AUDIT_VERIFY_BATCH = 5_000;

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
  const readAnchor = () => prisma.organization.findUnique({
    where: { id: organization.id },
    select: { auditChainAnchorHash: true, auditChainAnchorSequence: true, auditPrunedAt: true },
  });

  let anchor = await readAnchor();
  // After retention removed the oldest entries, the chain starts at the last removed hash.
  const prunedFields = () => anchor?.auditChainAnchorHash
    ? { prunedThroughSequence: anchor.auditChainAnchorSequence ?? undefined, prunedAt: anchor.auditPrunedAt?.toISOString() }
    : {};
  let expectedPrevHash = anchor?.auditChainAnchorHash ?? GENESIS_AUDIT_HASH;
  let checked = 0;
  let afterSequence = 0;

  const broken = async (row: { sequence: number; id: string }, reason: "PREV_HASH_MISMATCH" | "ENTRY_HASH_TAMPERED", expectedHash: string, actualHash: string): Promise<AuditIntegrityReport> => {
    const [totalEntries, head] = await Promise.all([
      prisma.auditLog.count({ where: { organizationId } }),
      prisma.auditLog.findFirst({ where: { organizationId }, orderBy: { sequence: "desc" }, select: { entryHash: true } }),
    ]);
    return {
      valid: false, organizationId, totalEntries, headHash: head?.entryHash ?? GENESIS_AUDIT_HASH,
      verifiedAt: new Date().toISOString(), ...prunedFields(),
      brokenAtSequence: row.sequence, brokenEntryId: row.id, reason, expectedHash, actualHash,
    };
  };

  // In batches, so a long history neither fills memory nor blocks the event loop.
  for (;;) {
    const batch = await prisma.auditLog.findMany({
      where: { organizationId, sequence: { gt: afterSequence } },
      orderBy: { sequence: "asc" },
      take: AUDIT_VERIFY_BATCH,
    });
    for (const row of batch) {
      if (row.prevHash !== expectedPrevHash) {
        // Retention may have removed entries since the check started. If the anchor it
        // left explains the gap, the chain is intact from there.
        anchor = await readAnchor();
        const prunedPast = anchor?.auditChainAnchorHash === row.prevHash && (anchor?.auditChainAnchorSequence ?? 0) < row.sequence;
        if (!prunedPast) return broken(row, "PREV_HASH_MISMATCH", expectedPrevHash, row.prevHash);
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
      if (recomputed !== row.entryHash) return broken(row, "ENTRY_HASH_TAMPERED", recomputed, row.entryHash);

      expectedPrevHash = row.entryHash;
    }
    checked += batch.length;
    if (batch.length < AUDIT_VERIFY_BATCH) break;
    afterSequence = batch[batch.length - 1]!.sequence;
  }

  return {
    valid: true,
    organizationId,
    totalEntries: checked,
    headHash: expectedPrevHash,
    verifiedAt: new Date().toISOString(),
    ...prunedFields(),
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

const AUDIT_EXPORT_BATCH = 2_000;

/** The download's media type for each export format. */
export const auditExportContentType = (format: "jsonl" | "cef") =>
  format === "cef" ? "text/plain; charset=utf-8" : "application/x-ndjson; charset=utf-8";

/**
 * Every entry in the range, oldest first, as JSON lines or CEF, one batch at a time.
 * A long history streams to the client instead of being built in memory, and nothing
 * is cut off: the old 100,000-entry limit truncated silently. The role check runs on
 * the first `next()`, before anything is sent.
 */
export async function* exportOrganizationAuditLogs(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  options: { format: "jsonl" | "cef"; from?: Date; to?: Date }
): AsyncGenerator<string> {
  await assertOrgRole(principal, organizationId, "READER");

  const createdAt = options.from || options.to
    ? { ...(options.from && { gte: options.from }), ...(options.to && { lte: options.to }) }
    : undefined;
  let afterSequence = 0;
  for (;;) {
    const batch = await prisma.auditLog.findMany({
      where: { organizationId, ...(createdAt && { createdAt }), sequence: { gt: afterSequence } },
      orderBy: { sequence: "asc" },
      take: AUDIT_EXPORT_BATCH,
    });
    if (batch.length === 0) return;
    yield batch.map((entry) =>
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
    ).join("\n") + "\n";
    if (batch.length < AUDIT_EXPORT_BATCH) return;
    afterSequence = batch[batch.length - 1]!.sequence;
  }
}

/**
 * Deletes audit entries older than each organization's retention policy.
 * Runs on the reaper's background timer; the SHA-256 chain stays verifiable
 * for the retained window (older entries are intentionally expired, not
 * tampered — verify handles the head of the chain).
 */
export async function pruneAuditLogsPastRetention(): Promise<number> {
  // One API instance prunes each hour; the others would only repeat its queries.
  // Without Redis every instance prunes, which the chain lock keeps safe.
  const turn = await redis.set("aegis:audit-prune:lock", "1", "EX", 50 * 60, "NX").catch(() => "OK");
  if (turn !== "OK") return 0;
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
const AUDIT_PRUNE_BATCH = 5_000;

async function pruneOrganizationAuditLog(organizationId: string, cutoff: Date, retentionDays: number): Promise<number> {
  // In batches, each its own transaction: one delete of a long history would hold the
  // workspace's chain lock long enough to time out every write there meanwhile.
  let total = 0;
  for (;;) {
    const count = await prisma.$transaction(async (tx) => {
      // Same lock as appends, so no entry is chained onto a row being removed.
      // The workspace row is updated below, so it's locked for that first.
      await lockAuditChain(tx, organizationId, "update");
      const boundary = await tx.auditLog.findFirst({
        where: { organizationId, createdAt: { lt: cutoff } },
        orderBy: { sequence: "desc" },
        select: { sequence: true, entryHash: true },
      });
      if (!boundary) return 0;
      // The oldest entries up to the boundary, at most one batch of them.
      const end = await tx.auditLog.findFirst({
        where: { organizationId, sequence: { lte: boundary.sequence } },
        orderBy: { sequence: "asc" },
        skip: AUDIT_PRUNE_BATCH - 1,
        select: { sequence: true, entryHash: true },
      }) ?? boundary;
      const { count } = await tx.auditLog.deleteMany({
        where: { organizationId, sequence: { lte: end.sequence } },
      });
      const prunedAt = new Date();
      await tx.organization.update({
        where: { id: organizationId },
        data: { auditChainAnchorHash: end.entryHash, auditChainAnchorSequence: end.sequence, auditPrunedAt: prunedAt },
      });
      await recordAuditEvent({
        organizationId,
        actor: "system:retention",
        action: "AUDIT_PRUNED",
        targetId: organizationId,
        metadata: { prunedCount: count, throughSequence: end.sequence, anchorHash: end.entryHash, retentionDays },
      }, tx);
      return count;
    });
    total += count;
    if (count < AUDIT_PRUNE_BATCH) return total;
  }
}
