import { z } from "zod";

/**
 * Two-layer AES-256-GCM envelope encryption payload.
 * Each secret is encrypted with a unique per-secret Data Encryption Key (DEK),
 * and that DEK is wrapped with the server's Master Key Encryption Key (KEK).
 */
export const SecretEnvelopeSchema = z.object({
  ciphertext: z.string().min(1),
  iv: z.string().min(1),
  authTag: z.string().min(1),
  encryptedDek: z.string().min(1),
  dekIv: z.string().min(1),
  dekAuthTag: z.string().min(1),
  kekVersion: z.number().int().positive(),
});

export type SecretEnvelope = z.infer<typeof SecretEnvelopeSchema>;

/**
 * SaaS Pricing Tiers (Set 1: Spark -> Ward -> Shield -> Citadel)
 */
export const PlanTierSchema = z.enum(["SPARK", "WARD", "SHIELD", "CITADEL"]);
export type PlanTier = z.infer<typeof PlanTierSchema>;

export interface PlanQuota {
  maxProjects: number;
  maxSecretsPerProject: number;
  maxDbTargets: number;
  maxLeaseTtlSeconds: number;
  maxSeats: number;
  allowScopedProxy: boolean;
  allowKekRotation: boolean;
}

export const PLAN_QUOTAS: Record<PlanTier, PlanQuota> = {
  SPARK: {
    maxProjects: 2,
    maxSecretsPerProject: 25,
    maxDbTargets: 1,
    maxLeaseTtlSeconds: 3600, // 1 hour
    maxSeats: 1,
    allowScopedProxy: false,
    allowKekRotation: false,
  },
  WARD: {
    maxProjects: 5,
    maxSecretsPerProject: 150,
    maxDbTargets: 3,
    maxLeaseTtlSeconds: 14400, // 4 hours
    maxSeats: 3,
    allowScopedProxy: true,
    allowKekRotation: false,
  },
  SHIELD: {
    maxProjects: 20,
    maxSecretsPerProject: 1000,
    maxDbTargets: 10,
    maxLeaseTtlSeconds: 86400, // 24 hours
    maxSeats: 15,
    allowScopedProxy: true,
    allowKekRotation: true,
  },
  CITADEL: {
    maxProjects: 10000,
    maxSecretsPerProject: 100000,
    maxDbTargets: 1000,
    maxLeaseTtlSeconds: 604800, // 7 days
    maxSeats: 10000,
    allowScopedProxy: true,
    allowKekRotation: true,
  },
};

/**
 * Multi-Tenant Organization RBAC Roles
 */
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

export const LeaseStatusSchema = z.enum(["ACTIVE", "EXPIRED", "REVOKED"]);
export type LeaseStatus = z.infer<typeof LeaseStatusSchema>;

export const LeaseTypeSchema = z.enum([
  "POSTGRES_DYNAMIC",
  "STATIC_ENV_BUNDLE",
  "SCOPED_PROXY",
]);
export type LeaseType = z.infer<typeof LeaseTypeSchema>;

export const AuditActionSchema = z.enum([
  "ORG_CREATED",
  "MEMBER_ADDED",
  "API_TOKEN_CREATED",
  "API_TOKEN_REVOKED",
  "PROJECT_CREATED",
  "DB_TARGET_REGISTERED",
  "SECRET_CREATED",
  "SECRET_ROTATED",
  "KEK_ROTATED",
  "LEASE_ISSUED",
  "LEASE_EXPIRED",
  "LEASE_REVOKED",
  "KILL_SWITCH_TRIGGERED",
  "BURN_LINK_CREATED",
  "BURN_LINK_CONSUMED",
  "SANDBOX_QUERY_EXECUTED",
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;

export const RegisterUserSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(2).max(80),
  organizationName: z.string().trim().min(2).max(64).optional(),
});
export type RegisterUserInput = z.infer<typeof RegisterUserSchema>;

export const LoginUserSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});
export type LoginUserInput = z.infer<typeof LoginUserSchema>;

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
  name: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/),
  adminConnectionUrl: z
    .string()
    .trim()
    .url()
    .refine(
      (val) => val.startsWith("postgres://") || val.startsWith("postgresql://"),
      "Connection URL must be a PostgreSQL connection string"
    ),
  defaultSchema: z
    .string()
    .trim()
    .min(1)
    .max(63)
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/)
    .default("public"),
  maxLeaseTtlSeconds: z.number().int().min(10).max(604800).default(3600),
});
export type RegisterDatabaseTargetInput = z.infer<
  typeof RegisterDatabaseTargetSchema
>;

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
});
export type CreateSecretInput = z.infer<typeof CreateSecretSchema>;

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

export const CreateLeaseSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("dev"),
  type: LeaseTypeSchema.default("POSTGRES_DYNAMIC"),
  scope: LeaseScopeSchema.default("READ_ONLY"),
  ttlSeconds: z.number().int().min(5).max(604800).default(1800),
  issuedTo: z.string().trim().min(1).max(120).optional(),
  databaseTargetId: z.string().uuid().optional(),
});
export type CreateLeaseInput = z.infer<typeof CreateLeaseSchema>;

export const CreateEnvBundleLeaseSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("dev"),
  ttlSeconds: z.number().int().min(10).max(604800).default(3600),
  issuedTo: z.string().trim().min(1).max(120).optional(),
});
export type CreateEnvBundleLeaseInput = z.infer<
  typeof CreateEnvBundleLeaseSchema
>;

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
  ttlSeconds: z.number().int().min(10).max(604800).default(1800),
  issuedTo: z.string().trim().min(1).max(120).optional(),
});
export type CreateScopedProxyLeaseInput = z.infer<
  typeof CreateScopedProxyLeaseSchema
>;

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
});
export type CreateBurnLinkInput = z.infer<typeof CreateBurnLinkSchema>;
