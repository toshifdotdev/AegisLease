import crypto from "node:crypto";

/**
 * External key-management unwrap/wrap for the deployment Master KEK
 * ("auto-unseal"). Two zero-dependency providers:
 *
 *   AEGIS_KMS_PROVIDER=aws    → AWS KMS Decrypt/Encrypt (SigV4 signed, hand-rolled)
 *   AEGIS_KMS_PROVIDER=vault  → HashiCorp Vault Transit encrypt/decrypt
 *
 * The operator wraps the Master KEK once via scripts/kms-wrap.ts and stores
 * the resulting ciphertext in AEGIS_MASTER_KEK_ENVELOPE. At boot the API
 * unwraps it into process memory — the plaintext KEK never sits in an env
 * file, a build artifact, or a CI variable.
 *
 * This module deliberately reads configuration from process.env directly and
 * imports NOTHING from config/env — it must run before that module loads
 * (the boot sequence resolves the KEK before the parsed env is read).
 */

export type KmsProvider = "aws" | "vault";

interface KmsConfig {
  provider: KmsProvider;
  envelope: string;
  awsRegion: string;
  vaultAddr: string;
  vaultToken: string;
  vaultKey: string;
}

export function readKmsConfig(
  env: NodeJS.ProcessEnv = process.env,
  operation: "unwrap" | "wrap" = "unwrap"
): KmsConfig | null {
  const provider = env.AEGIS_KMS_PROVIDER;
  const envelope = env.AEGIS_MASTER_KEK_ENVELOPE;
  if (!provider && !envelope) return null;
  if (!provider || (operation === "unwrap" && !envelope)) {
    throw new Error("Configure both AEGIS_KMS_PROVIDER and AEGIS_MASTER_KEK_ENVELOPE.");
  }
  if (provider !== "aws" && provider !== "vault") {
    throw new Error(
      `AEGIS_KMS_PROVIDER must be "aws" or "vault" (got "${provider}")`
    );
  }
  if (provider === "aws" && !env.AEGIS_KMS_AWS_REGION) {
    throw new Error("AEGIS_KMS_AWS_REGION is required for the aws KMS provider");
  }
  if (provider === "vault") {
    if (!env.AEGIS_KMS_VAULT_ADDR) {
      throw new Error("AEGIS_KMS_VAULT_ADDR is required for the vault KMS provider");
    }
    if (!env.AEGIS_KMS_VAULT_TOKEN) {
      throw new Error("AEGIS_KMS_VAULT_TOKEN is required for the vault KMS provider");
    }
  }
  return {
    provider,
    envelope: envelope ?? "",
    awsRegion: env.AEGIS_KMS_AWS_REGION ?? "",
    vaultAddr: (env.AEGIS_KMS_VAULT_ADDR ?? "").replace(/\/+$/, ""),
    vaultToken: env.AEGIS_KMS_VAULT_TOKEN ?? "",
    vaultKey: env.AEGIS_KMS_VAULT_KEY ?? "aegis-master-kek",
  };
}

// ── AWS SigV4 (hand-rolled, node:crypto only) ───────────────────────────────

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function hmac(key: crypto.BinaryLike | crypto.KeyObject, value: string): Buffer {
  return crypto.createHmac("sha256", key).update(value, "utf8").digest();
}

