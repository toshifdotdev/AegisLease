import crypto, { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  advertisedUrl, canonicalJson, CONNECTOR_PROTOCOL_VERSION, exportPublicKey, importPublicKey, keyIdOf,
  signJob, validateConfig, verifyJob, type Job,
} from "@aegislease/connector";

const api = crypto.generateKeyPairSync("ed25519");
const apiPublic = exportPublicKey(api.publicKey);
const apiKeyId = keyIdOf(apiPublic);
const connectorId = randomUUID();
const now = Date.now();
const job = (over: Partial<Job> = {}): Job => ({
  v: CONNECTOR_PROTOCOL_VERSION, id: randomUUID(), connectorId, database: "orders", issuedAt: now, notAfter: now + 20_000,
  op: { op: "revoke", roleName: "lease_0123456789ab", defaultSchema: "public", ownershipMarker: null }, ...over,
});
const verify = (signed: ReturnType<typeof signJob>, at = now) => verifyJob(signed, importPublicKey(apiPublic), apiKeyId, connectorId, at);

describe("connector job verification", () => {
  it("accepts a job signed by the pinned API key", () => {
    expect(verify(signJob(job(), api.privateKey, apiKeyId))).toMatchObject({ ok: true });
  });

  it("refuses another key, edits after signing, other connectors and passed deadlines", () => {
    const other = crypto.generateKeyPairSync("ed25519");
    expect(verify(signJob(job(), other.privateKey, apiKeyId))).toEqual({ ok: false, reason: "bad signature" });
    expect(verify(signJob(job(), api.privateKey, "someone-else"))).toEqual({ ok: false, reason: "signed with an unknown key" });
    const signed = signJob(job(), api.privateKey, apiKeyId);
    const edited = { ...signed, job: { ...(signed.job as Job), op: { op: "revoke", roleName: "lease_ffffffffffff", defaultSchema: "public", ownershipMarker: null } } };
    expect(verify(edited)).toEqual({ ok: false, reason: "bad signature" });
    expect(verify(signJob(job({ connectorId: randomUUID() }), api.privateKey, apiKeyId))).toEqual({ ok: false, reason: "addressed to another connector" });
    expect(verify(signJob(job(), api.privateKey, apiKeyId), now + 30_000)).toEqual({ ok: false, reason: "deadline passed" });
  });

  it("refuses well-signed jobs that don't fit the protocol", () => {
    const bad = (op: unknown) => verify(signJob(job({ op: op as Job["op"] }), api.privateKey, apiKeyId));
    expect(bad({ op: "revoke", roleName: "postgres", defaultSchema: "public", ownershipMarker: null })).toMatchObject({ ok: false });
    expect(bad({ op: "check_roles", roleNames: ["x; DROP ROLE y"] })).toMatchObject({ ok: false });
    expect(bad({ op: "run_sql", sql: "DROP DATABASE orders" })).toMatchObject({ ok: false });
    expect(bad({ op: "query", username: "postgres", password: "a".repeat(32), sql: "SELECT 1", maxRows: 5 })).toMatchObject({ ok: false });
  });

  it("signs the same bytes whatever the key order", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { f: 2, e: 3 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"e":3,"f":2}]},"b":1}');
  });
});

describe("connector config", () => {
  it("advertises where to connect without the admin credentials", () => {
    expect(advertisedUrl({ url: "postgresql://aegis:s3cret@10.0.0.5:5432/orders?sslmode=verify-full&application_name=x" }))
      .toBe("postgresql://10.0.0.5:5432/orders?sslmode=verify-full");
    expect(advertisedUrl({ url: "postgresql://aegis:s3cret@127.0.0.1:5432/orders", clientHost: "orders-db.internal:6432" }))
      .toBe("postgresql://orders-db.internal:6432/orders");
  });

  it("needs HTTPS to a remote API and well-formed database names", () => {
    const base = { statePath: "/tmp/x", databases: { orders: { url: "postgresql://a:b@db/orders" } } };
    expect(() => validateConfig({ ...base, apiUrl: "http://aegis.example.com" })).toThrow(/https/);
    expect(() => validateConfig({ ...base, apiUrl: "https://aegis.example.com", databases: { "Orders DB": { url: "postgresql://a:b@db/orders" } } })).toThrow(/lowercase/);
    expect(() => validateConfig({ ...base, apiUrl: "https://aegis.example.com" })).not.toThrow();
  });
});
