import { z } from "zod";

/**
 * Two-layer AES-256-GCM envelope encryption payload.
 */
export const SecretEnvelopeSchema = z.object({
  ciphertext: z.string().min(1),
  iv: z.string().min(1),
  authTag: z.string().min(1),
  encryptedDek: z.string().min(1),
  dekIv: z.string().min(1),
  dekAuthTag: z.string().min(1),
  kekVersion: z.number().int().positive(),
  // "org" = wrapped by this organization's own tenant KEK (per-tenant
  // isolation); "deployment" (or absent, legacy) = wrapped by the
  // deployment-level Master KEK.
  keyType: z.enum(["org", "deployment"]).optional(),
});

export type SecretEnvelope = z.infer<typeof SecretEnvelopeSchema>;

/**
 * SaaS Pricing Tiers (Spark -> Ward -> Shield -> Citadel)
 */
export const PlanTierSchema = z.enum(["SPARK", "WARD", "SHIELD", "CITADEL"]);
export type PlanTier = z.infer<typeof PlanTierSchema>;

export interface PlanQuota {
  maxProjects: number;
  maxSecretsPerProject: number;
  maxDbTargets: number;
  maxLeaseTtlSeconds: number;
  maxSeats: number;
  /** Canary keys across the workspace, not counting removed ones. */
  maxCanaries: number;
  /** The longest audit retention an admin can choose. */
  maxAuditRetentionDays: number;
  allowScopedProxy: boolean;
  /** Signed webhooks, including the Slack and Teams review links. */
  allowWebhooks: boolean;
  /** Revocation drills on a schedule. Drills run on demand on every plan. */
  allowScheduledDrills: boolean;
  /** Named emergency approvers and two approvals for production. */
  allowApprovalPolicies: boolean;
  allowKekRotation: boolean;
  /** Workspace SAML sign-in. */
  allowSaml: boolean;
  /** SCIM directory provisioning. */
  allowScim: boolean;
}

export const PLAN_QUOTAS: Record<PlanTier, PlanQuota> = {
  SPARK: {
    maxProjects: 2,
    maxSecretsPerProject: 25,
    maxDbTargets: 1,
    maxLeaseTtlSeconds: 3600,
    maxSeats: 3,
    maxCanaries: 1,
    maxAuditRetentionDays: 365,
    allowScopedProxy: false,
    allowWebhooks: false,
    allowScheduledDrills: false,
    allowApprovalPolicies: false,
    allowKekRotation: false,
    allowSaml: false,
    allowScim: false,
  },
  WARD: {
    maxProjects: 5,
    maxSecretsPerProject: 150,
    maxDbTargets: 3,
    maxLeaseTtlSeconds: 14400,
    maxSeats: 5,
    maxCanaries: 10,
    maxAuditRetentionDays: 365,
    allowScopedProxy: true,
    allowWebhooks: true,
    allowScheduledDrills: false,
    allowApprovalPolicies: false,
    allowKekRotation: false,
    allowSaml: false,
    allowScim: false,
  },
  SHIELD: {
    maxProjects: 20,
    maxSecretsPerProject: 1000,
    maxDbTargets: 10,
    maxLeaseTtlSeconds: 86400,
    maxSeats: 15,
    maxCanaries: 50,
    maxAuditRetentionDays: 1095,
    allowScopedProxy: true,
    allowWebhooks: true,
    allowScheduledDrills: true,
    allowApprovalPolicies: true,
    allowKekRotation: true,
    allowSaml: true,
    allowScim: false,
  },
  CITADEL: {
    maxProjects: 10000,
    maxSecretsPerProject: 100000,
    maxDbTargets: 1000,
    maxLeaseTtlSeconds: 604800,
    maxSeats: 50,
    maxCanaries: 10000,
    maxAuditRetentionDays: 3650,
    allowScopedProxy: true,
    allowWebhooks: true,
    allowScheduledDrills: true,
    allowApprovalPolicies: true,
    allowKekRotation: true,
    allowSaml: true,
    allowScim: true,
  },
};

/**
 * Limits apply per workspace, and each workspace has its own plan. To stop the
 * free limits multiplying, each person can own this many free workspaces.
 */
export const FREE_WORKSPACES_PER_OWNER = 1;

