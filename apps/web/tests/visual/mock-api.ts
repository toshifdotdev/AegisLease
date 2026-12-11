import type { Page, Route } from "@playwright/test";

// Fixed "now" for every test so countdowns and relative times never drift.
export const NOW = new Date("2026-12-10T06:58:00.000Z");
const at = (secondsFromNow: number) => new Date(NOW.getTime() + secondsFromNow * 1000).toISOString();

const QUOTAS = {
  maxProjects: 20, maxSecretsPerProject: 1000, maxDbTargets: 10, maxLeaseTtlSeconds: 86400,
  maxSeats: 15, allowScopedProxy: true, allowKekRotation: true, allowEnterpriseSso: false,
};

const profile = {
  id: "usr_clara", email: "clara@kestrel.systems", name: "Clara Okafor", authType: "PASSWORD",
  emailVerified: true, twoFactorEnabled: true, recoveryCodesLeft: 2, avatarVersion: null, imageUploadsEnabled: true,
  organizations: [{ id: "org_kestrel", name: "Kestrel Systems", slug: "kestrel-systems", planTier: "SHIELD", role: "OWNER", quotas: QUOTAS, logoVersion: "1765000000000" }],
};

const target = (id: string, name: string, env: string, roles: Array<{ roleName: string; access: string; description: string | null }> = []) => ({
  id, name, environmentName: env, disconnectRequestedAt: null, defaultSchema: "public",
  maxLeaseTtlSeconds: 14400, isSandbox: false, createdAt: at(-86400 * 30), updatedAt: at(-86400 * 3), roles,
  // Staging runs daily drills; the others have them off.
  drillEnabled: id === "tgt_staging", drillIntervalHours: 24, drillBlocksLeases: false,
  drillLastRunAt: id === "tgt_staging" ? at(-3 * 3600) : null, drillLastOk: id === "tgt_staging" ? true : null,
});
const drill = (id: string, ok: boolean, ago: number, extra: Record<string, unknown> = {}) => ({
  id, trigger: "schedule", requestedBy: "system:revocation-drill", startedAt: at(-ago - 2), finishedAt: at(-ago), ok,
  failedStep: ok ? null : "revoke", error: ok ? null : "An open session didn't end within 5 seconds. Grant the connector role pg_signal_backend.",
  leaseId: ok ? "lse_a1c9e5" : null, receiptId: ok ? "rcpt_drill" : null, sessionsEnded: ok ? 1 : null, durationMs: 1840, ...extra,
});
const DRILLS = [drill("drl_3", true, 3 * 3600), drill("drl_2", true, 27 * 3600), drill("drl_1", false, 51 * 3600)];
const DRILL_SETTINGS = { enabled: true, intervalHours: 24, blocksLeases: false, lastRunAt: at(-3 * 3600), lastOk: true, running: false, nextRunAt: at(21 * 3600) };
const TARGET_NAMES: Record<string, string> = {
  tgt_prod_replica: "payments-prod-replica", tgt_prod_primary: "payments-prod-primary", tgt_staging: "payments-staging-pg", tgt_dev: "payments-dev-pg",
};

export const PROJECT_NAME = "payments-core";
const project = {
  id: "prj_payments", name: PROJECT_NAME, description: "Core billing API & RDS cluster",
  environments: ["dev", "staging", "prod"].map((name, i) => ({ id: `env_${name}`, name, maxLeaseTtlSeconds: 14400, _count: { secrets: 48 - i, leases: 3 } })),
  databaseTargets: [
    target("tgt_prod_replica", "payments-prod-replica", "prod", [{ roleName: "analytics_ro", access: "READ_ONLY", description: "Reporting views across schemas" }]),
    target("tgt_prod_primary", "payments-prod-primary", "prod"),
    target("tgt_staging", "payments-staging-pg", "staging"),
    target("tgt_dev", "payments-dev-pg", "dev"),
  ],
  _count: { databaseTargets: 4, leases: 9 },
};

const lease = (id: string, targetId: string, scope: string, issuedTo: string, ttl: number, left: number, extra: Record<string, unknown> = {}) => ({
  id, type: "POSTGRES_DYNAMIC", scope, status: "ACTIVE", verification: null,
  pgRoleName: `lease_${id.slice(-6)}`, grantedRole: null, issuedTo, agentIdentityId: null, ttlSeconds: ttl,
  heartbeatIntervalSeconds: null, lastHeartbeatAt: null, expiresAt: at(left), revokedAt: null,
  revocationReason: null, createdAt: at(left - ttl),
  environment: { name: project.databaseTargets.find((t) => t.id === targetId)!.environmentName },
  databaseTargetId: targetId, databaseTarget: { id: targetId, name: TARGET_NAMES[targetId] }, ...extra,
});
const ended = (state: "PENDING" | "CONFIRMED", ago: number, reason: string) => ({
  status: state === "PENDING" ? "REVOKING" : "REVOKED", revokedAt: at(-ago), revocationReason: reason,
  verification: { state, requestedAt: at(-ago), lastAttemptAt: at(state === "PENDING" ? -60 : -ago), verifiedAt: state === "CONFIRMED" ? at(-ago) : null },
  receipt: state === "CONFIRMED" ? { id: `rcpt_${reason}`, createdAt: at(-ago) } : null,
});

/** The signed receipt for the support-triage lease that ended with its agent session. */
const RECEIPT = {
  receipt: {
    type: "aegislease.revocation-receipt", version: 1, receiptId: "rcpt_mcp_session_ended", issuedAt: at(-7298), environment: "prod",
    organization: { id: "org_kestrel", name: "Kestrel Systems" }, project: { id: "prj_payments", name: PROJECT_NAME },
    lease: { id: "lse_a1c9e5", holder: "agent:support-triage", agent: "support-triage", access: "READ_ONLY", grantedRole: null, roleName: "lease_a1c9e5", issuedAt: at(-7600), scheduledEnd: at(-7300) },
    database: { targetId: "tgt_prod_replica", name: "payments-prod-replica", databaseName: "payments", serverVersion: "16.4", systemIdentifier: "7312650983451209817" },
    revocation: { outcome: "revoked", reason: "mcp_session_ended", requestedBy: "agent:support-triage", requestedAt: at(-7300), confirmedAt: at(-7298), secondsToConfirm: 2,
      loginDisabledFirst: true, sessionsEnded: 2, sessionsRemaining: 0, roleRemoved: true, roleAbsentAtCheck: true, objectsKeptAndReassigned: 0 },
    scope: "This confirms what the connector role could see on the database server named here: the lease's role is gone from pg_roles and no session for it is left in pg_stat_activity. Read replicas, and connection poolers such as PgBouncer that keep their own server connections, are outside this check.",
  },
  signature: { alg: "Ed25519", keyId: "9f3c2a71d4e8b605", value: "c2lnbmF0dXJlLXRlc3Qtb25seQ==" },
  sha256: "4b1e0d3a9c27f6e58d1a0b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5a6",
  auditEntry: { sequence: 1827, entryHash: "8d2f61c04b9e3a7f5c1d0e2b4a6f8c9d1e3f5a7b9c0d2e4f6a8b0c1d3e5f7a9b" },
};

const proxyLease = {
  id: "lse_pxy771", type: "SCOPED_PROXY", scope: "READ_ONLY", status: "ACTIVE", verification: null, pgRoleName: null, grantedRole: null,
  issuedTo: "agent:support-triage", agentIdentityId: "agt_support" as string | null, ttlSeconds: 3600,
  heartbeatIntervalSeconds: 60 as number | null, lastHeartbeatAt: at(-25) as string | null,
  labels: ["ticket=OPS-12", "run=nightly"],
  expiresAt: at(2140), revokedAt: null, revocationReason: null, createdAt: at(-1460), environment: { name: "prod" },
  databaseTargetId: null, databaseTarget: null,
};

