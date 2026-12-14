import type { AuditAction } from "@aegislease/shared";
import type { AuditEntry } from "@/components/dashboard/types";
import { formatLength, reasonLabel } from "../leases/lease-model";
import { denialLabel } from "../proxy/denials";

export type AuditCategory = "access" | "secrets" | "security" | "people" | "workspace";

export const CATEGORY_LABEL: Record<AuditCategory, string> = {
  access: "Access and leases",
  secrets: "Secrets",
  security: "Alerts and integrity",
  people: "People and sign-in",
  workspace: "Workspace",
};

/** Which group each action is filtered under. */
export const CATEGORY: Record<AuditAction, AuditCategory> = {
  LEASE_ISSUED: "access", LEASE_RENEWED: "access", LEASE_EXPIRED: "access", LEASE_REVOKED: "access",
  PROXY_REQUEST_DENIED: "security",
  PROXY_SECRET_ECHO: "security",
  LEASE_QUERY_EXECUTED: "access", SANDBOX_QUERY_EXECUTED: "access", KILL_SWITCH_TRIGGERED: "access",
  ACCESS_REQUEST_CREATED: "access", ACCESS_REQUEST_APPROVED: "access", ACCESS_REQUEST_DENIED: "access", EMERGENCY_APPROVERS_UPDATED: "access",
  ACCESS_REQUEST_FIRST_APPROVAL: "access", PROD_APPROVAL_POLICY_UPDATED: "access",
  DB_TARGET_REGISTERED: "access", DB_TARGET_ROTATED: "access", DB_TARGET_DISCONNECTING: "access", DB_TARGET_DISCONNECTED: "access",
  DB_TARGET_ENVIRONMENT_ASSIGNED: "access", DB_TARGET_ROLES_UPDATED: "access",
  CONNECTOR_CREATED: "workspace", CONNECTOR_ENROLLED: "workspace", CONNECTOR_REVOKED: "workspace",
  AGENT_IDENTITY_CREATED: "access", AGENT_IDENTITY_REVOKED: "access", BURN_LINK_CREATED: "access", BURN_LINK_CONSUMED: "access",
  SECRET_CREATED: "secrets", SECRET_ROTATED: "secrets", SECRET_DELETED: "secrets", SECRETS_BULK_IMPORTED: "secrets",
  SECRET_REVEALED: "secrets", SECRETS_EXPORTED: "secrets", PERSONAL_OVERRIDE_SET: "secrets", KEK_ROTATED: "secrets",
  CANARY_CREATED: "security", CANARY_TRIGGERED: "security", CANARY_ACKNOWLEDGED: "security", CANARY_REMOVED: "security",
  REFRESH_TOKEN_REUSE: "security", WEBHOOK_ENDPOINT_CREATED: "security", WEBHOOK_ENDPOINT_UPDATED: "security",
  WEBHOOK_ENDPOINT_DELETED: "security", WEBHOOK_SECRET_ROTATED: "security", WEBHOOK_TEST: "security",
  AUDIT_RETENTION_UPDATED: "security", AUDIT_PRUNED: "security",
  ORG_CREATED: "people", MEMBER_ADDED: "people", MEMBER_LEFT: "people", MEMBER_INVITED: "people", MEMBER_INVITE_REVOKED: "people", MEMBER_REMOVED: "people",
  MEMBER_ROLE_CHANGED: "people", API_TOKEN_CREATED: "people", API_TOKEN_REVOKED: "people", SERVICE_TOKEN_CREATED: "people",
  SERVICE_TOKEN_REVOKED: "people", EMAIL_VERIFIED: "people", PASSWORD_RESET: "people", TWO_FACTOR_ENABLED: "people",
  TWO_FACTOR_DISABLED: "people", TWO_FACTOR_RECOVERY_CODES_RESET: "people", SESSION_REVOKED: "people", OIDC_LOGIN: "people", SAML_CONFIGURED: "people", SAML_LOGIN: "people",
  SCIM_TOKEN_CREATED: "people", SCIM_TOKEN_REVOKED: "people", SCIM_USER_PROVISIONED: "people", SCIM_USER_UPDATED: "people",
  SCIM_USER_DEACTIVATED: "people",
  PROJECT_CREATED: "workspace", PROJECT_RENAMED: "workspace", PROJECT_DELETED: "workspace", BILLING_SUBSCRIPTION_UPDATED: "workspace",
  BILLING_REFUND_UPDATED: "workspace", BILLING_DISPUTE_UPDATED: "workspace",
  ACCOUNT_DELETED: "people", ACCOUNT_DATA_EXPORTED: "people", ORG_DELETED: "workspace", ORG_UPDATED: "workspace", ORG_LOGO_UPDATED: "workspace", ORG_LOGO_REMOVED: "workspace",
  REVOCATION_RECEIPT_ISSUED: "access", LEASE_REVOCATION_STALLED: "access",
  REVOCATION_DRILL_PASSED: "access", REVOCATION_DRILL_FAILED: "access", REVOCATION_DRILL_SETTINGS_UPDATED: "access",
};

