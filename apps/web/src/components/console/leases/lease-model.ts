import type { EnvironmentName } from "@aegislease/shared";
import type { LeaseRecord } from "@/components/dashboard/types";

export const ENV_LABEL: Record<EnvironmentName, string> = { dev: "Development", staging: "Staging", prod: "Production" };

const LIVE = new Set<LeaseRecord["status"]>(["PROVISIONING", "ACTIVE"]);
/** Still grants access, or might: live, or ending but not yet confirmed. */
export const isLive = (l: LeaseRecord) => LIVE.has(l.status);

export const secondsLeft = (l: LeaseRecord, now: number) => Math.max(0, Math.ceil((Date.parse(l.expiresAt) - now) / 1000));

/** Compact duration: 45s, 2m 05s, 1h 04m, 2d 3h. */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}

/** Plain length for choices and limits: 5 min, 30 min, 1 h, 4 h. */
export function formatLength(seconds: number): string {
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  const h = seconds / 3600;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

export const timeAgo = (iso: string | null | undefined, now: number) => {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

/** Running low: under five minutes, or under a fifth of the lease. */
export const isEndingSoon = (l: LeaseRecord, now: number) => {
  const left = secondsLeft(l, now);
  return left < 300 || left < l.ttlSeconds * 0.2;
};

export function accessLabel(l: Pick<LeaseRecord, "scope" | "grantedRole">) {
  if (l.grantedRole) return { text: l.grantedRole, mono: true, hint: l.scope === "READ_WRITE" ? "Existing role · read & write" : "Existing role · read only" };
  return { text: l.scope === "READ_WRITE" ? "Read & write" : "Read only", mono: false, hint: undefined };
}

export type IdentityKind = "agent" | "ci" | "query" | "person" | "other";
/** Who holds the lease, from the issuedTo label the API records. */
export function identity(issuedTo: string): { kind: IdentityKind; name: string } {
  const m = /^(agent|ci|query|jit|sandbox-visitor):(.*)$/.exec(issuedTo);
  // jit: leases come from an approved access request and belong to that person.
  if (m?.[1] === "jit") return { kind: "person", name: m[2] || issuedTo };
  if (m) return { kind: m[1] === "sandbox-visitor" ? "other" : (m[1] as IdentityKind), name: m[2] || issuedTo };
  if (issuedTo.includes("@")) return { kind: "person", name: issuedTo };
  return { kind: "other", name: issuedTo };
}

/** A lease from an approved access request ends when the approval does; only admins can extend it. */
export const canExtendLease = (l: Pick<LeaseRecord, "issuedTo">, canManage: boolean) =>
  canManage || !l.issuedTo.startsWith("jit:");

export const initials = (s: string) =>
  s.split(/[@.\s_-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";

/** How an ended lease finished, in words. */
export function endedSummary(l: LeaseRecord): { text: string; tone: "ok" | "warn" | "muted" } {
  const v = l.verification?.state;
  if (v === "PENDING" || l.status === "REVOKING" || l.status === "EXPIRING") return { text: "Cleanup pending", tone: "warn" };
  const how = l.status === "EXPIRED" ? "Expired" : "Revoked";
  if (v === "CONFIRMED") return { text: `${how} · confirmed gone`, tone: "ok" };
  return { text: how, tone: "muted" };
}

const REASONS: Record<string, string> = {
  ttl_expired: "time ran out",
  manual_revoke: "revoked by hand",
  console_manual_revoke: "revoked in the console",
  console_emergency_kill_switch: "kill switch",
  emergency_kill_switch: "kill switch",
  query_complete: "query finished",
  mcp_agent_done: "agent finished",
  mcp_session_ended: "agent session ended",
  heartbeat_missed_deadman_switch: "heartbeats stopped",
  ttl_expired_reconciled: "time ran out",
  provisioning_abandoned: "issue didn't finish",
  provisioning_incomplete: "issue didn't finish",
  target_disconnect: "database disconnected",
  revocation_drill: "revocation drill",
  cli_sigint_exit: "CLI stopped",
  sdk_process_exit: "process exited",
};
export const reasonLabel = (reason: string | null) => (reason ? REASONS[reason] ?? reason.replace(/_/g, " ") : "");