const leases = [
  lease("lse_c2d8f1", "tgt_prod_replica", "READ_ONLY", "agent:support-triage", 300, 125),
  lease("lse_7f3a2c", "tgt_prod_replica", "READ_ONLY", "ci:deploy-api", 1800, 760),
  lease("lse_e44a90", "tgt_prod_replica", "READ_ONLY", "agent:revenue-analyst", 14400, 11520, { grantedRole: "analytics_ro" }),
  lease("lse_b91e04", "tgt_prod_primary", "READ_WRITE", "clara@kestrel.systems", 3600, 2478, { heartbeatIntervalSeconds: 60, lastHeartbeatAt: at(-18) }),
  lease("lse_5c0e33", "tgt_staging", "READ_ONLY", "ci:integration-tests", 1800, 291),
  lease("lse_91aa07", "tgt_dev", "READ_WRITE", "amara.osei@kestrel.systems", 3600, 1690),
  lease("lse_3be1d2", "tgt_dev", "READ_ONLY", "agent:schema-review", 900, 236),
  lease("lse_0d4c12", "tgt_prod_primary", "READ_WRITE", "marcus.lee@kestrel.systems", 3600, -1980, ended("PENDING", 1980, "ttl_expired")),
  lease("lse_6f20b8", "tgt_dev", "READ_ONLY", "query:clara@kestrel.systems", 60, -4210, ended("CONFIRMED", 4210, "query_complete")),
  lease("lse_a1c9e5", "tgt_prod_replica", "READ_ONLY", "agent:support-triage", 300, -7300, ended("CONFIRMED", 7300, "mcp_session_ended")),
  proxyLease,
];

const agents = [
  { id: "agt_support", name: "support-triage", description: "Answers billing tickets from the replica", revokedAt: null, createdAt: at(-86400 * 9) },
  { id: "agt_revenue", name: "revenue-analyst", description: null, revokedAt: null, createdAt: at(-86400 * 2) },
];
const agentUsage = {
  generatedAt: NOW.toISOString(),
  agents: [{
    agentId: "agt_support", name: "support-triage", totalUsed: 186, totalRemaining: 14, activeLeases: 1,
    leases: [{ leaseId: "lse_pxy771", secretEcho: true, denials: { total: 23, byCode: { PROXY_PATH_BLOCKED: 23 }, lastCode: "PROXY_PATH_BLOCKED" }, usedRequests: 186, remainingRequests: 14, maxRequests: 200, spentUsd: 3.72, reservedUsd: 0.04, spendCapUsd: 5, meter: "tokens", inputTokens: 412000, outputTokens: 96000, expiresAt: at(2140) }],
  }],
};

const accessRequest = (id: string, extra: Record<string, unknown>) => ({
  id, projectId: project.id, environmentName: "prod", leaseType: "POSTGRES_DYNAMIC", scope: "READ_WRITE",
  requestedTtlSeconds: 1800, databaseTargetId: "tgt_prod_primary", reason: "INC-2304: reconcile failed payout batch",
  status: "PENDING", reviewNote: null, reviewedAt: null, approvedTtlSeconds: null, issuedLeaseId: null, claimedAt: null, createdAt: at(-360),
  requestedBy: { id: "usr_marcus", email: "marcus.lee@kestrel.systems", name: "Marcus Lee" }, reviewedBy: null, ...extra,
});
const amara = { id: "usr_amara", email: "amara.osei@kestrel.systems", name: "Amara Osei" };
const accessRequests = [
  accessRequest("req_inc2304", {}),
  accessRequest("req_old0091", { scope: "READ_ONLY", databaseTargetId: "tgt_prod_replica", reason: "Check refund totals for the Q4 report",
    requestedTtlSeconds: 3600, approvedTtlSeconds: 900, status: "APPROVED", reviewedAt: at(-86400), reviewedBy: amara, issuedLeaseId: "lse_gone01",
    claimedAt: at(-86300), createdAt: at(-86500), requestedBy: { id: "usr_clara", email: "clara@kestrel.systems", name: "Clara Okafor" } }),
  accessRequest("req_old0090", { environmentName: "staging", databaseTargetId: "tgt_staging", reason: "Drop the stale migration lock",
    status: "DENIED", reviewNote: "Use the runbook job instead", reviewedAt: at(-172000), reviewedBy: amara, createdAt: at(-172800) }),
];

const canary = (id: string, keyName: string, env: string, extra: Record<string, unknown> = {}) => ({
  id, keyName, tokenPrefix: `cny_${id.slice(-8).padStart(8, "0")}`, autoKillSwitch: false, triggeredCount: 0,
  lastTriggeredAt: null, lastAttackerIp: null, lastUserAgent: null, acknowledgedAt: null, acknowledgedBy: null,
  createdAt: at(-86400 * 20), environment: { name: env }, ...extra,
});
const canaries = [
  canary("can_stripe", "STRIPE_SECRET_KEY_LEGACY", "staging", {
    triggeredCount: 3, lastTriggeredAt: at(-2280), lastAttackerIp: "185.220.101.47", lastUserAgent: "python-requests/2.32",
  }),
  canary("can_billing", "BILLING_ADMIN_API_URL", "prod", { autoKillSwitch: true, createdAt: at(-86400 * 41) }),
  canary("can_backup", "BACKUP_DB_ADMIN_URL", "dev", {
    triggeredCount: 1, lastTriggeredAt: at(-86400 * 6), lastAttackerIp: "10.0.4.17", lastUserAgent: "curl/8.5.0",
    acknowledgedAt: at(-86400 * 6 + 900), acknowledgedBy: "amara.osei@kestrel.systems", createdAt: at(-86400 * 12),
  }),
];
const canaryTrips = [
  { id: "aud_t3", at: at(-2280), attackerIp: "185.220.101.47", userAgent: "python-requests/2.32", method: "GET", killSwitch: false },
  { id: "aud_t2", at: at(-2310), attackerIp: "185.220.101.47", userAgent: "python-requests/2.32", method: "POST", killSwitch: false },
  { id: "aud_t1", at: at(-5100), attackerIp: "45.155.205.233", userAgent: "Go-http-client/1.1", method: "GET", killSwitch: false },
];

const person = (id: string, name: string, email: string) => ({ id, name, email });
const inboxItems = [
  { id: "canary:can_stripe", kind: "canary_trip", severity: "critical", at: at(-2280),
    canary: { id: "can_stripe", keyName: "STRIPE_SECRET_KEY_LEGACY", environment: "staging", triggeredCount: 3, lastAttackerIp: "185.220.101.47", autoKillSwitch: false } },
  { id: "request:req_inc2304", kind: "access_request", severity: "review", at: at(-360), reviewable: true, mine: false,
    request: { id: "req_inc2304", environment: "prod", leaseType: "POSTGRES_DYNAMIC", scope: "READ_WRITE", requestedTtlSeconds: 1800,
      databaseTargetId: "tgt_prod_primary", reason: "INC-2304: reconcile failed payout batch", requestedBy: person("usr_marcus", "Marcus Lee", "marcus.lee@kestrel.systems") } },
  { id: "cleanup:lse_0d4c12", kind: "unconfirmed_revocation", severity: "warning", at: at(-60),
    lease: { id: "lse_0d4c12", pgRoleName: "lease_0d4c12", issuedTo: "marcus.lee@kestrel.systems", environment: "prod", databaseTarget: { id: "tgt_prod_primary", name: "payments-prod-primary" } } },
  { id: "drift", kind: "secret_drift", severity: "info", at: null, driftCount: 3, missing: { prod: 2, staging: 1, dev: 0 } },
];
/** An approved request waiting for Clara to collect it. Tests opt in with mockApi({ readyToClaim: true }). */
export const READY_TO_CLAIM = {
  id: "claim:req_clara01", kind: "ready_to_claim", severity: "review", at: at(-120),
  request: { id: "req_clara01", environment: "prod", leaseType: "POSTGRES_DYNAMIC", scope: "READ_WRITE", requestedTtlSeconds: 3600,
    approvedTtlSeconds: 900, reviewedBy: person("usr_amara", "Amara Osei", "amara.osei@kestrel.systems"), reviewNote: null, expiresAt: at(840) },
};