/** The lowest plan that includes a feature, for upgrade messages and links. */
export function lowestPlanWith(allowed: (quota: PlanQuota) => boolean): PlanTier {
  return PlanTierSchema.options.find((tier) => allowed(PLAN_QUOTAS[tier])) ?? "CITADEL";
}

export const PaidPlanTierSchema = z.enum(["WARD", "SHIELD", "CITADEL"]);
export type PaidPlanTier = z.infer<typeof PaidPlanTierSchema>;

export const BillingIntervalSchema = z.enum(["monthly", "annual"]);
export type BillingInterval = z.infer<typeof BillingIntervalSchema>;

export interface PlanPricing {
  monthlyUsd: number;
  annualMonthlyEquivalentUsd: number;
  annualTotalUsd: number;
  tagline: string;
}

export const PLAN_PRICING: Record<PlanTier, PlanPricing> = {
  SPARK: {
    monthlyUsd: 0,
    annualMonthlyEquivalentUsd: 0,
    annualTotalUsd: 0,
    tagline: "Small teams and side projects up to 3 people",
  },
  WARD: {
    monthlyUsd: 29,
    annualMonthlyEquivalentUsd: 24,
    annualTotalUsd: 288,
    tagline: "Early teams and startups up to 5 engineers",
  },
  SHIELD: {
    monthlyUsd: 99,
    annualMonthlyEquivalentUsd: 79,
    annualTotalUsd: 948,
    tagline: "Production teams: approval policies, scheduled drills, key rotation and SAML",
  },
  CITADEL: {
    monthlyUsd: 249,
    annualMonthlyEquivalentUsd: 199,
    annualTotalUsd: 2388,
    tagline: "Larger teams: SCIM provisioning, 50 seats and 10-year audit history",
  },
};

/** Money back on a customer's first payment within this many days, once per customer. */
export const REFUND_GUARANTEE_DAYS = 7;

export const CreateBillingCheckoutSchema = z.object({
  tier: PaidPlanTierSchema,
  interval: BillingIntervalSchema.default("monthly"),
});
export type CreateBillingCheckoutInput = z.infer<typeof CreateBillingCheckoutSchema>;

export const OrgRoleSchema = z.enum(["OWNER", "ADMIN", "DEVELOPER", "READER"]);
export type OrgRole = z.infer<typeof OrgRoleSchema>;

export const ORG_ROLE_WEIGHT: Record<OrgRole, number> = {
  READER: 1,
  DEVELOPER: 2,
  ADMIN: 3,
  OWNER: 4,
};

export function hasMinimumOrgRole(actual: OrgRole, required: OrgRole): boolean {
  return ORG_ROLE_WEIGHT[actual] >= ORG_ROLE_WEIGHT[required];
}

export const EnvironmentNameSchema = z.enum(["dev", "staging", "prod"]);
export type EnvironmentName = z.infer<typeof EnvironmentNameSchema>;

export const LeaseScopeSchema = z.enum(["READ_ONLY", "READ_WRITE"]);
export type LeaseScope = z.infer<typeof LeaseScopeSchema>;

export const LeaseStatusSchema = z.enum(["ACTIVE", "EXPIRED", "REVOKED", "PROVISIONING", "REVOKING", "EXPIRING"]);
export type LeaseStatus = z.infer<typeof LeaseStatusSchema>;

export const LeaseTypeSchema = z.enum([
  "POSTGRES_DYNAMIC",
  "STATIC_ENV_BUNDLE",
  "SCOPED_PROXY",
]);
export type LeaseType = z.infer<typeof LeaseTypeSchema>;

export const AccessRequestStatusSchema = z.enum([
  "PENDING",
  "APPROVED",
  "DENIED",
  "EXPIRED",
]);
export type AccessRequestStatus = z.infer<typeof AccessRequestStatusSchema>;

export const ProxyDenialCodeSchema = z.enum([
  "PROXY_PATH_BLOCKED", "PROXY_PATH_FORBIDDEN", "PROXY_METHOD_FORBIDDEN", "PROXY_RATE_LIMITED",
  "QUOTA_EXHAUSTED", "SPEND_CAP_EXCEEDED", "PROXY_CALL_COST_LIMIT", "LEASE_EXPIRED", "LEASE_REVOKED",
]);
export type ProxyDenialCode = z.infer<typeof ProxyDenialCodeSchema>;

