import type { LeaseRecord } from "@/components/dashboard/types";

export const HISTORY_WINDOW_MS = 24 * 60 * 60 * 1000;

type HistoryLease = Pick<LeaseRecord, "id" | "databaseTargetId" | "type" | "status" | "issuedTo"
  | "createdAt" | "expiresAt" | "revokedAt" | "verification">;

export function accessHistory(leases: readonly HistoryLease[], targetId: string, now: number) {
  const windowStart = now - HISTORY_WINDOW_MS;
  return leases.flatMap((lease) => {
    if (lease.type !== "POSTGRES_DYNAMIC" || lease.databaseTargetId !== targetId || lease.status === "PROVISIONING") return [];
    const start = Date.parse(lease.createdAt);
    const unconfirmed = lease.status === "EXPIRING" || lease.status === "REVOKING"
      || lease.verification?.state === "PENDING" || lease.verification?.state === "UNKNOWN";
    const end = unconfirmed ? now : Date.parse(lease.verification?.verifiedAt ?? lease.revokedAt ?? lease.expiresAt);
    const from = Math.max(start, windowStart);
    const to = Math.min(end, now);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return [];
    const active = lease.status === "ACTIVE" && end > now;
    return [{
      id: lease.id, holder: lease.issuedTo, start, end: to, active, unconfirmed,
      offset: (from - windowStart) / HISTORY_WINDOW_MS,
      fraction: (to - from) / HISTORY_WINDOW_MS,
    }];
  }).sort((a, b) => b.start - a.start);
}
