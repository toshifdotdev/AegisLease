import crypto from "node:crypto";
import { env } from "../../config/env";
import { canonicalJsonStringify } from "../../utils/canonical-json";

/**
 * Revocation receipts: a signed statement, per database lease, that the
 * target database itself confirmed the lease's login and sessions are gone.
 *
 * The signature is Ed25519 over the canonical JSON of `receipt` (keys sorted
 * at every level, no whitespace), so anyone can check a receipt offline with
 * the public key from GET /api/revocation-receipts/keys. Each receipt is also
 * recorded in the workspace's hash-chained audit log
 * (REVOCATION_RECEIPT_ISSUED, carrying the body's SHA-256), so a receipt can't
 * be dropped or swapped later without breaking the chain.
 *
 * Signing key: AEGIS_RECEIPT_SIGNING_KEY (a base64 32-byte Ed25519 seed). When
 * unset, a key is derived from the Master KEK with HKDF, so every deployment
 * signs out of the box. After changing the key, list the old public keys in
 * AEGIS_RECEIPT_PREVIOUS_PUBLIC_KEYS (comma-separated base64) so older
 * receipts still verify.
 */

export const RECEIPT_VERSION = 1;
export const RECEIPT_SCOPE_NOTE =
  "This confirms what the connector role could see on the database server named here: the lease's role is gone from pg_roles " +
  "and no session for it, or for any role that no longer exists, is left in pg_stat_activity. Read replicas, and connection " +
  "poolers such as PgBouncer that keep their own server connections, are outside this check.";

export interface ReceiptBody {
  type: "aegislease.revocation-receipt";
  version: number;
  receiptId: string;
  issuedAt: string;
  organization: { id: string; name: string };
  project: { id: string; name: string };
  environment: string;
  lease: {
    id: string;
    holder: string;
    agent: string | null;
    access: string;
    grantedRole: string | null;
    roleName: string;
    issuedAt: string;
    scheduledEnd: string;
  };
  database: {
    targetId: string;
    name: string;
    databaseName: string | null;
    serverVersion: string | null;
    systemIdentifier: string | null;
  };
  revocation: {
    outcome: "revoked" | "expired";
    reason: string;
    requestedBy: string;
    requestedAt: string;
    confirmedAt: string;
    /** Seconds between the request and the database's confirmation (includes retries). */
    secondsToConfirm: number;
    loginDisabledFirst: boolean;
    sessionsEnded: number;
    sessionsRemaining: 0;
    roleRemoved: boolean;
    roleAbsentAtCheck: true;
    objectsKeptAndReassigned: number;
  };
  scope: string;
}

export interface SigningKey {
  keyId: string;
  privateKey: crypto.KeyObject;
  publicKeyRaw: Buffer;
}

// PKCS#8 wrapper for a raw 32-byte Ed25519 seed (RFC 8410).
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
// SubjectPublicKeyInfo wrapper for a raw 32-byte Ed25519 public key.
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export const keyIdOf = (publicKeyRaw: Buffer) => crypto.createHash("sha256").update(publicKeyRaw).digest("hex").slice(0, 16);

export function signingKeyFromSeed(seed: Buffer): SigningKey {
  if (seed.length !== 32) throw new Error("A receipt signing key must be 32 bytes");
  const privateKey = crypto.createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]), format: "der", type: "pkcs8" });
  const spki = crypto.createPublicKey(privateKey).export({ format: "der", type: "spki" });
  const publicKeyRaw = Buffer.from(spki.subarray(spki.length - 32));
  return { keyId: keyIdOf(publicKeyRaw), privateKey, publicKeyRaw };
}

let cached: { seedHex: string; key: SigningKey } | null = null;

/** The key new receipts are signed with. */
export function currentSigningKey(source: NodeJS.ProcessEnv = process.env): SigningKey {
  const configured = source.AEGIS_RECEIPT_SIGNING_KEY?.trim();
  const seed = configured
    ? Buffer.from(configured, "base64")
    : Buffer.from(crypto.hkdfSync("sha256", Buffer.from(source.AEGIS_MASTER_KEK ?? env.AEGIS_MASTER_KEK, "hex"),
        "aegislease", "revocation-receipt-signing/v1", 32));
  const seedHex = seed.toString("hex");
  if (cached?.seedHex !== seedHex) cached = { seedHex, key: signingKeyFromSeed(seed) };
  return cached.key;
}