export const AuditActionSchema = z.enum([
  "ORG_CREATED",
  "MEMBER_ADDED",
  "API_TOKEN_CREATED",
  "API_TOKEN_REVOKED",
  "SERVICE_TOKEN_CREATED",
  "SERVICE_TOKEN_REVOKED",
  "PROJECT_CREATED",
  "ACCOUNT_DATA_EXPORTED",
  "ACCOUNT_DELETED",
  "ORG_DELETED",
  "MEMBER_LEFT",
  "PROJECT_RENAMED",
  "PROJECT_DELETED",
  "DB_TARGET_REGISTERED",
  "SECRET_CREATED",
  "SECRET_ROTATED",
  "SECRET_DELETED",
  "SECRETS_BULK_IMPORTED",
  "PERSONAL_OVERRIDE_SET",
  "KEK_ROTATED",
  "LEASE_ISSUED",
  "LEASE_RENEWED",
  "LEASE_EXPIRED",
  "LEASE_REVOKED",
  "KILL_SWITCH_TRIGGERED",
  "BURN_LINK_CREATED",
  "BURN_LINK_CONSUMED",
  "WEBHOOK_ENDPOINT_CREATED",
  "ACCESS_REQUEST_CREATED",
  "ACCESS_REQUEST_APPROVED",
  "ACCESS_REQUEST_FIRST_APPROVAL",
  "EMERGENCY_APPROVERS_UPDATED",
  "PROD_APPROVAL_POLICY_UPDATED",
  "ACCESS_REQUEST_DENIED",
  "CANARY_CREATED",
  "CANARY_TRIGGERED",
  "SANDBOX_QUERY_EXECUTED",
  "EMAIL_VERIFIED",
  "PASSWORD_RESET",
  "MEMBER_INVITED",
  "MEMBER_INVITE_REVOKED",
  "MEMBER_REMOVED",
  "MEMBER_ROLE_CHANGED",
  "TWO_FACTOR_ENABLED",
  "TWO_FACTOR_DISABLED",
  "SESSION_REVOKED",
  "SECRET_REVEALED",
  "REFRESH_TOKEN_REUSE",
  "AUDIT_RETENTION_UPDATED",
  "DB_TARGET_ROTATED",
  "DB_TARGET_DISCONNECTING",
  "DB_TARGET_DISCONNECTED",
  "DB_TARGET_ENVIRONMENT_ASSIGNED",
  "AGENT_IDENTITY_CREATED",
  "AGENT_IDENTITY_REVOKED",
  "OIDC_LOGIN",
  "SAML_CONFIGURED",
  "SAML_LOGIN",
  "SCIM_TOKEN_CREATED",
  "SCIM_TOKEN_REVOKED",
  "SCIM_USER_PROVISIONED",
  "SCIM_USER_UPDATED",
  "SCIM_USER_DEACTIVATED",
  "BILLING_SUBSCRIPTION_UPDATED",
  "PROXY_REQUEST_DENIED",
  "PROXY_SECRET_ECHO",
  "LEASE_QUERY_EXECUTED",
  "DB_TARGET_ROLES_UPDATED",
  "CONNECTOR_CREATED",
  "CONNECTOR_ENROLLED",
  "CONNECTOR_REVOKED",
  "SECRETS_EXPORTED",
  "CANARY_ACKNOWLEDGED",
  "CANARY_REMOVED",
  "WEBHOOK_ENDPOINT_UPDATED",
  "WEBHOOK_ENDPOINT_DELETED",
  "WEBHOOK_SECRET_ROTATED",
  "WEBHOOK_TEST",
  "AUDIT_PRUNED",
  "TWO_FACTOR_RECOVERY_CODES_RESET",
  "ORG_UPDATED",
  "ORG_LOGO_UPDATED",
  "ORG_LOGO_REMOVED",
  "REVOCATION_RECEIPT_ISSUED",
  "LEASE_REVOCATION_STALLED",
  "REVOCATION_DRILL_PASSED",
  "REVOCATION_DRILL_FAILED",
  "REVOCATION_DRILL_SETTINGS_UPDATED",
  "BILLING_REFUND_UPDATED",
  "BILLING_DISPUTE_UPDATED",
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;

export const RegisterUserSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(2).max(80),
  organizationName: z.string().trim().min(2).max(64).optional(),
  inviteToken: z.string().trim().min(10).max(200).optional(),
});
export type RegisterUserInput = z.infer<typeof RegisterUserSchema>;