export const actionsIn = (c: AuditCategory) => (Object.keys(CATEGORY) as AuditAction[]).filter((a) => CATEGORY[a] === c);

/** Someone may be attacking: shown in red. */
export const CRITICAL = new Set(["CANARY_TRIGGERED", "KILL_SWITCH_TRIGGERED", "REFRESH_TOKEN_REUSE", "LEASE_REVOCATION_STALLED", "REVOCATION_DRILL_FAILED"]);
/** Plaintext left the vault: marked so it stands out when reviewing. */
export const PLAINTEXT = new Set(["SECRET_REVEALED", "SECRETS_EXPORTED", "BURN_LINK_CONSUMED"]);

const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const env = (m: Record<string, unknown>) => (str(m.environment) ? ` in ${m.environment}` : "");
const key = (m: Record<string, unknown>) => str(m.key) ?? str(m.keyName) ?? "a secret";
const who = (m: Record<string, unknown>) => str(m.memberEmail) ?? str(m.inviteEmail) ?? str(m.email);
const role = (v: unknown) => (str(v) ? String(v).toLowerCase() : "a new role");
const scope = (m: Record<string, unknown>) => (m.scope === "READ_WRITE" ? "read-write" : m.scope === "READ_ONLY" ? "read-only" : "");
const length = (m: Record<string, unknown>) => {
  const s = num(m.ttlSeconds) ?? num(m.effectiveTtlSeconds) ?? num(m.approvedTtlSeconds) ?? num(m.requestedTtlSeconds);
  return s ? ` for ${formatLength(s)}` : "";
};

