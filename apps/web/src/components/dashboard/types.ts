import type {
  BillingInterval,
  EnvironmentName,
  LeaseScope,
  OrgRole,
  PlanQuota,
  PlanPricing,
  PlanTier,
  ProxyDenialCode,
} from "@aegislease/shared";

export type ConsoleSection =
  | "overview"
  | "vault"
  | "drift"
  | "leases"
  | "proxy"
  | "jit"
  | "canaries"
  | "webhooks"
  | "audit"
  | "team"
  | "security"
  | "billing"
  | "account"
  | "project"
  | "workspace";

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  planTier: PlanTier;
  role: OrgRole;
  quotas: PlanQuota;
  /** Changes whenever the logo is replaced; null when the workspace has none. */
  logoVersion?: string | null;
}

/** GET /api/orgs/:orgId */
export interface WorkspaceDetails {
  id: string;
  name: string;
  slug: string;
  planTier: PlanTier;
  createdAt: string;
  logoVersion: string | null;
  logoUploadsEnabled: boolean;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  authType: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  /** Unused recovery codes, when two-factor is on. */
  recoveryCodesLeft?: number | null;
  /** Changes whenever the profile picture is replaced; null when there is none. */
  avatarVersion?: string | null;
  /** The server has image storage, so logos and profile pictures can be uploaded. */
  imageUploadsEnabled?: boolean;
  organizations: OrgSummary[];
}

export interface DatabaseTargetSummary {
  id: string;
  name: string;
  environmentName: EnvironmentName | null;
  disconnectRequestedAt: string | null;
  defaultSchema: string;
  maxLeaseTtlSeconds: number;
  isSandbox: boolean;
  createdAt: string;
  updatedAt: string;
  /** Existing database roles an admin approved for leases. */
  roles?: DatabaseTargetRoleRecord[];
  drillEnabled?: boolean;
  drillIntervalHours?: number;
  drillBlocksLeases?: boolean;
  drillLastRunAt?: string | null;
  drillLastOk?: boolean | null;
  /** Set when a connector in the customer's network manages this database. */
  connectorId?: string | null;
  connectorDatabase?: string | null;
}

/** A connector running in the customer's network. */
export interface DatabaseConnectorRecord {
  id: string;
  name: string;
  status: "AWAITING_ENROLLMENT" | "ONLINE" | "OFFLINE" | "REVOKED";
  enrolledAt: string | null;
  lastSeenAt: string | null;
  version: string | null;
  enrollmentExpiresAt: string | null;
  databases: Array<{ key: string; clientUrl: string }>;
  targets?: Array<{ id: string; name: string; connectorDatabase: string | null }>;
}

/** One run of a database's revocation drill. */
export interface RevocationDrillRecord {
  id: string;
  trigger: "schedule" | "manual";
  requestedBy: string;
  startedAt: string;
  finishedAt: string | null;
  ok: boolean | null;
  failedStep: "issue" | "connect" | "revoke" | "session_survived" | "login_survived" | null;
  error: string | null;
  leaseId: string | null;
  receiptId: string | null;
  sessionsEnded: number | null;
  durationMs: number | null;
}

export interface DrillSettings {
  enabled: boolean;
  intervalHours: number;
  blocksLeases: boolean;
  lastRunAt: string | null;
  lastOk: boolean | null;
  running: boolean;
  nextRunAt: string | null;
}

export interface DatabaseTargetRoleRecord {
  roleName: string;
  access: LeaseScope;
  description: string | null;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string | null;
  environments: Array<{
    id: string;
    name: EnvironmentName;
    maxLeaseTtlSeconds: number;
    _count?: { secrets: number; leases: number };
  }>;
  databaseTargets?: DatabaseTargetSummary[];
  _count?: { databaseTargets: number; leases: number };
}

export interface SecretMetadata {
  id: string;
  key: string;
  folder: string | null;
  tags: string[];
  currentVersion: number;
  updatedAt: string;
  versions: Array<{
    id: string;
    version: number;
    kekVersion: number;
    keyType?: string | null;
    createdBy: string;
    createdAt: string;
  }>;
}

export interface PersonalOverrideRecord {
  id: string;
  key: string;
  kekVersion: number;
  updatedAt: string;
}

