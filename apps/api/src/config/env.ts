import dotenv from "dotenv";
import path from "node:path";
import { z } from "zod";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config();

const EnvSchema = z.object({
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
});

export const env = EnvSchema.parse(process.env);