const CLAIMABLE_REQUEST = accessRequest("req_clara01", {
  requestedTtlSeconds: 3600, approvedTtlSeconds: 900, status: "APPROVED", reviewedAt: at(-120), reviewedBy: amara, issuedLeaseId: "lse_jit001",
  reason: "INC-2311: replay the stuck refunds", createdAt: at(-600), requestedBy: { id: "usr_clara", email: "clara@kestrel.systems", name: "Clara Okafor" },
});
const JIT_LEASE = lease("lse_jit001", "tgt_prod_primary", "READ_WRITE", "jit:clara@kestrel.systems", 900, 780);

const killPreview = {
  projectId: project.id, total: 8, holderCount: 7, canRun: true,
  byEnvironment: { prod: { database: 4, bundle: 0, proxy: 1 }, staging: { database: 1, bundle: 0, proxy: 0 }, dev: { database: 1, bundle: 1, proxy: 0 } },
  holders: [
    { holder: "agent:support-triage", database: 1, bundle: 0, proxy: 1, total: 2 },
    { holder: "agent:revenue-analyst", database: 1, bundle: 0, proxy: 0, total: 1 },
    { holder: "clara@kestrel.systems", database: 1, bundle: 0, proxy: 0, total: 1 },
    { holder: "marcus.lee@kestrel.systems", database: 1, bundle: 0, proxy: 0, total: 1 },
    { holder: "ci:deploy-api", database: 0, bundle: 1, proxy: 0, total: 1 },
    { holder: "amara.osei@kestrel.systems", database: 1, bundle: 0, proxy: 0, total: 1 },
    { holder: "agent:schema-review", database: 1, bundle: 0, proxy: 0, total: 1 },
  ],
};

const AUTHORS = ["clara@kestrel.systems", "marcus.lee@kestrel.systems", "amara.osei@kestrel.systems", "ci:deploy-api"];
/** A secret with `latest` versions, the newest `days` days ago and one more every 9 days before that. */
const secret = (id: string, key: string, latest: number, days: number, extra: { folder?: string; tags?: string[]; current?: number } = {}) => ({
  id, key, folder: extra.folder ?? null, tags: extra.tags ?? [], currentVersion: extra.current ?? latest,
  createdAt: at(-86400 * (days + 9 * latest)), updatedAt: at(-86400 * days),
  versions: Array.from({ length: latest }, (_, i) => latest - i).map((v, i) => ({
    id: `${id}_v${v}`, version: v, kekVersion: 2, createdBy: AUTHORS[(v + key.length) % AUTHORS.length], createdAt: at(-86400 * (days + 9 * i)),
  })),
});
const secrets = [
  secret("sec_db", "DATABASE_URL", 4, 3, { folder: "db", tags: ["core"] }),
  secret("sec_jwt", "JWT_SIGNING_KEY", 3, 21, { folder: "auth", tags: ["rotate-90d"] }),
  secret("sec_openai", "OPENAI_API_KEY", 3, 1, { folder: "ai", tags: ["llm"], current: 2 }),
  secret("sec_redis", "REDIS_URL", 1, 40),
  secret("sec_sentry", "SENTRY_DSN", 1, 64, { folder: "observability" }),
  secret("sec_stripe", "STRIPE_SECRET_KEY", 7, 2, { folder: "payments/stripe", tags: ["pci", "billing"] }),
  secret("sec_stripe_wh", "STRIPE_WEBHOOK_SECRET", 2, 12, { folder: "payments/stripe", tags: ["pci"] }),
];
/** Fake values, keyed by `<secret id>@<version>`. */
const SECRET_VALUES: Record<string, string> = {
  "sec_stripe@7": "sk_live_51Kestrel_test_only_7", "sec_stripe@6": "sk_live_51Kestrel_test_only_6",
  "sec_openai@2": "sk-proj-test-only-2", "sec_openai@3": "sk-proj-test-only-3",
};
const overrides = [{ id: "ovr_db", key: "DATABASE_URL", kekVersion: 2, updatedAt: at(-86400 * 5) }];

// Matches the Inbox drift item: 3 keys, 2 not in prod and 1 not in staging.
const has = (version: number, days: number) => ({ exists: true, version, updatedAt: at(-86400 * days) });
const MISSING = { exists: false };
const driftRows = [
  ["DATABASE_URL", has(6, 9), has(5, 4), has(4, 3)],
  ["JWT_SIGNING_KEY", has(2, 80), has(3, 30), has(3, 21)],
  ["LAUNCHDARKLY_SDK_KEY", has(1, 15), MISSING, has(2, 6)],
  ["OPENAI_API_KEY", MISSING, has(1, 8), has(2, 1)],
  ["REDIS_URL", has(1, 120), has(1, 40), has(1, 40)],
  ["SENTRY_DSN", has(1, 64), has(1, 64), has(1, 64)],
  ["STRIPE_SECRET_KEY", has(9, 2), has(4, 11), has(7, 2)],
  ["STRIPE_WEBHOOK_SECRET", MISSING, has(1, 12), has(2, 12)],
] as const;
const drift = {
  projectId: project.id, totalUniqueKeys: driftRows.length, inSyncCount: 5, driftCount: 3,
  missingByEnvironment: { prod: ["OPENAI_API_KEY", "STRIPE_WEBHOOK_SECRET"], staging: ["LAUNCHDARKLY_SDK_KEY"], dev: [] },
  matrix: driftRows.map(([key, prod, staging, dev]) => ({ key, presentInAll: prod.exists && staging.exists && dev.exists, prod, staging, dev })),
};

const webhooks = [
  { id: "whk_pager", url: "https://events.pagerduty.com/integration/aegis-7f3a/enqueue", description: "PagerDuty bridge for on-call",
    events: ["CANARY_TRIGGERED", "KILL_SWITCH_TRIGGERED", "LEASE_REVOKED"], isActive: true, lastTriggeredAt: at(-2280), lastStatusCode: 202, createdAt: at(-86400 * 30) },
  { id: "whk_siem", url: "https://siem.kestrel.systems/ingest/aegislease", description: null,
    events: ["CANARY_TRIGGERED", "KILL_SWITCH_TRIGGERED", "LEASE_REVOKED", "SECRET_CREATED", "SECRET_ROTATED", "SECRET_DELETED"], isActive: true,
    lastTriggeredAt: at(-1500), lastStatusCode: 503, createdAt: at(-86400 * 14) },
  { id: "whk_slack", url: "https://hooks.slack.com/services/T000/B000/test-only", description: "#payments-alerts",
    events: ["SECRET_ROTATED"], isActive: false, lastTriggeredAt: at(-86400 * 3), lastStatusCode: 200, createdAt: at(-86400 * 60) },
];
const body = (event: string, data: Record<string, unknown>) => JSON.stringify({ id: "evt_test_only", event, projectId: project.id, timestamp: at(-1500), data });
const delivery = (id: string, event: string, ago: number, extra: Record<string, unknown>) => ({
  id, event, attempt: 1, maxAttempts: 5, statusCode: 200, ok: true, error: null, payload: body(event, { key: "STRIPE_SECRET_KEY", environment: "prod" }),
  lastAttemptAt: at(-ago), completedAt: at(-ago), createdAt: at(-ago), ...extra,
});
const siemDeliveries = [
  delivery("dlv_4", "SECRET_ROTATED", 1500, { attempt: 2, statusCode: 503, ok: false, error: "receiver answered HTTP 503", completedAt: null }),
  delivery("dlv_3", "CANARY_TRIGGERED", 2280, { attempt: 5, statusCode: 503, ok: false, error: "receiver answered HTTP 503", completedAt: null,
    payload: body("CANARY_TRIGGERED", { severity: "CRITICAL", keyName: "STRIPE_SECRET_KEY_LEGACY", attackerIp: "185.220.101.47" }) }),
  delivery("dlv_2", "LEASE_REVOKED", 7300, { payload: body("LEASE_REVOKED", { leaseId: "lse_a1c9e5", reason: "mcp_session_ended" }) }),
  delivery("dlv_1", "WEBHOOK_TEST", 86400 * 2, { maxAttempts: 1 }),
];