/** One key in one environment. Version numbers count each environment's own changes, so they don't compare across environments. */
export interface DriftCell { exists: boolean; version?: number; updatedAt?: string }

export interface DriftComparisonReport {
  projectId: string;
  totalUniqueKeys: number;
  inSyncCount: number;
  driftCount: number;
  missingByEnvironment: Record<EnvironmentName, string[]>;
  matrix: Array<{
    key: string;
    presentInAll: boolean;
    dev: DriftCell;
    staging: DriftCell;
    prod: DriftCell;
  }>;
}

export interface LeaseRecord {
  id: string;
  type: "POSTGRES_DYNAMIC" | "STATIC_ENV_BUNDLE" | "SCOPED_PROXY";
  scope: LeaseScope;
  status: "PROVISIONING" | "ACTIVE" | "EXPIRING" | "REVOKING" | "EXPIRED" | "REVOKED";
  verification?: {
    state: "NOT_REQUESTED" | "PENDING" | "CONFIRMED" | "UNKNOWN";
    requestedAt: string | null;
    lastAttemptAt: string | null;
    verifiedAt: string | null;
    /** Admins were alerted that the database hasn't confirmed this revocation. */
    alertedAt?: string | null;
  } | null;
  /** The signed revocation receipt, once the database confirmed the lease is gone. */
  receipt?: { id: string; createdAt: string } | null;
  pgRoleName: string | null;
  /** Existing role the lease was granted instead of a built-in scope. */
  grantedRole?: string | null;
  databaseTargetId?: string | null;
  databaseTarget?: { id: string; name: string } | null;
  /** User who issued the lease, when the API can attribute it. */
  createdByUserId?: string | null;
  issuedTo: string;
  /** Operational labels stored for a scoped proxy token. */
  labels?: string[];
  agentIdentityId: string | null;
  ttlSeconds: number;
  heartbeatIntervalSeconds: number | null;
  lastHeartbeatAt: string | null;
  expiresAt: string;
  revokedAt: string | null;
  revocationReason: string | null;
  createdAt: string;
  environment: { name: EnvironmentName };
}