export const LoginUserSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
  totpCode: z.string().trim().regex(/^\d{6}$/).optional(),
  recoveryCode: z.string().trim().min(6).max(64).optional(),
});
export type LoginUserInput = z.infer<typeof LoginUserSchema>;

export const ForgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordSchema>;

export const ResetPasswordSchema = z.object({
  token: z.string().trim().min(10).max(200),
  password: z.string().min(8).max(128),
});
export type ResetPasswordInput = z.infer<typeof ResetPasswordSchema>;

export const CreateOrgInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: OrgRoleSchema.default("DEVELOPER"),
});
export type CreateOrgInviteInput = z.infer<typeof CreateOrgInviteSchema>;

export const UpdateOrgMemberRoleSchema = z.object({
  role: OrgRoleSchema,
});
export type UpdateOrgMemberRoleInput = z.infer<typeof UpdateOrgMemberRoleSchema>;

export const ConfirmTwoFactorSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "Expected a 6-digit TOTP code"),
});
export type ConfirmTwoFactorInput = z.infer<typeof ConfirmTwoFactorSchema>;

/**
 * Turning two-factor off needs proof of the second factor or the password.
 * A code works for people who sign in with SSO and have no password.
 */
export const DisableTwoFactorSchema = z
  .object({
    password: z.string().min(1).max(128).optional(),
    /** A current authenticator code or an unused recovery code. */
    code: z.string().trim().min(6).max(64).optional(),
  })
  .refine((v) => v.password || v.code, "Enter your password or a two-factor code");
export type DisableTwoFactorInput = z.infer<typeof DisableTwoFactorSchema>;

export const AcceptOrgInviteSchema = z.object({
  token: z.string().trim().min(10).max(200),
});
export type AcceptOrgInviteInput = z.infer<typeof AcceptOrgInviteSchema>;

export const CreateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(64),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9-]+$/, "Slug must contain lowercase letters, numbers, or hyphens")
    .optional(),
});
export type CreateOrganizationInput = z.infer<typeof CreateOrganizationSchema>;

/** Renaming keeps the slug: links, CLI config and API calls use it. */
export const UpdateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(64),
});
export type UpdateOrganizationInput = z.infer<typeof UpdateOrganizationSchema>;

/** How often a database's revocation drill runs. */
export const DRILL_INTERVAL_HOURS = [6, 12, 24, 72, 168] as const;
export const UpdateDrillSettingsSchema = z.object({
  enabled: z.boolean(),
  intervalHours: z.number().int().refine((h) => (DRILL_INTERVAL_HOURS as readonly number[]).includes(h), "Choose 6, 12, 24, 72 or 168 hours").default(24),
  /** Refuse new leases on the database while its last drill failed. */
  blocksLeases: z.boolean().default(false),
});
export type UpdateDrillSettingsInput = z.infer<typeof UpdateDrillSettingsSchema>;

export const AddOrgMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: OrgRoleSchema.default("DEVELOPER"),
});
export type AddOrgMemberInput = z.infer<typeof AddOrgMemberSchema>;

export const CreateApiTokenSchema = z.object({
  name: z.string().trim().min(2).max(64),
  expiresInDays: z.number().int().min(1).max(365).default(90),
});
export type CreateApiTokenInput = z.infer<typeof CreateApiTokenSchema>;

/**
 * Environment-Scoped CI/CD Service Token (agl_st_...)
 * Locked strictly to 1 project + 1 environment + read-only scope.
 */
export const CreateServiceTokenSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema,
  name: z.string().trim().min(2).max(64),
  allowDynamicDb: z.boolean().default(false),
  expiresInDays: z.number().int().min(1).max(365).default(90),
});
export type CreateServiceTokenInput = z.infer<typeof CreateServiceTokenSchema>;

export const CreateProjectSchema = z.object({
  organizationId: z.string().uuid(),
  name: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(
      /^[a-zA-Z0-9_-]+$/,
      "Project name can only contain letters, numbers, hyphens, and underscores"
    ),
  description: z.string().trim().max(280).optional(),
});
export type CreateProjectInput = z.infer<typeof CreateProjectSchema>;