const auditEntry = (seq: number, ago: number, actor: string, action: string, metadata: Record<string, unknown> = {}, projectId: string | null = project.id) => ({
  id: `aud_${seq}`, sequence: seq, organizationId: "org_kestrel", projectId, actor, action, targetId: `tgt_${seq}`, metadata,
  prevHash: (seq - 1).toString(16).padStart(64, "0"), entryHash: seq.toString(16).padStart(64, "0"), createdAt: at(-ago),
});
export const auditEntries = [
  auditEntry(1842, 60, "marcus.lee@kestrel.systems", "SECRET_REVEALED", { key: "STRIPE_SECRET_KEY", environment: "prod", version: 7 }),
  auditEntry(1841, 360, "marcus.lee@kestrel.systems", "ACCESS_REQUEST_CREATED", { environment: "prod", scope: "READ_WRITE", requestedTtlSeconds: 1800, reason: "INC-2304" }),
  auditEntry(1840, 1980, "system:reaper", "LEASE_EXPIRED", { pgRoleName: "lease_0d4c12" }),
  auditEntry(1839, 2280, "intruder:185.220.101.47", "CANARY_TRIGGERED", { severity: "CRITICAL", keyName: "STRIPE_SECRET_KEY_LEGACY", environment: "staging", attackerIp: "185.220.101.47" }),
  auditEntry(1838, 3600, "clara@kestrel.systems", "LEASE_ISSUED", { scope: "READ_WRITE", environment: "prod", ttlSeconds: 3600, pgRoleName: "lease_b91e04" }),
  auditEntry(1837, 7300, "agent:support-triage", "LEASE_REVOKED", { reason: "mcp_session_ended" }),
  auditEntry(1836, 86400, "amara.osei@kestrel.systems", "ACCESS_REQUEST_APPROVED", { requestedBy: "clara@kestrel.systems", environment: "prod", approvedTtlSeconds: 900 }),
  auditEntry(1835, 86400 * 2, "clara@kestrel.systems", "SECRETS_EXPORTED", { environment: "dev", format: "dotenv", secretCount: 46 }),
  auditEntry(1834, 86400 * 3, "clara@kestrel.systems", "MEMBER_ROLE_CHANGED", { memberEmail: "marcus.lee@kestrel.systems", previousRole: "READER", newRole: "DEVELOPER" }, null),
  auditEntry(1833, 86400 * 4, "amara.osei@kestrel.systems", "WEBHOOK_SECRET_ROTATED", { url: "https://events.pagerduty.com/integration/aegis-7f3a/enqueue" }),
  auditEntry(1832, 86400 * 5, "clara@kestrel.systems", "KEK_ROTATED", { previousKekVersion: 1, newKekVersion: 2 }, null),
  auditEntry(1831, 86400 * 6, "system:retention", "AUDIT_PRUNED", { prunedCount: 412, throughSequence: 1204, retentionDays: 365 }, null),
];
export const LIVE_AUDIT = auditEntry(1843, 5, "clara@kestrel.systems", "SECRET_ROTATED", { key: "OPENAI_API_KEY", environment: "prod", toVersion: 4 });

const member = (userId: string, name: string, email: string, role: string, days: number, extra: Record<string, unknown> = {}) =>
  ({ id: `mem_${userId}`, userId, email, name, emailVerified: true, role, createdAt: at(-86400 * days), ...extra });
const members = [
  member("usr_clara", "Clara Okafor", "clara@kestrel.systems", "OWNER", 220),
  member("usr_amara", "Amara Osei", "amara.osei@kestrel.systems", "ADMIN", 180),
  member("usr_marcus", "Marcus Lee", "marcus.lee@kestrel.systems", "DEVELOPER", 64),
  member("usr_priya", "Priya Raman", "priya@kestrel.systems", "DEVELOPER", 21),
  member("usr_jon", "Jon Bell", "jon.bell@kestrel.systems", "READER", 3, { emailVerified: false }),
];
const invites = [
  { id: "inv_dana", email: "dana@kestrel.systems", role: "DEVELOPER", invitedByUserId: "usr_clara", expiresAt: at(86400 * 5), createdAt: at(-86400 * 2) },
];
const cliTokens = [
  { id: "pat_laptop", name: "work laptop", tokenPrefix: "agl_pat_3f9a", lastUsedAt: at(-420), expiresAt: at(86400 * 61), createdAt: at(-86400 * 29),
    user: { id: "usr_clara", email: "clara@kestrel.systems", name: "Clara Okafor" } },
  { id: "pat_marcus", name: "marcus-mbp", tokenPrefix: "agl_pat_77c1", lastUsedAt: at(-86400 * 2), expiresAt: at(86400 * 4), createdAt: at(-86400 * 86),
    user: { id: "usr_marcus", email: "marcus.lee@kestrel.systems", name: "Marcus Lee" } },
];
const serviceTokens = [
  { id: "st_deploy", name: "github-actions-deploy", environmentName: "prod", tokenPrefix: "agl_st_9be2", allowDynamicDb: false, lastUsedAt: at(-3600),
    expiresAt: at(86400 * 40), revokedAt: null, createdAt: at(-86400 * 50), createdBy: { id: "usr_amara", email: "amara.osei@kestrel.systems", name: "Amara Osei" } },
  { id: "st_tests", name: "integration-tests", environmentName: "staging", tokenPrefix: "agl_st_12ad", allowDynamicDb: true, lastUsedAt: at(-291),
    expiresAt: at(86400 * 70), revokedAt: null, createdAt: at(-86400 * 20), createdBy: { id: "usr_marcus", email: "marcus.lee@kestrel.systems", name: "Marcus Lee" } },
  { id: "st_old", name: "old-runner", environmentName: "dev", tokenPrefix: "agl_st_0e41", allowDynamicDb: false, lastUsedAt: at(-86400 * 40),
    expiresAt: at(86400 * 10), revokedAt: at(-86400 * 30), createdAt: at(-86400 * 80), createdBy: { id: "usr_clara", email: "clara@kestrel.systems", name: "Clara Okafor" } },
];

const UA = {
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
};
const sessions = [
  { id: "ses_here", userAgent: UA.mac, ipAddress: "81.2.69.160", lastUsedAt: at(-30), createdAt: at(-86400 * 3), expiresAt: at(86400 * 27), current: true },
  { id: "ses_phone", userAgent: UA.iphone, ipAddress: "81.2.69.160", lastUsedAt: at(-7200), createdAt: at(-86400 * 9), expiresAt: at(86400 * 21), current: false },
  { id: "ses_win", userAgent: UA.windows, ipAddress: "203.0.113.77", lastUsedAt: at(-86400 * 4), createdAt: at(-86400 * 12), expiresAt: at(86400 * 18), current: false },
];
const RECOVERY = Array.from({ length: 8 }, (_, i) => `aegl_rc_test${String(i).padStart(8, "0")}`);