export interface AgentIdentityRecord {
  id: string;
  name: string;
  description: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface AgentUsageReport {
  agents: Array<{
    agentId: string | null;
    name: string;
    totalUsed: number;
    totalRemaining: number;
    totalSpentUsd?: number;
    activeLeases: number;
    leases?: Array<{
      leaseId: string;
      /** Token labels stay available when the live usage counters expire. */
      labels?: string[];
      usedRequests: number | null;
      remainingRequests: number | null;
      maxRequests: number | null;
      /** Settled cost: the provider's token usage, or the fixed price per request. */
      spentUsd?: number | null;
      /** Requests the proxy refused, by reason, while Redis keeps the token's counters. */
      denials?: { total: number; byCode: Partial<Record<ProxyDenialCode, number>>; lastCode: ProxyDenialCode | null } | null;
      /** The proxy removed the injected key from an upstream response. */
      secretEcho?: boolean;
      /** Held for calls still in flight. */
      reservedUsd?: number | null;
      spendCapUsd?: number | null;
      meter?: "tokens" | "requests" | null;
      inputTokens?: number | null;
      outputTokens?: number | null;
      expiresAt: string;
    }>;
  }>;
  generatedAt: string;
}

export interface AccessApprovalProgress {
  /** Reviewers required and approvals recorded for this request. */
  approvalsRequired?: number;
  approvalsReceived?: number;
  /** The reviewer and duration recorded for a first approval. */
  firstApprovedBy?: { id: string; name: string } | null;
  firstApprovedTtlSeconds?: number | null;
}

export interface AccessRequestRecord extends AccessApprovalProgress {
  id: string;
  projectId: string;
  environmentName: EnvironmentName;
  leaseType: "POSTGRES_DYNAMIC" | "STATIC_ENV_BUNDLE";
  scope: LeaseScope;
  requestedTtlSeconds: number;
  databaseTargetId: string | null;
  reason: string;
  status: "PENDING" | "APPROVED" | "DENIED" | "EXPIRED";
  reviewNote: string | null;
  reviewedAt: string | null;
  /** Set when the reviewer approved for less time than requested. */
  approvedTtlSeconds?: number | null;
  /** The approval was made by someone named in the project's policy. */
  approvedByNamedApprover?: boolean;
  /** Approval and denial eligibility for the current viewer. */
  canApprove?: boolean;
  canDeny?: boolean;
  issuedLeaseId: string | null;
  /** When the requester collected the one-time credential. */
  claimedAt?: string | null;
  createdAt: string;
  requestedBy: { id: string; email: string; name: string };
  reviewedBy?: { id: string; email: string; name: string } | null;
}

export interface CanaryRecord {
  id: string;
  keyName: string;
  tokenPrefix: string;
  autoKillSwitch: boolean;
  triggeredCount: number;
  lastTriggeredAt: string | null;
  lastAttackerIp: string | null;
  lastUserAgent: string | null;
  /** When an admin marked the latest trip handled. A later trip opens it again. */
  acknowledgedAt?: string | null;
  acknowledgedBy?: string | null;
  createdAt: string;
  environment: { name: EnvironmentName };
}

export interface CanaryTrip {
  id: string;
  at: string;
  attackerIp: string | null;
  userAgent: string | null;
  method: string | null;
  killSwitch: boolean;
}

export interface WebhookRecord {
  id: string;
  /** For members below admin, only the origin; `urlPathHidden` is then true. */
  url: string;
  urlPathHidden?: boolean;
  description: string | null;
  events: string[];
  isActive: boolean;
  lastTriggeredAt: string | null;
  lastStatusCode: number | null;
  createdAt: string;
}

export interface WebhookDeliveryRecord {
  id: string;
  event: string;
  attempt: number;
  maxAttempts: number;
  statusCode: number | null;
  ok: boolean;
  error: string | null;
  /** The exact JSON body that was signed and sent. */
  payload?: string;
  lastAttemptAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface OrgMemberRecord {
  id: string;
  userId: string;
  email: string;
  name: string;
  emailVerified: boolean;
  avatarVersion?: string | null;
  role: OrgRole;
  createdAt: string;
}

export interface OrgInviteRecord {
  id: string;
  email: string;
  role: OrgRole;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CliApiTokenRecord {
  id: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  expiresAt: string;
  createdAt: string;
  user?: { id: string; email: string; name: string };
}

export interface ServiceTokenRecord {
  id: string;
  name: string;
  environmentName: EnvironmentName;
  tokenPrefix: string;
  allowDynamicDb: boolean;
  lastUsedAt: string | null;
  expiresAt: string;
  revokedAt?: string | null;
  createdAt: string;
  createdBy?: { id: string; email: string; name: string };
}

export interface DeviceSessionRecord {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  expiresAt: string;
  /** The session this browser is using. */
  current?: boolean;
}

export interface SamlConfigStatus {
  configured: boolean;
  idpEntityId: string | null;
  ssoUrl: string | null;
  certificateFingerprint: string | null;
  spEntityId: string;
  acsUrl: string;
}

export interface ScimTokenRecord {
  id: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  sequence: number;
  organizationId?: string | null;
  projectId?: string | null;
  actor: string;
  action: string;
  targetId: string | null;
  prevHash: string;
  entryHash: string;
  metadata: Record<string, unknown>;
  createdAt: string;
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
  reason?: "PREV_HASH_MISMATCH" | "ENTRY_HASH_TAMPERED" | string;
}

export interface BillingSummary {
  organizationId: string;
  organizationName: string;
  planTier: PlanTier;
  subscriptionStatus: string;
  billingInterval: BillingInterval | null;
  currentPeriodEnd: string | null;
  hasCustomerPortal: boolean;
  dodoConfigured: boolean;
  environment: "test_mode" | "live_mode";
  quotas: PlanQuota;
  allQuotas: Record<PlanTier, PlanQuota>;
  pricing: Record<PlanTier, PlanPricing>;
  usage: {
    seatsUsed: number;
    projectsUsed: number;
    dbTargetsUsed: number;
    canariesUsed: number;
    activeLeases: number;
  };
}

export type NotifyFn = (kind: "ok" | "err", text: string) => void;
export type CopyFn = (text: string, label?: string) => void;
