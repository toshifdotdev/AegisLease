import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  currentSigningKey,
  publicKeys,
  receiptDocument,
  signReceipt,
  signingKeyFromSeed,
  verifyReceiptDocument,
  type ReceiptBody,
} from "../src/modules/leases/revocation-receipt";
import { canonicalJsonStringify } from "../src/utils/canonical-json";

// Pure unit tests: no database, Redis or network.
const KEK = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const body = (): ReceiptBody => ({
  type: "aegislease.revocation-receipt", version: 1, receiptId: "rcpt_test", issuedAt: "2026-12-17T10:00:05.000Z",
  organization: { id: "org_1", name: "Kestrel Systems" }, project: { id: "prj_1", name: "payments-core" }, environment: "prod",
  lease: { id: "lease_1", holder: "amara@kestrel.systems", agent: null, access: "READ_ONLY", grantedRole: null, roleName: "lease_abc",
    issuedAt: "2026-12-17T09:00:00.000Z", scheduledEnd: "2026-12-17T10:00:00.000Z" },
  database: { targetId: "tgt_1", name: "payments-prod-replica", databaseName: "payments", serverVersion: "16.4", systemIdentifier: "7312345678901234567" },
  revocation: { outcome: "expired", reason: "ttl_expired", requestedBy: "system:bullmq-reaper", requestedAt: "2026-12-17T10:00:00.000Z",
    confirmedAt: "2026-12-17T10:00:05.000Z", secondsToConfirm: 5, loginDisabledFirst: true, sessionsEnded: 2, sessionsRemaining: 0,
    roleRemoved: true, roleAbsentAtCheck: true, objectsKeptAndReassigned: 0 },
  scope: "test",
});

const envWith = (extra: Record<string, string> = {}) => ({ AEGIS_MASTER_KEK: KEK, ...extra }) as NodeJS.ProcessEnv;

describe("revocation receipt signing", () => {
  it("signs and verifies, regardless of key order in the JSON", () => {
    const key = currentSigningKey(envWith());
    const signed = signReceipt(body(), key);
    const doc = receiptDocument({ body: body(), ...signed });
    const keys = publicKeys(envWith());
    expect(verifyReceiptDocument(doc, keys)).toEqual({ valid: true, keyId: key.keyId, receiptId: "rcpt_test" });

    // Re-serialised with keys in another order, e.g. by a JSON viewer: still valid.
    const reversed = JSON.parse(JSON.stringify(doc, (_k, v) => (v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).reverse()) : v)));
    expect(verifyReceiptDocument(reversed, keys).valid).toBe(true);
  });

  it("detects any edit, an unknown key and a malformed document", () => {
    const key = currentSigningKey(envWith());
    const doc = receiptDocument({ body: body(), ...signReceipt(body(), key) });
    const keys = publicKeys(envWith());
    const edited = structuredClone(doc) as { receipt: ReceiptBody };
    edited.receipt.revocation.sessionsEnded = 0;
    expect(verifyReceiptDocument(edited, keys)).toMatchObject({ valid: false, reason: "BAD_SIGNATURE" });
    const other = signingKeyFromSeed(crypto.randomBytes(32));
    expect(verifyReceiptDocument(receiptDocument({ body: body(), ...signReceipt(body(), other) }), keys)).toMatchObject({ valid: false, reason: "UNKNOWN_KEY" });
    expect(verifyReceiptDocument({ receipt: body() }, keys)).toMatchObject({ valid: false, reason: "MALFORMED" });
  });

  it("verifies with nothing but the published PEM and Node's crypto", () => {
    const key = currentSigningKey(envWith());
    const { signature } = signReceipt(body(), key);
    const pem = publicKeys(envWith()).find((k) => k.keyId === key.keyId)!.pem;
    expect(crypto.verify(null, Buffer.from(canonicalJsonStringify(body())), crypto.createPublicKey(pem), Buffer.from(signature, "base64"))).toBe(true);
  });

  it("derives a stable key from the Master KEK, and prefers a configured key", () => {
    expect(currentSigningKey(envWith()).keyId).toBe(currentSigningKey(envWith()).keyId);
    expect(currentSigningKey(envWith()).keyId).not.toBe(currentSigningKey(envWith({ AEGIS_MASTER_KEK: "f".repeat(64) })).keyId);
    const seed = crypto.randomBytes(32);
    expect(currentSigningKey(envWith({ AEGIS_RECEIPT_SIGNING_KEY: seed.toString("base64") })).keyId).toBe(signingKeyFromSeed(seed).keyId);
  });

  it("keeps old receipts valid after the key changes, when the old public key is listed", () => {
    const oldKey = signingKeyFromSeed(crypto.randomBytes(32));
    const doc = receiptDocument({ body: body(), ...signReceipt(body(), oldKey) });
    const after = envWith({ AEGIS_RECEIPT_SIGNING_KEY: crypto.randomBytes(32).toString("base64") });
    expect(verifyReceiptDocument(doc, publicKeys(after)).valid).toBe(false);
    const listed = envWith({ AEGIS_RECEIPT_SIGNING_KEY: after.AEGIS_RECEIPT_SIGNING_KEY!, AEGIS_RECEIPT_PREVIOUS_PUBLIC_KEYS: oldKey.publicKeyRaw.toString("base64") });
    expect(verifyReceiptDocument(doc, publicKeys(listed)).valid).toBe(true);
    expect(publicKeys(listed).filter((k) => k.current)).toHaveLength(1);
  });
});
