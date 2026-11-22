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
  "PROJECT_CREATED",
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

export const CreateProjectSchema = z.object({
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
  actor: z.string().trim().min(1).max(120).default("owner"),
});
export type CreateSecretInput = z.infer<typeof CreateSecretSchema>;

export const CreateLeaseSchema = z.object({
  projectId: z.string().uuid(),
  environment: EnvironmentNameSchema.default("dev"),
  type: LeaseTypeSchema.default("POSTGRES_DYNAMIC"),
  scope: LeaseScopeSchema.default("READ_ONLY"),
  ttlSeconds: z.number().int().min(10).max(86400).default(1800),
  issuedTo: z.string().trim().min(1).max(120).default("local-dev"),
  databaseTargetId: z.string().uuid().optional(),
});
export type CreateLeaseInput = z.infer<typeof CreateLeaseSchema>;

export const CreateBurnLinkSchema = z.object({
  payload: z.string().min(1).max(65536),
  ttlSeconds: z.number().int().min(30).max(86400).default(900),
  label: z.string().trim().max(120).optional(),
});
export type CreateBurnLinkInput = z.infer<typeof CreateBurnLinkSchema>;
