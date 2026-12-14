import dotenv from "dotenv";
import path from "node:path";
import { z } from "zod";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config();

const EnvSchema = z.object({
  AEGIS_PG_TARGET_ROUTES: z.string().default("{}"),
  // Read through egressMode() in utils/public-address.ts; declared here so a typo fails at boot.
  AEGIS_EGRESS_MODE: z.enum(["public", "allowlist"]).default("public"),
  DATABASE_URL: z
    .string()
    .default(
      "postgresql://aegis_vault:aegis_vault_dev@localhost:5434/aegislease_vault?schema=public"
    ),
  SANDBOX_TARGET_DATABASE_URL: z
    .string()
    .default(
      "postgresql://aegis_admin:aegis_admin_dev@localhost:5433/aegislease_sandbox"
    ),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  AEGIS_MASTER_KEK: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "AEGIS_MASTER_KEK must be 64 hex characters")
    .default(
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    ),
  AEGIS_KEK_VERSION: z.coerce.number().int().positive().default(1),
  JWT_SECRET: z
    .string()
    .min(16)
    .default("aegislease-dev-jwt-secret-change-in-production-9f8e7d6c5b4a"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  // ── Email (Resend) ────────────────────────────────────────────────────────
  // When RESEND_API_KEY is empty the API runs in dev mode: emails are printed
  // to the server log and new accounts are auto-verified so local flows and CI
  // never block on a mail provider.
  RESEND_API_KEY: z.string().default(""),
  EMAIL_FROM: z.string().default("AegisLease <onboarding@resend.dev>"),
  // Base URL used inside verification / reset / invite email links (web app).
  APP_BASE_URL: z.string().default("http://localhost:3000"),
  // ── Per-account brute-force lockout ──────────────────────────────────────
  AEGIS_ACCOUNT_LOCKOUT_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(5),
  AEGIS_ACCOUNT_LOCKOUT_WINDOW_SECONDS: z.coerce.number().int().min(10).default(900),
  // ── OIDC SSO (optional) ───────────────────────────────────────────────────
  // Enabled when issuer + client id + secret are all set. Uses authorization
  // code flow with PKCE against the provider's discovery document.
  OIDC_ISSUER: z.string().default(""),
  OIDC_CLIENT_ID: z.string().default(""),
  OIDC_CLIENT_SECRET: z.string().default(""),
  OIDC_REDIRECT_URI: z.string().default(""),
  // ── Social OAuth 2.0 Sign-In (Google, GitHub & Microsoft, all tiers) ──────
  GOOGLE_CLIENT_ID: z.string().default(""),
  GOOGLE_CLIENT_SECRET: z.string().default(""),
  GITHUB_CLIENT_ID: z.string().default(""),
  GITHUB_CLIENT_SECRET: z.string().default(""),
  MICROSOFT_CLIENT_ID: z.string().default(""),
  MICROSOFT_CLIENT_SECRET: z.string().default(""),
  // ── KMS-wrapped Master KEK (optional "auto-unseal") ───────────────────────
  // AEGIS_KMS_PROVIDER: "" (env-var mode) | "aws" | "vault".
  // When set, AEGIS_MASTER_KEK is unwrapped at boot from
  // AEGIS_MASTER_KEK_ENVELOPE via the provider (see scripts/kms-wrap.ts).
  AEGIS_KMS_PROVIDER: z.string().default(""),
  AEGIS_MASTER_KEK_ENVELOPE: z.string().default(""),
  AEGIS_KMS_AWS_REGION: z.string().default(""),
  AEGIS_KMS_VAULT_ADDR: z.string().default(""),
  AEGIS_KMS_VAULT_TOKEN: z.string().default(""),
  AEGIS_KMS_VAULT_KEY: z.string().default("aegis-master-kek"),
  // ── SaaS Billing (Dodo Payments Merchant of Record) ───────────────────────
  DODO_PAYMENTS_API_KEY: z.string().default(""),
  DODO_PAYMENTS_WEBHOOK_KEY: z.string().default(""),
  DODO_PAYMENTS_ENVIRONMENT: z
    .enum(["test_mode", "live_mode"])
    .default("test_mode"),
  DODO_PRODUCT_WARD_MONTHLY: z.string().default(""),
  DODO_PRODUCT_WARD_ANNUAL: z.string().default(""),
  DODO_PRODUCT_SHIELD_MONTHLY: z.string().default(""),
  DODO_PRODUCT_SHIELD_ANNUAL: z.string().default(""),
  DODO_PRODUCT_CITADEL_MONTHLY: z.string().default(""),
  DODO_PRODUCT_CITADEL_ANNUAL: z.string().default(""),
  // Where refund delays, expired refunds and card disputes are reported (billing@ in production).
  AEGIS_OPERATOR_EMAIL: z.string().default(""),
});

export const env = EnvSchema.parse(process.env);

const DEV_DEFAULT_JWT_SECRETS = new Set([
  "aegislease-dev-jwt-secret-change-in-production-9f8e7d6c5b4a",
  "replace-with-strong-random-jwt-secret",
]);
const DEV_DEFAULT_MASTER_KEK = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

/**
 * Fail-fast guard: production deployments must never run on the public
 * development defaults — a default Master KEK encrypts nothing meaningfully
 * and a default JWT secret lets anyone mint access tokens.
 */
export function assertProductionSecretSafety(
  values: { JWT_SECRET: string; AEGIS_MASTER_KEK: string },
  nodeEnv: string | undefined
): void {
  if (nodeEnv !== "production") {
    return;
  }
  // Bootstrap resolves any KMS envelope before loading this module.
  if (values.AEGIS_MASTER_KEK.toLowerCase() === DEV_DEFAULT_MASTER_KEK) {
    throw new Error(
      "Refusing to start: AEGIS_MASTER_KEK is the public development default. " +
        "Generate a real 256-bit KEK: node -e \"console.log(require('node:crypto').randomBytes(32).toString('hex'))\" " +
        "and back it up offline (see docs/RECOVERY.md)."
    );
  }
  if (DEV_DEFAULT_JWT_SECRETS.has(values.JWT_SECRET)) {
    throw new Error(
      "Refusing to start: JWT_SECRET is a known development default. " +
        "Set a strong 64+ character random secret in your deployment secrets."
    );
  }
}

assertProductionSecretSafety(env, process.env.NODE_ENV);
if (process.env.NODE_ENV === "production" && !env.RESEND_API_KEY.trim()) {
  throw new Error("Configure RESEND_API_KEY before serving production account email.");
}

if (process.env.NODE_ENV === "production" && !process.env.AEGIS_KEK_ARCHIVE) {
  console.warn(
    "[AegisLease] No AEGIS_KEK_ARCHIVE configured. Keep an offline backup of every Master KEK version — " +
      "a lost KEK makes all encrypted secrets unrecoverable. Procedure: docs/RECOVERY.md"
  );
}