export const UpdateEnvironmentPolicySchema = z.object({
  maxLeaseTtlSeconds: z.number().int().min(10).max(604800),
});
export type UpdateEnvironmentPolicyInput = z.infer<
  typeof UpdateEnvironmentPolicySchema
>;

export const RegisterDatabaseTargetSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema,
  name: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/),
  /** Direct connection. Leave out when a connector in your network manages this database. */
  adminConnectionUrl: z
    .string()
    .trim()
    .url()
    .refine(
      (val) => val.startsWith("postgres://") || val.startsWith("postgresql://"),
      "Connection URL must be a PostgreSQL connection string"
    )
    .optional(),
  /** A connector in this project, and the database's name in that connector's config. */
  connectorId: z.string().uuid().optional(),
  connectorDatabase: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/).optional(),
  defaultSchema: z
    .string()
    .trim()
    .min(1)
    .max(63)
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/)
    .default("public"),
  maxLeaseTtlSeconds: z.number().int().min(10).max(604800).default(3600),
}).refine(
  (t) => (t.adminConnectionUrl !== undefined) !== (t.connectorId !== undefined) && (t.connectorId === undefined) === (t.connectorDatabase === undefined),
  "Give either an admin connection URL, or a connector and its database name"
);
export type RegisterDatabaseTargetInput = z.infer<
  typeof RegisterDatabaseTargetSchema
>;

export const CreateDatabaseConnectorSchema = z.object({
  name: z.string().trim().min(2).max(64).regex(/^[a-zA-Z0-9_-]+$/),
});
export type CreateDatabaseConnectorInput = z.infer<typeof CreateDatabaseConnectorSchema>;

export const SecretFolderSchema = z
  .string()
  .trim()
  .max(120)
  .regex(
    /^[a-zA-Z0-9][a-zA-Z0-9/_-]*$/,
    "Folder is a path-like string (letters, numbers, '/', '-', '_')"
  );

export const SecretTagsSchema = z
  .array(z.string().trim().min(1).max(32).regex(/^[a-zA-Z0-9:_-]+$/))
  .max(10);

export const CreateSecretSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("dev"),
  key: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[A-Z][A-Z0-9_]*$/, "Secret key must be UPPER_SNAKE_CASE"),
  value: z.string().min(1).max(32768),
  folder: SecretFolderSchema.optional(),
  tags: SecretTagsSchema.optional(),
});
export type CreateSecretInput = z.infer<typeof CreateSecretSchema>;

export const UpdateAuditRetentionPolicySchema = z.object({
  auditRetentionDays: z.number().int().min(7).max(3650),
});
export type UpdateAuditRetentionPolicyInput = z.infer<
  typeof UpdateAuditRetentionPolicySchema
>;

/**
 * Bulk .env Import Schema
 */
export const BulkImportSecretsSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("dev"),
  dotenvContent: z.string().min(1).max(262144),
  overwrite: z.boolean().default(true),
});
export type BulkImportSecretsInput = z.infer<typeof BulkImportSecretsSchema>;

/**
 * Personal Developer Override Schema (for local dev sandboxing)
 */
export const UpsertPersonalOverrideSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("dev"),
  key: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[A-Z][A-Z0-9_]*$/, "Secret key must be UPPER_SNAKE_CASE"),
  value: z.string().min(1).max(32768),
});
export type UpsertPersonalOverrideInput = z.infer<
  typeof UpsertPersonalOverrideSchema
>;

export const RollbackSecretSchema = z.object({
  targetVersion: z.number().int().positive(),
});
export type RollbackSecretInput = z.infer<typeof RollbackSecretSchema>;

export const RotateMasterKekSchema = z.object({
  newMasterKekHex: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "New KEK must be 64 hexadecimal characters")
    .optional(),
});
export type RotateMasterKekInput = z.infer<typeof RotateMasterKekSchema>;

/** Matches the identifiers the provisioner is willing to quote. */
export const PgRoleNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(63)
  .regex(/^[a-zA-Z_][a-zA-Z0-9_-]*$/, "Use a PostgreSQL role name made of letters, digits, _ or -");

