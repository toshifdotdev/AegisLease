import crypto from "node:crypto";
import {
  readKmsConfig,
  resolveMasterKekFromEnv,
  wrapMasterKek,
} from "../src/modules/crypto/kms";

/**
 * One-time operator tool: wraps the deployment Master KEK with the configured
 * KMS provider (AWS KMS or HashiCorp Vault Transit) and prints the
 * `AEGIS_MASTER_KEK_ENVELOPE` line for the deployment environment.
 *
 * Usage:
 *   AEGIS_KMS_PROVIDER=aws \
 *   AEGIS_KMS_AWS_REGION=us-east-1 \
 *   AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... \
 *   AEGIS_MASTER_KEK=<64-hex-kek> \
 *   npx --workspace=@aegislease/api tsx scripts/kms-wrap.ts
 *
 * Vault Transit:
 *   AEGIS_KMS_PROVIDER=vault \
 *   AEGIS_KMS_VAULT_ADDR=https://vault.internal:8200 \
 *   AEGIS_KMS_VAULT_TOKEN=... AEGIS_KMS_VAULT_KEY=aegis-master-kek \
 *   AEGIS_MASTER_KEK=<64-hex-kek> \
 *   npx --workspace=@aegislease/api tsx scripts/kms-wrap.ts
 *
 * After wrapping: REMOVE AEGIS_MASTER_KEK from the environment and add
 * AEGIS_MASTER_KEK_ENVELOPE=<printed value> — the API unwraps it at boot.
 * Keep an offline copy of the KEK per docs/RECOVERY.md regardless.
 */

async function main(): Promise<void> {
  const cfg = readKmsConfig();
  if (!cfg) {
    throw new Error(
      "Set AEGIS_KMS_PROVIDER (aws|vault) and the provider-specific env vars first"
    );
  }
  const kekHex = (process.env.AEGIS_MASTER_KEK ?? "").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(kekHex)) {
    throw new Error(
      "AEGIS_MASTER_KEK must be set to the 64-hex-char KEK you want to wrap"
    );
  }

  const envelope = await wrapMasterKek(kekHex, cfg);
  console.log("Wrap successful. Add this to the deployment environment:");
  console.log(`AEGIS_KMS_PROVIDER=${cfg.provider}`);
  console.log(`AEGIS_MASTER_KEK_ENVELOPE=${envelope}`);
  console.log("Then REMOVE AEGIS_MASTER_KEK from the environment.");
  console.warn(
    "Reminder: keep an offline copy of the KEK — see docs/RECOVERY.md."
  );
}

main().catch((err) => {
  console.error(
    "[kms-wrap] failed:",
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