export interface PublicKeyInfo { keyId: string; alg: "Ed25519"; publicKey: string; pem: string; current: boolean }

const pemOf = (raw: Buffer) =>
  crypto.createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: "der", type: "spki" }).export({ format: "pem", type: "spki" }).toString();

/** Every public key a receipt from this deployment may be signed with. */
export function publicKeys(source: NodeJS.ProcessEnv = process.env): PublicKeyInfo[] {
  const current = currentSigningKey(source);
  const previous = (source.AEGIS_RECEIPT_PREVIOUS_PUBLIC_KEYS ?? "").split(",").map((s) => s.trim()).filter(Boolean)
    .map((b64) => Buffer.from(b64, "base64")).filter((raw) => raw.length === 32);
  const all = [current.publicKeyRaw, ...previous];
  const seen = new Set<string>();
  return all.flatMap((raw, i) => {
    const keyId = keyIdOf(raw);
    if (seen.has(keyId)) return [];
    seen.add(keyId);
    return [{ keyId, alg: "Ed25519" as const, publicKey: raw.toString("base64"), pem: pemOf(raw), current: i === 0 }];
  });
}

export const receiptBytes = (body: unknown) => Buffer.from(canonicalJsonStringify(body), "utf8");
export const receiptSha256 = (body: unknown) => crypto.createHash("sha256").update(receiptBytes(body)).digest("hex");

export function signReceipt(body: ReceiptBody, key: SigningKey = currentSigningKey()) {
  const signature = crypto.sign(null, receiptBytes(body), key.privateKey).toString("base64");
  return { signature, keyId: key.keyId, bodySha256: receiptSha256(body) };
}

/** The document people download: the body, its signature, and how to check it. */
export function receiptDocument(row: { body: unknown; signature: string; keyId: string; bodySha256: string }) {
  return {
    receipt: row.body,
    signature: { alg: "Ed25519", keyId: row.keyId, value: row.signature },
    sha256: row.bodySha256,
    howToVerify:
      "The signature is Ed25519 over the `receipt` object serialised as JSON with keys sorted at every level and no whitespace. " +
      "Public keys: GET /api/revocation-receipts/keys. The receipt's SHA-256 is also recorded in the workspace audit log as REVOCATION_RECEIPT_ISSUED.",
  };
}

export type ReceiptCheck =
  | { valid: true; keyId: string; receiptId: string }
  | { valid: false; reason: "MALFORMED" | "UNKNOWN_KEY" | "BAD_SIGNATURE"; keyId?: string; receiptId?: string };

/** Checks a downloaded receipt document against this deployment's public keys. */
export function verifyReceiptDocument(doc: unknown, keys: PublicKeyInfo[] = publicKeys()): ReceiptCheck {
  const d = doc as { receipt?: unknown; signature?: { alg?: unknown; keyId?: unknown; value?: unknown } } | null;
  const receipt = d?.receipt as Partial<ReceiptBody> | undefined;
  const sig = d?.signature;
  if (!receipt || typeof receipt !== "object" || !sig || sig.alg !== "Ed25519" || typeof sig.keyId !== "string" || typeof sig.value !== "string") {
    return { valid: false, reason: "MALFORMED" };
  }
  const receiptId = typeof receipt.receiptId === "string" ? receipt.receiptId : undefined;
  const key = keys.find((k) => k.keyId === sig.keyId);
  if (!key) return { valid: false, reason: "UNKNOWN_KEY", keyId: sig.keyId, receiptId };
  const publicKey = crypto.createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(key.publicKey, "base64")]), format: "der", type: "spki" });
  let ok = false;
  try {
    ok = crypto.verify(null, receiptBytes(receipt), publicKey, Buffer.from(sig.value, "base64"));
  } catch {
    ok = false;
  }
  return ok && receiptId ? { valid: true, keyId: key.keyId, receiptId } : { valid: false, reason: "BAD_SIGNATURE", keyId: key.keyId, receiptId };
}