export const CreateLeaseSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("dev"),
  type: LeaseTypeSchema.default("POSTGRES_DYNAMIC"),
  scope: LeaseScopeSchema.default("READ_ONLY"),
  ttlSeconds: z.number().int().min(5).max(604800).default(1800),
  heartbeatIntervalSeconds: z.number().int().min(5).max(3600).optional(),
  issuedTo: z.string().trim().min(1).max(120).optional(),
  databaseTargetId: z.string().uuid().optional(),
  /**
   * Grant one of the target's approved existing roles instead of the built-in
   * scope grants. The role's declared access level replaces `scope`.
   */
  grantRole: PgRoleNameSchema.optional(),
});
export type CreateLeaseInput = z.infer<typeof CreateLeaseSchema>;

/** An existing PostgreSQL role that leases on a target may be granted. */
export const DatabaseTargetRoleSchema = z.object({
  roleName: PgRoleNameSchema,
  /** What the role can do. Used for RBAC: READ_WRITE roles follow the same rules as READ_WRITE leases. */
  access: LeaseScopeSchema,
  description: z.string().trim().max(200).optional(),
});
export type DatabaseTargetRoleInput = z.infer<typeof DatabaseTargetRoleSchema>;

export const SetDatabaseTargetRolesSchema = z.object({
  roles: z.array(DatabaseTargetRoleSchema).max(50),
}).refine(
  (v) => new Set(v.roles.map((r) => r.roleName)).size === v.roles.length,
  { message: "Each role can be listed once", path: ["roles"] }
);
export type SetDatabaseTargetRolesInput = z.infer<typeof SetDatabaseTargetRolesSchema>;

/**
 * Run one read-only statement on a target without handing out its credential.
 * The server issues a short READ_ONLY lease, runs the statement in a read-only
 * transaction, returns at most `maxRows` rows and revokes the lease.
 */
export const RunLeaseQuerySchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("dev"),
  databaseTargetId: z.string().uuid().optional(),
  grantRole: PgRoleNameSchema.optional(),
  sql: z.string().trim().min(1).max(20000),
  maxRows: z.number().int().min(1).max(1000).default(100),
  issuedTo: z.string().trim().min(1).max(120).optional(),
});
export type RunLeaseQueryInput = z.infer<typeof RunLeaseQuerySchema>;

export const RenewLeaseSchema = z.object({
  additionalSeconds: z.number().int().min(10).max(86400).default(1800),
});
export type RenewLeaseInput = z.infer<typeof RenewLeaseSchema>;

export const CreateEnvBundleLeaseSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("dev"),
  ttlSeconds: z.number().int().min(10).max(604800).default(3600),
  heartbeatIntervalSeconds: z.number().int().min(5).max(3600).optional(),
  interpolate: z.boolean().default(true),
  includePersonalOverrides: z.boolean().default(true),
  issuedTo: z.string().trim().min(1).max(120).optional(),
});
export type CreateEnvBundleLeaseInput = z.infer<
  typeof CreateEnvBundleLeaseSchema
>;

export const HttpMethodSchema = z.enum([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
]);
export type AllowedHttpMethod = z.infer<typeof HttpMethodSchema>;

/** Operational metadata for identifying a proxy token's run or ticket. */
export const ProxyLabelsSchema = z.array(
  z.string().trim().regex(
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}=[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/,
    "Use key=value with letters, digits, underscores, dots or hyphens. Start both parts with a letter or digit. Keys can be up to 32 characters and values up to 64."
  )
).max(20, "Use up to 20 labels.").refine(
  // The console filters labels case-insensitively, so "Run" and "run" are the same key.
  (labels) => new Set(labels.map((label) => (label.split("=")[0] ?? "").toLowerCase())).size === labels.length,
  "Use each label key only once."
);

/**
 * Policy-Aware AI-Agent & Contractor API Firewall Proxy Schema
 */
export const CreateScopedProxyLeaseSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("dev"),
  secretKey: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[A-Z][A-Z0-9_]*$/, "Secret key must be UPPER_SNAKE_CASE"),
  upstreamBaseUrl: z
    .string()
    .trim()
    .url()
    .refine(
      (u) => u.startsWith("https://") || u.startsWith("http://"),
      "Upstream base URL must start with http:// or https://"
    ),
  headerName: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9-]+$/, "Invalid HTTP header name")
    .default("Authorization"),
  headerPrefix: z.string().max(32).default("Bearer "),
  maxRequests: z.number().int().min(1).max(100000).default(100),
  maxRequestsPerMinute: z.number().int().min(1).max(10000).optional(),
  allowedMethods: z
    .array(HttpMethodSchema)
    .min(1)
    .default(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]),
  blockedPathPrefixes: z.array(z.string().trim().min(1).max(1024)).max(64).optional(),
  allowedPathPrefixes: z.array(z.string().trim().min(1)).min(1).default(["/"]),
  ttlSeconds: z.number().int().min(10).max(604800).default(1800),
  issuedTo: z.string().trim().min(1).max(120).optional(),
  /** Operational metadata stored with the lease and its issuance audit. */
  labels: ProxyLabelsSchema.optional(),
  // Dead-Man's Switch for agents: the lease (and its proxy token) is reaped
  // when no heartbeat arrives for 3 consecutive intervals.
  heartbeatIntervalSeconds: z.number().int().min(5).max(3600).optional(),
  // Spend cap in USD. Each call reserves the most it can cost before it goes
  // upstream and is settled from the provider's token usage afterwards, so
  // concurrent calls can't jointly pass the cap. 429 SPEND_CAP_EXCEEDED.
  spendCapUsd: z.number().min(0).max(1000000).optional(),
  // A fixed price per request instead of token metering, for APIs that don't
  // report token usage (search, embeddings billed per call, and so on).
  costPerRequestUsd: z.number().min(0).max(1000).optional(),
  // The most one call may cost. Calls whose worst case is higher are refused
  // (429 PROXY_CALL_COST_LIMIT); calls without an output limit or with an
  // unpriced model reserve this amount. Defaults to $1, or the cap if lower.
  maxCostPerCallUsd: z.number().min(0.0001).max(10000).optional(),
  // Prices for models the built-in table doesn't list, or to replace its price.
  modelPrices: z.array(z.object({
    model: z.string().trim().min(1).max(120),
    inputPerMTokUsd: z.number().min(0).max(10000),
    outputPerMTokUsd: z.number().min(0).max(10000),
    cachedInputPerMTokUsd: z.number().min(0).max(10000).optional(),
    cacheWritePerMTokUsd: z.number().min(0).max(10000).optional(),
  })).max(50).optional(),
  // Register the lease against a named agent identity (agent registry).
  agentId: z.string().uuid().optional(),
});

export const ConfigureSamlSchema = z.object({
  idpEntityId: z.string().trim().min(3).max(512),
  ssoUrl: z.string().trim().url().max(512),
  // IdP signing certificate (or public key) as a PEM block.
  certificate: z.string().trim().min(50).max(20000),
});
export type ConfigureSamlInput = z.infer<typeof ConfigureSamlSchema>;

export const CreateAgentIdentitySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9:_-]*$/, "Agent name: letters, numbers, ':', '_', '-'"),
  description: z.string().trim().max(280).optional(),
});
export type CreateAgentIdentityInput = z.infer<typeof CreateAgentIdentitySchema>;
export type CreateScopedProxyLeaseInput = z.infer<
  typeof CreateScopedProxyLeaseSchema
>;

/**
 * Just-In-Time (JIT) Break-Glass Access Request Schemas
 */
export const CreateAccessRequestSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("prod"),
  leaseType: z
    .enum(["POSTGRES_DYNAMIC", "STATIC_ENV_BUNDLE"])
    .default("POSTGRES_DYNAMIC"),
  scope: LeaseScopeSchema.default("READ_ONLY"),
  requestedTtlSeconds: z.number().int().min(60).max(86400).default(1800),
  databaseTargetId: z.string().uuid().optional(),
  reason: z.string().trim().min(5).max(500),
});
export type CreateAccessRequestInput = z.infer<
  typeof CreateAccessRequestSchema
>;

export const ReviewAccessRequestSchema = z.object({
  decision: z.enum(["APPROVED", "DENIED"]),
  reviewNote: z.string().trim().max(300).optional(),
  /** Approve for less time than was requested. Ignored when denying. */
  approvedTtlSeconds: z.number().int().min(60).max(86400).optional(),
});
export type ReviewAccessRequestInput = z.infer<
  typeof ReviewAccessRequestSchema
>;