const PRICING = {
  SPARK: { monthlyUsd: 0, annualMonthlyEquivalentUsd: 0, annualTotalUsd: 0, tagline: "Solo developers and local sandboxes" },
  WARD: { monthlyUsd: 24, annualMonthlyEquivalentUsd: 19, annualTotalUsd: 228, tagline: "Early teams and startups up to 5 engineers" },
  SHIELD: { monthlyUsd: 69, annualMonthlyEquivalentUsd: 59, annualTotalUsd: 708, tagline: "Production engineering, KEK rotation and AI agent fleets" },
  CITADEL: { monthlyUsd: 249, annualMonthlyEquivalentUsd: 199, annualTotalUsd: 2388, tagline: "Enterprise zero-trust, SAML 2.0, SCIM 2.0 and SIEM scale" },
};
const ALL_QUOTAS = {
  SPARK: { maxProjects: 2, maxSecretsPerProject: 25, maxDbTargets: 1, maxLeaseTtlSeconds: 3600, maxSeats: 1, allowScopedProxy: false, allowKekRotation: false, allowEnterpriseSso: false },
  WARD: { maxProjects: 5, maxSecretsPerProject: 150, maxDbTargets: 3, maxLeaseTtlSeconds: 14400, maxSeats: 5, allowScopedProxy: true, allowKekRotation: false, allowEnterpriseSso: false },
  SHIELD: QUOTAS,
  CITADEL: { maxProjects: 10000, maxSecretsPerProject: 100000, maxDbTargets: 1000, maxLeaseTtlSeconds: 604800, maxSeats: 10000, allowScopedProxy: true, allowKekRotation: true, allowEnterpriseSso: true },
};
const billing = (plan: "subscribed" | "free") => ({
  organizationId: "org_kestrel", organizationName: "Kestrel Systems", environment: "test_mode", dodoConfigured: true,
  allQuotas: ALL_QUOTAS, pricing: PRICING,
  ...(plan === "subscribed"
    ? { planTier: "SHIELD", subscriptionStatus: "active", billingInterval: "annual", currentPeriodEnd: "2027-03-14T00:00:00.000Z", hasCustomerPortal: true, quotas: QUOTAS,
      usage: { seatsUsed: 5, projectsUsed: 1, dbTargetsUsed: 4, activeLeases: 8 } }
    : { planTier: "SPARK", subscriptionStatus: "free", billingInterval: null, currentPeriodEnd: null, hasCustomerPortal: false, quotas: ALL_QUOTAS.SPARK,
      usage: { seatsUsed: 1, projectsUsed: 2, dbTargetsUsed: 1, activeLeases: 2 } }),
});

