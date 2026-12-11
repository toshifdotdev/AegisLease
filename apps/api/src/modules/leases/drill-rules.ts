/**
 * Pure rules for revocation drills: when one is due, and how a failure is
 * explained. No database or network access, so they are unit-tested directly.
 */

export type DrillStep = "issue" | "connect" | "revoke" | "session_survived" | "login_survived";

export const DRILL_STEPS: Array<{ id: DrillStep; label: string }> = [
  { id: "issue", label: "Create a test login" },
  { id: "connect", label: "Connect with it" },
  { id: "revoke", label: "Revoke it" },
  { id: "session_survived", label: "Check the open session was ended" },
  { id: "login_survived", label: "Check the login no longer works" },
];

/** A drill that started this long ago and never finished is treated as abandoned. */
export const DRILL_STALE_MS = 5 * 60_000;

export function isDrillDue(t: { drillEnabled: boolean; drillIntervalHours: number; drillLastRunAt: Date | null }, now: Date): boolean {
  if (!t.drillEnabled) return false;
  if (!t.drillLastRunAt) return true;
  return now.getTime() - t.drillLastRunAt.getTime() >= t.drillIntervalHours * 3_600_000;
}

/** When the next scheduled drill runs, or null when drills are off. */
export function nextDrillAt(t: { drillEnabled: boolean; drillIntervalHours: number; drillLastRunAt: Date | null }, now: Date): Date | null {
  if (!t.drillEnabled) return null;
  if (!t.drillLastRunAt) return now;
  return new Date(t.drillLastRunAt.getTime() + t.drillIntervalHours * 3_600_000);
}

/**
 * Turns a raw error from a failed step into a sentence an operator can act
 * on. The original message is kept after it, so nothing is hidden.
 */
export function explainDrillFailure(step: DrillStep, raw: string): string {
  const m = raw.toLowerCase();
  const reason = (() => {
    if (/econnrefused|enotfound|etimedout|timeout expired|connection terminated unexpectedly|getaddrinfo|could not connect/.test(m)) {
      return "The database couldn't be reached from AegisLease.";
    }
    if (/not (an )?approved|egress|route/.test(m)) return "The database's address isn't on the server's approved list.";
    if (/password authentication failed/.test(m)) {
      return step === "connect" ? "The new test login was refused. The database may limit who can log in (pg_hba.conf)." : "The stored admin connection was refused. Its password may have changed.";
    }
    if (/permission denied to create role|must have createrole|createrole/.test(m)) return "The connector role can't create logins. Give it CREATEROLE.";
    if (/have not drained/.test(m)) return "An open session didn't end within 5 seconds. The connector role may not be allowed to end other sessions; grant it pg_signal_backend.";
    if (/permission denied to terminate|must be a (superuser|member of the role)/.test(m)) return "The connector role isn't allowed to end other sessions. Grant it pg_signal_backend.";
    if (/role or session still exists/.test(m)) return "After revoking, the database still showed the test login or one of its sessions.";
    if (/ownership could not be verified/.test(m)) return "The test login on the database didn't carry AegisLease's ownership marker, so it was left alone.";
    if (/permission denied/.test(m)) return "The connector role is missing a privilege the revocation needs.";
    if (step === "session_survived") return "The session that was open during the revoke still answered queries afterwards.";
    if (step === "login_survived") return "A fresh connection with the revoked login still succeeded.";
    return null;
  })();
  const detail = raw.trim().slice(0, 300);
  return reason ? (detail && !reason.includes(detail) ? `${reason} (${detail})` : reason) : detail || "The step failed without an error message.";
}