export function signSigV4(params: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region: string;
  service: string;
  amzDate: string;
}): string {
  const parsed = new URL(params.url);
  const payloadHash = sha256Hex(params.body);

  const signedHeadersMap: Record<string, string> = {
    host: parsed.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": params.amzDate,
    "content-type": params.headers["content-type"] ?? "",
    "x-amz-target": params.headers["x-amz-target"] ?? "",
    ...(params.sessionToken
      ? { "x-amz-security-token": params.sessionToken }
      : {}),
  };
  const sortedHeaders = Object.keys(signedHeadersMap)
    .map((k) => k.toLowerCase())
    .sort();
  const signedHeaders = sortedHeaders.join(";");
  const canonicalHeaders = sortedHeaders
    .map((k) => `${k}:${signedHeadersMap[k]}`)
    .join("\n");

  const canonicalRequest = [
    params.method,
    parsed.pathname,
    parsed.search.replace(/^\?/, ""),
    canonicalHeaders + "\n",
    signedHeaders,
    payloadHash,
  ].join("\n");

  const dateStamp = params.amzDate.slice(0, 8);
  const scope = `${dateStamp}/${params.region}/${params.service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    params.amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  let signingKey = hmac(`AWS4${params.secretAccessKey}`, dateStamp);
  signingKey = hmac(signingKey, params.region);
  signingKey = hmac(signingKey, params.service);
  signingKey = hmac(signingKey, "aws4_request");
  const signature = crypto
    .createHmac("sha256", signingKey)
    .update(stringToSign, "utf8")
    .digest("hex");

  return `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

async function awsKmsPost(
  action: "Decrypt" | "Encrypt",
  payload: Record<string, unknown>,
  cfg: KmsConfig,
  fetchImpl: typeof fetch
): Promise<Record<string, unknown>> {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
  const sessionToken = process.env.AWS_SESSION_TOKEN;
  if (!accessKeyId || !secretAccessKey) {
    throw new Error(
      "AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY are required for the aws KMS provider"
    );
  }

  const amzDate = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const url = `https://kms.${cfg.awsRegion}.amazonaws.com/`;
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    "content-type": "application/x-amz-json-1.1",
    "x-amz-target": `TrentService.${action}`,
  };
  headers.Authorization = signSigV4({
    method: "POST",
    url,
    headers,
    body,
    accessKeyId,
    secretAccessKey,
    sessionToken,
    region: cfg.awsRegion,
    service: "kms",
    amzDate,
  });

  const response = await fetchImpl(url, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`AWS KMS ${action} failed (HTTP ${response.status}): ${detail}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

// ── Public unwrap / wrap ────────────────────────────────────────────────────

export async function unwrapMasterKek(
  cfg: KmsConfig,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  if (cfg.provider === "aws") {
    const result = await awsKmsPost(
      "Decrypt",
      { CiphertextBlob: cfg.envelope },
      cfg,
      fetchImpl
    );
    const plaintextB64 = result.Plaintext;
    if (typeof plaintextB64 !== "string") {
      throw new Error("AWS KMS Decrypt returned no Plaintext");
    }
    return Buffer.from(plaintextB64, "base64").toString("utf8");
  }

  // Vault Transit
  const response = await fetchImpl(
    `${cfg.vaultAddr}/v1/transit/decrypt/${cfg.vaultKey}`,
    {
      method: "POST",
      headers: {
        "X-Vault-Token": cfg.vaultToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ ciphertext: cfg.envelope }),
      signal: AbortSignal.timeout(10_000),
    }
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Vault Transit decrypt failed (HTTP ${response.status}): ${detail}`
    );
  }
  const result = (await response.json()) as {
    data?: { plaintext?: string };
  };
  if (!result.data?.plaintext) {
    throw new Error("Vault Transit decrypt returned no plaintext");
  }
  return Buffer.from(result.data.plaintext, "base64").toString("utf8");
}

export async function wrapMasterKek(
  kekHex: string,
  cfg: KmsConfig,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  if (cfg.provider === "aws") {
    const result = await awsKmsPost(
      "Encrypt",
      { Plaintext: Buffer.from(kekHex, "utf8").toString("base64") },
      cfg,
      fetchImpl
    );
    const ciphertextB64 = result.CiphertextBlob;
    if (typeof ciphertextB64 !== "string") {
      throw new Error("AWS KMS Encrypt returned no CiphertextBlob");
    }
    return ciphertextB64;
  }

  // Vault Transit
  const response = await fetchImpl(
    `${cfg.vaultAddr}/v1/transit/encrypt/${cfg.vaultKey}`,
    {
      method: "POST",
      headers: {
        "X-Vault-Token": cfg.vaultToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ plaintext: Buffer.from(kekHex, "utf8").toString("base64") }),
      signal: AbortSignal.timeout(10_000),
    }
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Vault Transit encrypt failed (HTTP ${response.status}): ${detail}`
    );
  }
  const result = (await response.json()) as { data?: { ciphertext?: string } };
  if (!result.data?.ciphertext) {
    throw new Error("Vault Transit encrypt returned no ciphertext");
  }
  return result.data.ciphertext;
}

/**
 * Boot-time hook: when AEGIS_MASTER_KEK_ENVELOPE is configured, unwraps the
 * deployment Master KEK from the configured KMS provider and injects it into
 * process.env so the rest of the application (keyring, parsed env) loads
 * normally. Returns the provider used, or null when running in env mode.
 */
export async function resolveMasterKekFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<KmsProvider | null> {
  const cfg = readKmsConfig(env);
  if (!cfg) {
    return null;
  }
  const kekHex = await unwrapMasterKek(cfg, fetchImpl);
  if (!/^[0-9a-fA-F]{64}$/.test(kekHex.trim())) {
    throw new Error(
      "KMS-unwrapped Master KEK is not a 64-hex-char key — refusing to boot"
    );
  }
  env.AEGIS_MASTER_KEK = kekHex.trim();
  return cfg.provider;
}