/** One sentence for what happened. The actor is shown separately. */
export function describe(e: Pick<AuditEntry, "action" | "metadata" | "targetId">): string {
  const m = e.metadata ?? {};
  const n = (k: string) => num(m[k]);
  switch (e.action as AuditAction) {
    case "SECRET_CREATED": return `Added ${key(m)}${env(m)}`;
    case "SECRET_ROTATED":
      return m.operation === "rollback"
        ? `Switched ${key(m)}${env(m)} back to v${m.toVersion}`
        : str(m.key) ? `Stored a new value for ${m.key}${env(m)}${n("toVersion") ? ` (v${m.toVersion})` : ""}` : `Changed secrets${env(m)}`;
    case "SECRET_DELETED": return `Deleted ${key(m)}${env(m)}`;
    case "SECRETS_BULK_IMPORTED": return `Imported a .env file${env(m)}: ${n("createdCount") ?? 0} added, ${n("updatedCount") ?? 0} updated`;
    case "SECRET_REVEALED": return `Revealed ${key(m)}${env(m)}${n("version") ? ` (v${m.version})` : ""}`;
    case "SECRETS_EXPORTED": return `Exported ${n("secretCount") ?? "all"} secrets${env(m)} as ${m.format === "json" ? "JSON" : ".env"}`;
    case "PERSONAL_OVERRIDE_SET": return `Set a personal override for ${key(m)}${env(m)}`;
    case "KEK_ROTATED": return `Rotated the workspace key to v${m.newKekVersion ?? "?"}`;
    case "LEASE_ISSUED": return `Issued ${scope(m) ? `a ${scope(m)} ` : "a "}lease${str(m.grantedRole) ? ` with the role ${m.grantedRole}` : ""}${env(m)}${length(m)}`;
    case "LEASE_RENEWED": return `Extended ${str(m.pgRoleName) ?? "a lease"}${n("newRemainingSeconds") ? `, ${formatLength(n("newRemainingSeconds")!)} left` : ""}`;
    case "LEASE_EXPIRED": return "A lease ran out and was removed";
    case "LEASE_REVOKED": return `Revoked a lease${str(m.reason) ? `: ${reasonLabel(String(m.reason))}` : ""}`;
    case "PROXY_REQUEST_DENIED": return `Refused ${n("count") ?? 1} proxy request${(n("count") ?? 1) === 1 ? "" : "s"}: ${denialLabel(m.code)}`;
    case "PROXY_SECRET_ECHO": return "Removed the proxy's key from an upstream response";
    case "LEASE_QUERY_EXECUTED": return `Ran a query${m.ok === false ? " that failed" : ""}${str(m.grantedRole) ? ` as ${m.grantedRole}` : ""}`;
    case "SANDBOX_QUERY_EXECUTED": return "Ran a query in the sandbox";
    case "KILL_SWITCH_TRIGGERED": return `Ran the kill switch: ${n("revokedLeaseCount") ?? 0} leases ended${str(m.reason) ? ` (${String(m.reason).replace(/_/g, " ")})` : ""}`;
    case "ACCESS_REQUEST_CREATED": return `Requested ${scope(m) ? `${scope(m)} ` : ""}access${env(m)}${length(m)}`;
    case "ACCESS_REQUEST_APPROVED": return `Approved ${str(m.requestedBy) ? `${m.requestedBy}'s` : "an"} access request${env(m)}${length(m)}${m.namedApprover === true ? " as a named emergency approver" : ""}`;
    case "EMERGENCY_APPROVERS_UPDATED": return "Changed the project's emergency approvers";
    case "CONNECTOR_CREATED": return `Added the connector ${str(m.name) ?? ""}`.trim();
    case "CONNECTOR_ENROLLED": return "A connector enrolled and connected";
    case "CONNECTOR_REVOKED": return `Removed the connector ${str(m.name) ?? ""}`.trim();
    case "ACCESS_REQUEST_FIRST_APPROVAL": return `Recorded the first of two approvals${env(m)}${length(m)}`;
    case "PROD_APPROVAL_POLICY_UPDATED": return m.prodRequiresTwoApprovals === true ? "Required two approvals for production" : "Restored one approval for new production reviews";
    case "ACCESS_REQUEST_DENIED": return "Denied an access request";
    case "DB_TARGET_REGISTERED": return `Registered the database ${str(m.name) ?? str(m.targetName) ?? ""}`.trim();
    case "DB_TARGET_ROTATED": return `Rotated the admin password of ${str(m.targetName) ?? "a database"}`;
    case "DB_TARGET_DISCONNECTING": return `Started disconnecting ${str(m.targetName) ?? "a database"}`;
    case "DB_TARGET_DISCONNECTED": return `Disconnected ${str(m.targetName) ?? "a database"}`;
    case "DB_TARGET_ENVIRONMENT_ASSIGNED": return `Put ${str(m.targetName) ?? "a database"} in ${str(m.environment) ?? "an environment"}`;
    case "DB_TARGET_ROLES_UPDATED": return `Changed the approved roles on ${str(m.targetName) ?? "a database"}`;
    case "AGENT_IDENTITY_CREATED": return `Registered the agent ${str(m.agentName) ?? ""}`.trim();
    case "AGENT_IDENTITY_REVOKED": return `Revoked the agent ${str(m.agentName) ?? ""}${n("revokedLeases") ? ` and its ${m.revokedLeases} live ${m.revokedLeases === 1 ? "token" : "tokens"}` : ""}`.trim();
    case "BURN_LINK_CREATED": return "Created a burn-after-reading link";
    case "BURN_LINK_CONSUMED": return "A burn-after-reading link was opened";
    case "CANARY_CREATED": return `Planted the canary ${key(m)}${env(m)}`;
    case "CANARY_TRIGGERED": return `Canary ${key(m)} was used${str(m.attackerIp) ? ` from ${m.attackerIp}` : ""}${m.vector === "honey-burn-link" ? " (honey burn link)" : ""}`;
    case "CANARY_ACKNOWLEDGED": return `Marked the ${key(m)} trip handled`;
    case "CANARY_REMOVED": return `Removed the canary ${key(m)}`;
    case "REFRESH_TOKEN_REUSE": return "A used sign-in token was presented again, so every session in that family was ended";
    case "WEBHOOK_ENDPOINT_CREATED": return `Added a webhook to ${host(m.url)}`;
    case "WEBHOOK_ENDPOINT_UPDATED": return `Changed the webhook to ${host(m.url)}${m.isActive === false ? ": paused" : m.isActive === true ? ": resumed" : ""}`;
    case "WEBHOOK_ENDPOINT_DELETED": return `Deleted the webhook to ${host(m.url)}`;
    case "WEBHOOK_SECRET_ROTATED": return `Gave the webhook to ${host(m.url)} a new signing secret`;
    case "WEBHOOK_TEST": return "Sent a test webhook";
    case "AUDIT_RETENTION_UPDATED": return `Set audit retention to ${n("auditRetentionDays") ?? "?"} days`;
    case "AUDIT_PRUNED": return `Removed ${n("prunedCount") ?? 0} entries older than ${n("retentionDays") ?? "?"} days`;
    case "ORG_CREATED": return "Created the workspace";
    case "ORG_UPDATED": return `Renamed the workspace${str(m.previousName) ? ` from ${m.previousName}` : ""} to ${str(m.name) ?? "a new name"}`;
    case "ORG_LOGO_UPDATED": return "Changed the workspace logo";
    case "ORG_LOGO_REMOVED": return "Removed the workspace logo";
    case "REVOCATION_RECEIPT_ISSUED": return `Signed the revocation receipt for ${str(m.pgRoleName) ?? "a lease"}${n("sessionsEnded") ? `: ${m.sessionsEnded} ${m.sessionsEnded === 1 ? "session" : "sessions"} ended` : ""}`;
    case "REVOCATION_DRILL_PASSED": return `Revocation drill passed on ${str(m.targetName) ?? "a database"}`;
    case "REVOCATION_DRILL_FAILED": return `Revocation drill failed on ${str(m.targetName) ?? "a database"}${str(m.failedStep) ? ` at "${String(m.failedStep).replace(/_/g, " ")}"` : ""}`;
    case "REVOCATION_DRILL_SETTINGS_UPDATED": return m.enabled ? `Turned on revocation drills for ${str(m.targetName) ?? "a database"}, every ${n("intervalHours") ?? 24} h` : `Turned off revocation drills for ${str(m.targetName) ?? "a database"}`;
    case "LEASE_REVOCATION_STALLED": return `The database still hadn't confirmed ${str(m.pgRoleName) ?? "a lease"} gone after ${n("minutesPending") ?? "?"} min`;
    case "MEMBER_LEFT": return "Left the workspace";
    case "MEMBER_ADDED": return `Added ${who(m) ?? "a member"}${str(m.role) ? ` as ${role(m.role)}` : ""}`;
    case "MEMBER_INVITED": return `Invited ${who(m) ?? "someone"}${str(m.role) ? ` as ${role(m.role)}` : ""}`;
    case "MEMBER_INVITE_REVOKED": return `Cancelled the invite for ${who(m) ?? "someone"}`;
    case "MEMBER_REMOVED": return `Removed ${who(m) ?? "a member"}`;
    case "MEMBER_ROLE_CHANGED": return `Changed ${who(m) ?? "a member"}'s role${str(m.previousRole) ? ` from ${role(m.previousRole)}` : ""} to ${role(m.newRole)}`;
    case "API_TOKEN_CREATED": return `Created the CLI token ${str(m.name) ?? ""}`.trim();
    case "API_TOKEN_REVOKED": return `Revoked the CLI token ${str(m.name) ?? ""}`.trim();
    case "SERVICE_TOKEN_CREATED": return `Created the service token ${str(m.name) ?? ""}${env(m)}`.trim();
    case "SERVICE_TOKEN_REVOKED": return `Revoked the service token ${str(m.name) ?? ""}`.trim();
    case "EMAIL_VERIFIED": return "Verified their email address";
    case "PASSWORD_RESET": return "Reset their password";
    case "TWO_FACTOR_ENABLED": return "Turned on two-factor sign-in";
    case "TWO_FACTOR_DISABLED": return "Turned off two-factor sign-in";
    case "TWO_FACTOR_RECOVERY_CODES_RESET": return "Made new two-factor recovery codes";
    case "SESSION_REVOKED": return m.scope === "all" ? "Signed out everywhere" : m.scope === "others" ? `Signed out ${n("revokedCount") ?? "their"} other sessions` : "Signed out a session";
    case "OIDC_LOGIN": return `Signed in with ${str(m.provider) ?? "single sign-on"}`;
    case "SAML_CONFIGURED": return "Changed SAML single sign-on";
    case "SAML_LOGIN": return "Signed in with SAML";
    case "SCIM_TOKEN_CREATED": return "Created a SCIM provisioning token";
    case "SCIM_TOKEN_REVOKED": return "Revoked a SCIM provisioning token";
    case "SCIM_USER_PROVISIONED": return `Your directory added ${str(m.email) ?? "a person"}`;
    case "SCIM_USER_UPDATED": return `Your directory updated ${str(m.email) ?? "a person"}`;
    case "SCIM_USER_DEACTIVATED": return `Your directory deactivated ${str(m.email) ?? "a person"}`;
    case "PROJECT_RENAMED": return `Renamed ${m.previousName} to ${m.name}`;
    case "PROJECT_DELETED": return `Deleted project ${m.name}`;
    case "PROJECT_CREATED": return `Created the project ${str(m.name) ?? ""}`.trim();
    case "BILLING_SUBSCRIPTION_UPDATED":
      return m.previousTier && m.newTier && m.previousTier !== m.newTier
        ? `Plan changed from ${String(m.previousTier).toLowerCase()} to ${String(m.newTier).toLowerCase()}`
        : `Subscription updated${str(m.subscriptionStatus) ? ` (${m.subscriptionStatus})` : ""}`;
    case "BILLING_REFUND_UPDATED": {
      const amount = typeof m.amount === "number" ? ` of ${(m.amount / 100).toFixed(2)} ${str(m.currency) ?? ""}`.trimEnd() : "";
      const what = { requested: "Asked for a refund", pending: "Refund accepted by the payment provider", succeeded: "Refunded",
        retrying: "Refund delayed, retrying", expired: "Refund window closed before the refund went through" }[String(m.status)] ?? "Refund updated";
      return `${what}${amount}`;
    }
    case "BILLING_DISPUTE_UPDATED": return `Card dispute ${String(m.status ?? "updated").replace(/^dispute_/, "").replace(/_/g, " ")}`;
    default: return e.action.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  }
}

function host(v: unknown) {
  try { return new URL(String(v)).host; } catch { return "an endpoint"; }
}

/** How the actor reads in the log: people by address, the rest by what they are. */
export function actorLabel(actor: string): { name: string; kind: "person" | "system" | "intruder" | "agent" | "ci" | "token" } {
  const m = /^([a-z-]+):(.*)$/.exec(actor);
  if (!m) return { name: actor, kind: actor.includes("@") ? "person" : "system" };
  const [, kind, rest] = m;
  if (kind === "intruder") return { name: `Unknown caller ${rest}`, kind: "intruder" };
  if (kind === "system") return { name: rest === "retention" ? "Retention" : rest === "canary-tripwire" ? "Canary" : `AegisLease (${rest.replace(/-/g, " ")})`, kind: "system" };
  if (kind === "agent") return { name: rest, kind: "agent" };
  if (kind === "ci") return { name: rest, kind: "ci" };
  if (kind === "service-token" || kind === "pat") return { name: rest, kind: "token" };
  return { name: actor, kind: "system" };
}