// Path → JSON body. Anything unlisted answers 503, the same as an unreachable
// API, which every view already handles (an empty 200 crashes some of them).
const routes: Array<[string, RegExp, unknown]> = [
  ["GET", /^\/api\/auth\/me$/, profile],
  ["GET", /^\/api\/orgs\/[^/]+\/projects$/, { projects: [project] }],
  ["GET", /^\/api\/projects\/[^/]+\/access-requests$/, { requests: accessRequests }],
  ["GET", /^\/api\/projects\/[^/]+\/canaries$/, { canaries }],
  ["GET", /^\/api\/projects\/[^/]+\/connectors$/, { serverTime: NOW.toISOString(), connectors: [{
    id: "cnr_vpc_east", name: "vpc-east", projectId: project.id, status: "ONLINE", enrolledAt: at(-86400 * 3), lastSeenAt: at(-8),
    version: "0.1.0", keyRotatedAt: at(-86400 * 3), enrollmentExpiresAt: null, createdAt: at(-86400 * 3), revokedAt: null,
    databases: [{ key: "orders", clientUrl: "postgresql://orders-db.internal:5432/orders" }, { key: "ledger", clientUrl: "postgresql://ledger-db.internal:5432/ledger" }],
    targets: [{ id: "tgt_ledger", name: "ledger-prod", connectorDatabase: "ledger" }],
  }] }],
  ["GET", /^\/api\/canaries\/[^/]+\/trips$/, { trips: canaryTrips }],
  ["GET", /^\/api\/orgs\/[^/]+\/audit$/, {
    entries: auditEntries, pagination: { total: 638, offset: 0, limit: 50, hasMore: true },
    retentionDays: 365, prunedThroughSequence: 1204, prunedAt: at(-86400 * 6),
  }],
  ["GET", /^\/api\/orgs\/[^/]+\/audit\/verify$/, {
    valid: true, organizationId: "org_kestrel", totalEntries: 639, headHash: "4f1c9a07e2b85d3c6a1e0f9b7d24c58e13a6f0b2c9d8e7a5b4c3d2e1f0a9b8c7",
    verifiedAt: NOW.toISOString(), prunedThroughSequence: 1204, prunedAt: at(-86400 * 6),
  }],
  ["PATCH", /^\/api\/orgs\/[^/]+\/audit\/retention$/, { id: "org_kestrel", auditRetentionDays: 90 }],
  ["POST", /^\/api\/orgs\/[^/]+\/billing\/portal$/, { portalUrl: "https://billing.example.test/portal" }],
  ["POST", /^\/api\/orgs\/[^/]+\/billing\/checkout$/, { sessionId: "cks_test", checkoutUrl: "https://billing.example.test/checkout", tier: "SHIELD", interval: "annual" }],
  ["GET", /^\/api\/auth\/sessions$/, { sessions }],
  ["DELETE", /^\/api\/auth\/sessions\/[^/]+$/, { revoked: true }],
  ["POST", /^\/api\/auth\/sessions\/revoke-all$/, { revokedCount: 2 }],
  ["POST", /^\/api\/auth\/2fa\/enroll$/, { secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", otpauthUrl: "otpauth://totp/AegisLease%3Aclara%40kestrel.systems?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=AegisLease" }],
  ["POST", /^\/api\/auth\/2fa\/confirm$/, { enabled: true, recoveryCodes: RECOVERY }],
  ["POST", /^\/api\/auth\/2fa\/recovery-codes$/, { recoveryCodes: RECOVERY }],
  ["POST", /^\/api\/auth\/2fa\/disable$/, { enabled: false }],
  ["GET", /^\/api\/orgs\/[^/]+\/saml\/config$/, {
    configured: true, idpEntityId: "https://kestrel.okta.com/exk1a2b3c4", ssoUrl: "https://kestrel.okta.com/app/aegislease/sso/saml",
    certificateFingerprint: "SHA256:9F:1C:7A:22:E0:4B:93:5D", spEntityId: "https://api.aegislease.dev/saml/org_kestrel", acsUrl: "https://api.aegislease.dev/api/auth/saml/org_kestrel/acs",
  }],
  ["DELETE", /^\/api\/orgs\/[^/]+\/saml\/config$/, { deleted: true }],
  ["GET", /^\/api\/orgs\/[^/]+\/scim\/tokens$/, { tokens: [{ id: "scim_okta", tokenPrefix: "agl_scim_7d21c0", lastUsedAt: at(-86400 * 40), createdAt: at(-86400 * 120) }] }],
  ["DELETE", /^\/api\/orgs\/[^/]+\/scim\/tokens\/[^/]+$/, { revoked: true }],
  ["GET", /^\/api\/orgs\/[^/]+$/, { id: "org_kestrel", name: "Kestrel Systems", slug: "kestrel-systems", planTier: "SHIELD", createdAt: at(-86400 * 220), logoVersion: "1765000000000", logoUploadsEnabled: true }],
  ["PATCH", /^\/api\/orgs\/[^/]+$/, { id: "org_kestrel", name: "Kestrel Labs" }],
  ["DELETE", /^\/api\/orgs\/[^/]+\/logo$/, { logoVersion: null }],
  ["DELETE", /^\/api\/auth\/me\/avatar$/, { avatarVersion: null }],
  ["GET", /^\/api\/orgs\/[^/]+\/members$/, { members, pagination: { total: members.length } }],
  ["GET", /^\/api\/orgs\/[^/]+\/invites$/, { invites, pagination: { total: invites.length } }],
  ["GET", /^\/api\/orgs\/[^/]+\/tokens$/, { tokens: cliTokens }],
  ["GET", /^\/api\/projects\/[^/]+\/service-tokens$/, { serviceTokens, pagination: { total: serviceTokens.length } }],
  ["POST", /^\/api\/orgs\/[^/]+\/invites$/, { id: "inv_new", email: "lena@kestrel.systems", role: "READER", expiresAt: at(86400 * 7), inviteUrl: "https://app.aegislease.dev/register?invite=agl_inv_test0000only" }],
  ["POST", /^\/api\/orgs\/[^/]+\/invites\/[^/]+\/resend$/, { id: "inv_dana", email: "dana@kestrel.systems", role: "DEVELOPER", expiresAt: at(86400 * 7) }],
  ["DELETE", /^\/api\/orgs\/[^/]+\/invites\/[^/]+$/, { revoked: true }],
  ["POST", /^\/api\/orgs\/invites\/accept$/, { organization: { id: "org_other", name: "Other" }, role: "DEVELOPER" }],
  ["PATCH", /^\/api\/orgs\/[^/]+\/members\/[^/]+$/, { id: "mem_usr_marcus", role: "ADMIN" }],
  ["DELETE", /^\/api\/orgs\/[^/]+\/members\/[^/]+$/, { removed: true }],
  ["POST", /^\/api\/orgs\/[^/]+\/tokens$/, { id: "pat_new", name: "ci laptop", tokenPrefix: "agl_pat_new0", rawToken: "agl_pat_test0000only", expiresAt: at(86400 * 30) }],
  ["DELETE", /^\/api\/orgs\/[^/]+\/tokens\/[^/]+$/, { revoked: true }],
  ["POST", /^\/api\/projects\/[^/]+\/service-tokens$/, { id: "st_new", name: "nightly-backup", environment: "staging", rawToken: "agl_st_test0000only", expiresAt: at(86400 * 90) }],
  ["DELETE", /^\/api\/projects\/[^/]+\/service-tokens\/[^/]+$/, { revoked: true }],
  ["GET", /^\/api\/projects\/[^/]+\/webhooks$/, { webhooks }],
  ["GET", /^\/api\/projects\/[^/]+\/webhooks\/[^/]+\/deliveries$/, { deliveries: siemDeliveries }],
  ["POST", /^\/api\/projects\/[^/]+\/webhooks$/, { ...webhooks[0], id: "whk_new", url: "https://ops.kestrel.systems/hooks/aegis", signingSecret: "whsec_test_only_0000" }],
  ["POST", /^\/api\/projects\/[^/]+\/webhooks\/[^/]+\/test$/, delivery("dlv_test", "WEBHOOK_TEST", 0, { maxAttempts: 1, statusCode: 202 })],
  ["POST", /^\/api\/projects\/[^/]+\/webhooks\/[^/]+\/rotate-secret$/, { id: "whk_pager", signingSecret: "whsec_rotated_test_only" }],
  ["POST", /^\/api\/projects\/[^/]+\/webhooks\/[^/]+\/deliveries\/[^/]+\/retry$/, delivery("dlv_3", "CANARY_TRIGGERED", 0, { attempt: 6, maxAttempts: 6 })],
  ["PATCH", /^\/api\/projects\/[^/]+\/webhooks\/[^/]+$/, { ...webhooks[0] }],
  ["DELETE", /^\/api\/projects\/[^/]+\/webhooks\/[^/]+$/, { deleted: true }],
  ["POST", /^\/api\/canaries\/[^/]+\/acknowledge$/, { ...canaries[0], acknowledgedAt: NOW.toISOString(), acknowledgedBy: "clara@kestrel.systems" }],
  ["DELETE", /^\/api\/canaries\/[^/]+$/, { id: "can_billing", removed: true, decoyDeleted: true }],
  ["POST", /^\/api\/canaries$/, {
    id: "can_new", keyName: "AWS_INTERNAL_METADATA_URL", environment: "prod", autoKillSwitch: true,
    canaryUrl: "https://api.aegislease.dev/api/canary/cny_0000test0000only", createdAt: NOW.toISOString(),
  }],
  ["GET", /^\/api\/projects\/[^/]+\/agents$/, { agents }],
  ["GET", /^\/api\/projects\/[^/]+\/agent-usage$/, agentUsage],
  ["DELETE", /^\/api\/projects\/[^/]+\/agents\/[^/]+$/, { revoked: true, revokedLeases: 1 }],
  ["GET", /^\/api\/projects\/[^/]+\/environments\/[^/]+\/secrets$/, { secrets, pagination: { total: secrets.length, offset: 0, limit: 200, hasMore: false } }],
  ["GET", /^\/api\/projects\/[^/]+\/environments\/[^/]+\/personal-overrides$/, { overrides }],
  ["GET", /^\/api\/projects\/[^/]+\/secrets\/compare$/, drift],
  ["GET", /^\/api\/projects\/[^/]+\/environments\/[^/]+\/export$/, {
    environment: "prod", format: "dotenv", secretCount: 2, secrets: { API_HOST: "api.kestrel.internal", API_URL: "https://api.kestrel.internal/v1" },
    dotenv: "API_HOST=api.kestrel.internal\nAPI_URL=https://api.kestrel.internal/v1\n",
  }],
  ["POST", /^\/api\/secrets$/, { id: "sec_new", currentVersion: 1 }],
  ["POST", /^\/api\/secrets\/bulk-import$/, { environment: "dev", totalParsed: 2, createdCount: 1, updatedCount: 1, skippedCount: 0 }],
  ["POST", /^\/api\/secrets\/[^/]+\/rollback$/, { id: "sec_openai", currentVersion: 3 }],
  ["DELETE", /^\/api\/secrets\/[^/]+$/, { deleted: true }],
  ["POST", /^\/api\/secrets\/personal-overrides$/, { id: "ovr_new" }],
  ["PATCH", /^\/api\/projects\/[^/]+\/environments\/[^/]+$/, { maxLeaseTtlSeconds: 3600 }],
  ["POST", /^\/api\/orgs\/[^/]+\/rotate-kek$/, { newKekVersion: 3, rotatedSecretVersions: 21 }],
  ["POST", /^\/api\/access-requests\/[^/]+\/review$/, { ok: true }],
  ["POST", /^\/api\/leases$/, {
    lease: { id: "lse_new001" },
    credentials: { connectionUrl: "postgresql://lease_new001:Zx9-test-only@db.kestrel.internal:5432/payments", username: "lease_new001", ttlSeconds: 1800, cappedByPolicy: false },
  }],
  ["POST", /^\/api\/leases\/[^/]+\/revoke$/, { verification: { state: "CONFIRMED" } }],
  ["GET", /^\/api\/leases\/lse_a1c9e5\/revocation-receipt$/, RECEIPT],
  ["GET", /^\/api\/projects\/[^/]+\/db-targets\/[^/]+\/drills$/, { settings: DRILL_SETTINGS, drills: DRILLS }],
  ["POST", /^\/api\/projects\/[^/]+\/db-targets\/[^/]+\/drills$/, drill("drl_new", true, 0, { trigger: "manual", requestedBy: "clara@kestrel.systems" })],
  ["PUT", /^\/api\/projects\/[^/]+\/db-targets\/[^/]+\/drill-settings$/, { ...DRILL_SETTINGS, blocksLeases: true }],
  ["POST", /^\/api\/revocation-receipts\/verify$/, { valid: true, keyId: "9f3c2a71d4e8b605", receiptId: "rcpt_mcp_session_ended", onRecord: true }],
  ["POST", /^\/api\/leases\/[^/]+\/renew$/, { remainingSeconds: 1800 }],
  ["PUT", /^\/api\/projects\/[^/]+\/db-targets\/[^/]+\/roles$/, { roles: [] }],
  ["POST", /^\/api\/projects\/[^/]+\/kill-switch$/, { revokedCount: 5 }],
  ["GET", /^\/api\/projects\/[^/]+\/kill-switch\/preview$/, killPreview],
  ["POST", /^\/api\/access-requests$/, { id: "req_new001", status: "PENDING" }],
  ["POST", /^\/api\/access-requests\/[^/]+\/claim$/, {
    leaseType: "POSTGRES_DYNAMIC", leaseId: "lse_jit001",
    credentials: { connectionUrl: "postgresql://lease_jit00001:Jt7-test-only@db.kestrel.internal:5432/payments", username: "lease_jit00001", ttlSeconds: 900 },
  }],
];

export interface ApiCall { method: string; path: string; body: unknown }

/** Mocks the API. Returns the list of non-GET calls so tests can assert on them. */
export async function mockApi(page: Page, { signedIn, probing = false, readyToClaim = false, twoFactor = true, plan = "subscribed", emergencyApprovers = false, productionReview, reviewLink, expiring = false, history = false, forecast = false, retryKillPreview = false, connectorOffline }: {
  signedIn: boolean; probing?: boolean; readyToClaim?: boolean; twoFactor?: boolean; plan?: "subscribed" | "free";
  emergencyApprovers?: boolean; productionReview?: "waiting" | "partial"; reviewLink?: "pending" | "approved"; expiring?: boolean; history?: boolean;
  forecast?: boolean; retryKillPreview?: boolean; connectorOffline?: () => boolean;
}) {
  // Checkout and the billing portal live on the payment provider; answer them here so tests stay offline.
  await page.route("https://billing.example.test/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>Payment provider</title>" }));
  const inbox: { projectId: string; canReview: boolean; serverTime: string; items: Array<{ id: string; kind: string } & Record<string, unknown>> } = { projectId: project.id, canReview: true, serverTime: NOW.toISOString(), items: readyToClaim ? [...inboxItems.slice(0, 2), READY_TO_CLAIM, ...inboxItems.slice(2)] : inboxItems };
  if (probing) inbox.items = [...inbox.items, { id: "probing:lse_pxy771", kind: "proxy_probing", severity: "warning", at: null,
    lease: { id: "lse_pxy771", issuedTo: "agent:support-triage" } }];
  const calls: ApiCall[] = [];
  let usageReads = 0;
  let killPreviewReads = 0;
  let authenticated = signedIn;
  let linkedStatus = reviewLink === "approved" ? "APPROVED" : "PENDING";
  let approverIds = emergencyApprovers ? [amara.id] : [];
  let prodRequiresTwoApprovals = productionReview === "partial";
  let firstApprovedBy = productionReview === "partial" ? { id: amara.id, name: amara.name } : null;
  const candidates = [
    { role: "ADMIN", user: amara },
    { role: "OWNER", user: { id: profile.id, email: profile.email, name: profile.name } },
    { role: "ADMIN", user: { id: "usr_jo", email: "jo@kestrel.systems", name: "Jo Rivera" } },
  ];
  const canApprove = () => (approverIds.length === 0 || approverIds.includes(profile.id)) && firstApprovedBy?.id !== profile.id;
  const approvalProgress = () => ({
    approvalsRequired: prodRequiresTwoApprovals || firstApprovedBy ? 2 : 1,
    approvalsReceived: firstApprovedBy ? 1 : 0,
    firstApprovedBy,
  });
  const projectLeases = (readyToClaim ? [...leases, JIT_LEASE] : [...leases]).map((entry) =>
    expiring && (entry.id === "lse_b91e04" || entry.id === "lse_pxy771")
      ? { ...entry, createdByUserId: profile.id, expiresAt: at(entry.id === "lse_pxy771" ? 250 : 200) } : entry);
  if (history) projectLeases.push(lease("lse_hist21", "tgt_prod_primary", "READ_ONLY", "cory@kestrel.systems", 9 * 3600, -4 * 3600,
    ended("CONFIRMED", 4 * 3600, "ttl_expired")));
  await page.clock.setFixedTime(NOW);
  if (signedIn) {
    await page.addInitScript(() => {
      localStorage.setItem("aegis_access_token", "test-access-token");
      localStorage.setItem("aegis_refresh_token", "test-refresh-token");
    });
  }
  await page.route("http://127.0.0.1:4999/**", async (route: Route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    const method = req.method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (reviewLink && method === "POST" && pathname === "/api/auth/login") {
      authenticated = true;
      return route.fulfill({ status: 200, headers: cors, json: { accessToken: "test-access-token", refreshToken: "test-refresh-token" } });
    }
    if (!authenticated && pathname === "/api/auth/me") return route.fulfill({ status: 401, headers: cors, json: { message: "Unauthorized" } });
    if (method === "GET" && /^\/api\/orgs\/[^/]+\/billing$/.test(pathname)) return route.fulfill({ status: 200, headers: cors, json: billing(plan) });
    if (method === "GET" && /^\/api\/orgs\/[^/]+\/logo$/.test(pathname)) return route.fulfill({ status: 200, headers: { ...cors, "content-type": "image/svg+xml" }, body: KESTREL_LOGO });
    if (method === "GET" && /^\/api\/users\/[^/]+\/avatar$/.test(pathname)) return route.fulfill({ status: 404, headers: cors, json: { message: "No profile picture." } });
    if (method === "PUT" && /^\/api\/(orgs\/[^/]+\/logo|auth\/me\/avatar)$/.test(pathname)) {
      calls.push({ method, path: pathname, body: { contentType: req.headers()["content-type"], bytes: req.postDataBuffer()?.length ?? 0 } });
      return route.fulfill({ status: 200, headers: cors, json: pathname.endsWith("/logo") ? { logoVersion: "1765000000001" } : { avatarVersion: "1765000000001" } });
    }
    if (!twoFactor && method === "GET" && pathname === "/api/auth/me") {
      return route.fulfill({ status: 200, headers: cors, json: { ...profile, twoFactorEnabled: false, recoveryCodesLeft: null } });
    }
    if (method !== "GET") calls.push({ method, path: pathname, body: req.postDataJSON() });
    if (retryKillPreview && method === "GET" && pathname.endsWith("/kill-switch/preview") && killPreviewReads++ === 0) {
      return route.fulfill({ status: 503, headers: cors, json: { message: "Preview temporarily unavailable" } });
    }
    if (forecast && method === "GET" && /^\/api\/projects\/[^/]+\/agent-usage$/.test(pathname)) {
      const first = usageReads++ === 0;
      const agents = agentUsage.agents.map((agent) => ({
        ...agent, leases: agent.leases.map((entry) => ({ ...entry, spentUsd: first ? 2.92 : entry.spentUsd })),
      }));
      return route.fulfill({ status: 200, headers: cors, json: { generatedAt: first ? at(-60) : at(0), agents } });
    }
    if (expiring && method === "POST" && pathname === "/api/leases/lse_b91e04/renew") {
      const extended = projectLeases.find((entry) => entry.id === "lse_b91e04");
      if (extended) extended.expiresAt = at(2000);
      return route.fulfill({ status: 200, headers: cors, json: { remainingSeconds: 2000 } });
    }
    if (reviewLink && pathname === "/api/access-requests/req_inc2304") {
      if (!authenticated) return route.fulfill({ status: 401, headers: cors, json: { message: "Unauthorized" } });
      return route.fulfill({ status: 200, headers: cors, json: { ...accessRequests[0], status: linkedStatus,
        projectName: "Reporting services", canApprove: true, canDeny: true } });
    }
    if (reviewLink && method === "POST" && pathname === "/api/access-requests/req_inc2304/review") {
      linkedStatus = req.postDataJSON().decision;
      return route.fulfill({ status: 200, headers: cors, json: { status: linkedStatus } });
    }
    if (method === "POST" && pathname === "/api/leases/scoped-proxy") {
      const input = req.postDataJSON() as { environment: string; ttlSeconds: number; labels?: string[] };
      const lease = {
        ...proxyLease, id: "lse_pxy900", agentIdentityId: null, heartbeatIntervalSeconds: null, lastHeartbeatAt: null,
        issuedTo: "clara@kestrel.systems", labels: input.labels ?? [], ttlSeconds: input.ttlSeconds,
        expiresAt: at(input.ttlSeconds), createdAt: at(0), environment: { name: input.environment },
      };
      projectLeases.unshift(lease);
      return route.fulfill({ status: 201, headers: cors, json: {
        lease, proxy: { proxyToken: "lse_pxy_test0000only", proxyUrlPath: "/api/proxy", tokenHeader: "X-Aegis-Proxy-Token" },
      } });
    }
    if (/^\/api\/projects\/[^/]+\/emergency-approvers$/.test(pathname)) {
      if (method === "PUT") {
        const input = req.postDataJSON();
        approverIds = input.approverIds ?? approverIds;
        prodRequiresTwoApprovals = input.prodRequiresTwoApprovals ?? prodRequiresTwoApprovals;
        return route.fulfill({ status: 200, headers: cors, json: { approverIds, prodRequiresTwoApprovals } });
      }
      if (method === "GET") return route.fulfill({ status: 200, headers: cors, json: { approverIds, prodRequiresTwoApprovals, candidates } });
    }
    if (productionReview && method === "POST" && pathname === "/api/access-requests/req_inc2304/review"
      && prodRequiresTwoApprovals && !firstApprovedBy && req.postDataJSON().decision === "APPROVED") {
      firstApprovedBy = { id: profile.id, name: profile.name };
      return route.fulfill({ status: 200, headers: cors, json: { status: "PENDING", ...approvalProgress() } });
    }
    if (method === "GET" && /^\/api\/projects\/[^/]+\/inbox$/.test(pathname)) {
      const items = emergencyApprovers || productionReview ? inbox.items.map((item) => item.kind === "access_request"
        ? { ...item, reviewable: canApprove(), canApprove: canApprove(), canDeny: true,
          request: { ...(item.request as object), ...approvalProgress() } } : item) : inbox.items;
      const warning = { id: "connector:cnr_vpc_east", kind: "connector_offline", severity: "warning", at: at(-330),
        connector: { id: "cnr_vpc_east", name: "vpc-east", targets: [{ id: "tgt_ledger", name: "ledger-prod" }, { id: "tgt_orders", name: "orders-staging" }] } };
      return route.fulfill({ status: 200, headers: cors, json: { ...inbox, items: connectorOffline?.() ? [warning, ...items] : items } });
    }
    if (method === "GET" && /^\/api\/orgs\/[^/]+\/audit$/.test(pathname) && new URL(req.url()).searchParams.has("beforeSequence")) {
      const before = Number(new URL(req.url()).searchParams.get("beforeSequence"));
      const older = [auditEntry(before - 1, 86400 * 7, "clara@kestrel.systems", "PROJECT_CREATED", { name: PROJECT_NAME })];
      return route.fulfill({ status: 200, headers: cors, json: { entries: older, pagination: { total: 638, offset: 0, limit: 50, hasMore: false }, retentionDays: 365, prunedThroughSequence: 1204, prunedAt: at(-86400 * 6) } });
    }
    // One connected event and one new entry, then the stream ends.
    if (method === "GET" && /^\/api\/orgs\/[^/]+\/audit\/stream$/.test(pathname)) {
      const authorized = req.headers().authorization === "Bearer test-access-token";
      if (!authorized || new URL(req.url()).searchParams.has("token")) return route.fulfill({ status: 401, headers: cors, json: { message: "Unauthorized" } });
      return route.fulfill({ status: 200, headers: { ...cors, "content-type": "text/event-stream" },
        body: `event: connected\ndata: {"organizationId":"org_kestrel"}\n\nevent: audit\ndata: ${JSON.stringify(LIVE_AUDIT)}\n\n` });
    }
    if (method === "GET" && /^\/api\/orgs\/[^/]+\/audit\/export$/.test(pathname)) {
      const format = new URL(req.url()).searchParams.get("format");
      return route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/x-ndjson" },
        body: format === "cef" ? "CEF:0|AegisLease|AuditLedger|1.0|SECRET_REVEALED|SECRET_REVEALED|3|rt=0\n" : auditEntries.map((e) => JSON.stringify(e)).join("\n") + "\n" });
    }
    const reveal = /^\/api\/secrets\/([^/]+)\/reveal$/.exec(pathname);
    if (method === "GET" && reveal) {
      const s = secrets.find((x) => x.id === reveal[1])!;
      const version = Number(new URL(req.url()).searchParams.get("version")) || s.currentVersion;
      return route.fulfill({ status: 200, headers: cors, json: { id: s.id, key: s.key, version, value: SECRET_VALUES[`${s.id}@${version}`] ?? `${s.key.toLowerCase()}-v${version}-test-only` } });
    }
    // With readyToClaim, Clara also has an approved request whose lease is still running.
    if ((emergencyApprovers || productionReview) && method === "GET" && /^\/api\/projects\/[^/]+\/access-requests$/.test(pathname)) {
      const requests = accessRequests.map((entry) => ({ ...entry, canApprove: canApprove(), canDeny: true,
        ...(entry.id === "req_inc2304" && approvalProgress()), approvedByNamedApprover: emergencyApprovers && entry.id === "req_old0091" }));
      return route.fulfill({ status: 200, headers: cors, json: { requests, namedApproversRequired: approverIds.length > 0 } });
    }
    if (readyToClaim && method === "GET" && /^\/api\/projects\/[^/]+\/access-requests$/.test(pathname)) {
      return route.fulfill({ status: 200, headers: cors, json: { requests: [CLAIMABLE_REQUEST, ...accessRequests] } });
    }
    if (method === "GET" && /^\/api\/projects\/[^/]+\/leases$/.test(pathname)) {
      return route.fulfill({ status: 200, headers: cors, json: { leases: projectLeases, serverTime: NOW.toISOString() } });
    }
    const hit = routes.find(([m, re]) => m === method && re.test(pathname));
    if (!hit) return route.fulfill({ status: 503, headers: cors, json: { message: "Service unavailable in visual tests" } });
    return route.fulfill({ status: 200, headers: cors, json: hit[2] });
  });
  return calls;
}

/** A stand-in workspace logo, served the way the API serves stored images. */
const KESTREL_LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f5b04c"/><stop offset="1" stop-color="#e2603a"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="#16120d"/><path d="M14 40c8-2 14-8 18-18 3 6 8 10 18 11-9 2-15 7-20 17-2-6-7-9-16-10z" fill="url(#g)"/></svg>`;

const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