export const UpdateEmergencyApproversSchema = z.object({
  approverIds: z.array(z.string().uuid().transform((id) => id.toLowerCase())).max(50)
    .refine((ids) => new Set(ids).size === ids.length, "Select each approver only once").optional(),
  /** Require a second reviewer for the project's production break-glass requests. */
  prodRequiresTwoApprovals: z.boolean().optional(),
}).refine((input) => input.approverIds !== undefined || input.prodRequiresTwoApprovals !== undefined, "Supply an approver list or a production approval setting");

export type UpdateEmergencyApproversInput = z.infer<typeof UpdateEmergencyApproversSchema>;

/**
 * The events AegisLease actually sends to webhooks. Subscribing to any other
 * audit action would save fine and never fire, so the API refuses it.
 */
export const WEBHOOK_EVENTS = [
  "ACCESS_REQUEST_CREATED",
  "ACCESS_REQUEST_FIRST_APPROVAL",
  "CANARY_TRIGGERED",
  "KILL_SWITCH_TRIGGERED",
  "LEASE_REVOKED",
  "SECRET_CREATED",
  "SECRET_ROTATED",
  "SECRET_DELETED",
  "DB_TARGET_ROTATED",
  "REVOCATION_RECEIPT_ISSUED",
  "LEASE_REVOCATION_STALLED",
  "REVOCATION_DRILL_FAILED",
] as const;
export const WebhookEventSchema = z.enum(WEBHOOK_EVENTS);
export type WebhookEvent = z.infer<typeof WebhookEventSchema>;

/**
 * HMAC-SHA256 Signed Outbound Webhook Schema
 */
export const CreateProjectWebhookSchema = z.object({
  projectId: z.string().uuid(),
  url: z
    .string()
    .trim()
    .url()
    .refine(
      (u) => u.startsWith("https://") || u.startsWith("http://"),
      "Webhook URL must be http:// or https://"
    ),
  description: z.string().trim().max(160).optional(),
  events: z
    .array(WebhookEventSchema)
    .min(1)
    .default(["SECRET_ROTATED", "KILL_SWITCH_TRIGGERED", "CANARY_TRIGGERED"]),
});
export type CreateProjectWebhookInput = z.infer<
  typeof CreateProjectWebhookSchema
>;

/** Change what a webhook receives, its note, or pause it. */
export const UpdateProjectWebhookSchema = z
  .object({
    description: z.string().trim().max(160).nullable().optional(),
    events: z.array(WebhookEventSchema).min(1).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UpdateProjectWebhookInput = z.infer<typeof UpdateProjectWebhookSchema>;

/**
 * Canary Tripwire Honey-Secret Schema
 */
export const CreateCanarySecretSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("prod"),
  keyName: z
    .string()
    .trim()
    .min(3)
    .max(128)
    .regex(/^[A-Z][A-Z0-9_]*$/, "Canary key must be UPPER_SNAKE_CASE")
    .default("AWS_INTERNAL_CANARY_URL"),
  autoKillSwitch: z.boolean().default(true),
});
export type CreateCanarySecretInput = z.infer<typeof CreateCanarySecretSchema>;

export const IssueSandboxLeaseSchema = z.object({
  ttlSeconds: z.number().int().min(10).max(120).default(30),
});
export type IssueSandboxLeaseInput = z.infer<typeof IssueSandboxLeaseSchema>;

export const ExecuteSandboxQuerySchema = z.object({
  leaseId: z.string().uuid(),
  username: z
    .string()
    .regex(/^lease_[a-z0-9]{12}$/, "Invalid sandbox lease username"),
  password: z.string().min(8).max(128),
  sql: z.string().trim().min(1).max(4000),
});
export type ExecuteSandboxQueryInput = z.infer<typeof ExecuteSandboxQuerySchema>;

export const CreateBurnLinkSchema = z.object({
  payload: z.string().min(1).max(65536),
  ttlSeconds: z.number().int().min(30).max(86400).default(900),
  label: z.string().trim().max(120).optional(),
  organizationId: z.string().uuid().optional(),
  // Honey-burn link: the consume endpoint doubles as a canary tripwire;
  // the payload is revealed normally, but the reveal raises a CRITICAL
  // CANARY_TRIGGERED event and (optionally) fires the project kill switch.
  honey: z
    .object({
      projectId: z.string().uuid(),
      autoKillSwitch: z.boolean().default(true),
    })
    .optional(),
});
export type CreateBurnLinkInput = z.infer<typeof CreateBurnLinkSchema>;
