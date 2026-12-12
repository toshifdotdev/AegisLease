import crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resolveMasterKekFromEnv,
  wrapMasterKek,
  readKmsConfig,
  signSigV4,
} from "../src/modules/crypto/kms";

const KEK_HEX = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6a7b8c9d0e1f2a3b4c5d6a7b8c9d0e1f2";

describe("KMS-wrapped Master KEK (auto-unseal)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("returns null when no KMS provider is configured (env-var mode)", async () => {
    vi.stubEnv("AEGIS_KMS_PROVIDER", "");
    vi.stubEnv("AEGIS_MASTER_KEK_ENVELOPE", "");
    expect(readKmsConfig(process.env)).toBeNull();
    await expect(resolveMasterKekFromEnv(process.env, fetch)).resolves.toBeNull();
  });

  it("rejects a partial KMS configuration before trying a fallback key", () => {
    expect(() => readKmsConfig({ AEGIS_KMS_PROVIDER: "vault" })).toThrow(/both/);
    expect(() => readKmsConfig({ AEGIS_MASTER_KEK_ENVELOPE: "example" })).toThrow(/both/);
    expect(readKmsConfig({ AEGIS_KMS_PROVIDER: "aws", AEGIS_KMS_AWS_REGION: "us-east-1" }, "wrap")?.provider).toBe("aws");
  });

  it("unwraps the KEK from Vault Transit and injects it into process.env", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: {
              plaintext: Buffer.from(KEK_HEX, "utf8").toString("base64"),
            },
          }),
          { status: 200 }
        )
      )
    );

    const env: Record<string, string> = {
      AEGIS_KMS_PROVIDER: "vault",
      AEGIS_MASTER_KEK_ENVELOPE: "vault:v1:abc123",
      AEGIS_KMS_VAULT_ADDR: "https://vault.internal:8200",
      AEGIS_KMS_VAULT_TOKEN: "hvs-token",
      AEGIS_KMS_VAULT_KEY: "aegis-master-kek",
    };

    const provider = await resolveMasterKekFromEnv(env as NodeJS.ProcessEnv);
    expect(provider).toBe("vault");
    expect(env.AEGIS_MASTER_KEK).toBe(KEK_HEX);

    // The Vault call was authenticated and targeted the right key.
    const call = vi.mocked(fetch).mock.calls[0]!;
    const [url, init] = call as [string, RequestInit];
    expect(url).toBe(
      "https://vault.internal:8200/v1/transit/decrypt/aegis-master-kek"
    );
    expect((init.headers as Record<string, string>)["X-Vault-Token"]).toBe(
      "hvs-token"
    );
  });

  it("unwraps the KEK from AWS KMS with a properly SigV4-signed request", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
        return new Response(
          JSON.stringify({
            Plaintext: Buffer.from(KEK_HEX, "utf8").toString("base64"),
          }),
          { status: 200 }
        );
      })
    );

    const env: Record<string, string> = {
      AEGIS_KMS_PROVIDER: "aws",
      AEGIS_MASTER_KEK_ENVELOPE: Buffer.from("kms-ciphertext-blob").toString(
        "base64"
      ),
      AEGIS_KMS_AWS_REGION: "us-east-1",
      AWS_ACCESS_KEY_ID: "AKIDTEST",
      AWS_SECRET_ACCESS_KEY: "secret",
    };

    // awsKmsPost reads the REAL process.env for credentials — stub them.
    const savedAws = {
      id: process.env.AWS_ACCESS_KEY_ID,
      secret: process.env.AWS_SECRET_ACCESS_KEY,
      token: process.env.AWS_SESSION_TOKEN,
    };
    process.env.AWS_ACCESS_KEY_ID = "AKIDTEST";
    process.env.AWS_SECRET_ACCESS_KEY = "secret";
    delete process.env.AWS_SESSION_TOKEN;

    let provider: "aws" | "vault" | null = null;
    try {
      provider = await resolveMasterKekFromEnv(env as NodeJS.ProcessEnv);
    } finally {
      if (savedAws.id === undefined) delete process.env.AWS_ACCESS_KEY_ID;
      else process.env.AWS_ACCESS_KEY_ID = savedAws.id;
      if (savedAws.secret === undefined) delete process.env.AWS_SECRET_ACCESS_KEY;
      else process.env.AWS_SECRET_ACCESS_KEY = savedAws.secret;
      if (savedAws.token === undefined) delete process.env.AWS_SESSION_TOKEN;
      else process.env.AWS_SESSION_TOKEN = savedAws.token;
    }
    expect(provider).toBe("aws");
    expect(env.AEGIS_MASTER_KEK).toBe(KEK_HEX);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://kms.us-east-1.amazonaws.com/");
    expect(calls[0]!.headers["x-amz-target"]).toBe("TrentService.Decrypt");
    expect(calls[0]!.headers.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDTEST\/\d{8}\/us-east-1\/kms\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-target, Signature=[0-9a-f]{64}$/
    );
  });

  it("wraps the KEK back into an envelope (operator flow)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ data: { ciphertext: "vault:v1:wrapped-ok" } }),
          { status: 200 }
        )
      )
    );

    const cfg = {
      provider: "vault" as const,
      envelope: "vault:v1:old",
      awsRegion: "",
      vaultAddr: "https://vault.internal:8200",
      vaultToken: "hvs-token",
      vaultKey: "aegis-master-kek",
    };
    const envelope = await wrapMasterKek(KEK_HEX, cfg);
    expect(envelope).toBe("vault:v1:wrapped-ok");
  });

  it("refuses to boot when the unwrapped value is not a 64-hex KEK", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ data: { plaintext: "garbage" } }), {
          status: 200,
        })
      )
    );
    const env: Record<string, string> = {
      AEGIS_KMS_PROVIDER: "vault",
      AEGIS_MASTER_KEK_ENVELOPE: "vault:v1:broken",
      AEGIS_KMS_VAULT_ADDR: "https://vault.internal:8200",
      AEGIS_KMS_VAULT_TOKEN: "hvs-token",
    };
    await expect(resolveMasterKekFromEnv(env as NodeJS.ProcessEnv)).rejects.toThrow(
      /not a 64-hex-char key/
    );
  });

  it("signs SigV4 with the documented canonical request shape", () => {
    const signature = signSigV4({
      method: "POST",
      url: "https://kms.us-east-1.amazonaws.com/",
      headers: {
        "content-type": "application/x-amz-json-1.1",
        "x-amz-target": "TrentService.Decrypt",
      },
      body: "{}",
      accessKeyId: "AKIDTEST",
      secretAccessKey: "secret",
      region: "us-east-1",
      service: "kms",
      amzDate: "20261129T000000Z",
    });
    expect(signature).toContain("Credential=AKIDTEST/20261129/us-east-1/kms/aws4_request");
    expect(signature).toContain(
      "SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-target"
    );
    expect(signature).toMatch(/Signature=[0-9a-f]{64}$/);
  });
});
