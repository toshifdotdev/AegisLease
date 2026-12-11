import crypto from "node:crypto";
import { z } from "zod";
import { IDENTIFIER_REGEX, ROLE_NAME_REGEX } from "./pg-ops";

/**
 * Wire protocol between the AegisLease API and a connector. See
 * docs/decisions/0002-connector-protocol.md. Bump the version for any change a
 * connector must understand; the API refuses connectors below its minimum.
 */
export const CONNECTOR_PROTOCOL_VERSION = 1;
/** Signed requests and job deadlines are judged on the API's clock, within this window. */
export const REQUEST_WINDOW_MS = 60_000;
export const ENROLLMENT_TOKEN_PREFIX = "agl_cn_";
/** Database names in the connector's config. Only this key, never a host, leaves the customer network. */
export const DATABASE_KEY_REGEX = /^[a-z0-9][a-z0-9_-]{0,62}$/;

const ident = z.string().max(63).regex(IDENTIFIER_REGEX);
const role = z.string().regex(ROLE_NAME_REGEX);
const marker = z.string().max(200).regex(/^aegislease:v1:[0-9a-f-]{36}:[0-9a-f-]{36}$/).nullable();
const isoDate = z.string().datetime();

export const JobOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("describe") }).strict(),
  z.object({ op: z.literal("check_roles"), roleNames: z.array(ident).min(1).max(50) }).strict(),
  z.object({
    op: z.literal("provision"), roleName: role, password: z.string().regex(/^[A-Za-z0-9_-]{32}$/),
    scope: z.enum(["READ_ONLY", "READ_WRITE"]), expiresAt: isoDate, defaultSchema: ident,
    ownershipMarker: marker, grantRole: ident.nullable(),
  }).strict(),
  z.object({ op: z.literal("revoke"), roleName: role, defaultSchema: ident, ownershipMarker: marker }).strict(),
  z.object({ op: z.literal("extend"), roleName: role, newExpiresAt: isoDate, ownershipMarker: marker }).strict(),
  z.object({ op: z.literal("inventory"), targetId: z.string().uuid() }).strict(),
  z.object({
    op: z.literal("query"), username: role, password: z.string().regex(/^[A-Za-z0-9_-]{32}$/),
    sql: z.string().min(1).max(20_000), maxRows: z.number().int().min(1).max(1000),
  }).strict(),
]);
export type JobOp = z.infer<typeof JobOpSchema>;

export const JobSchema = z.object({
  v: z.literal(CONNECTOR_PROTOCOL_VERSION),
  id: z.string().uuid(),
  connectorId: z.string().uuid(),
  database: z.string().regex(DATABASE_KEY_REGEX),
  issuedAt: z.number().int(),
  notAfter: z.number().int(),
  op: JobOpSchema,
}).strict();
export type Job = z.infer<typeof JobSchema>;

export const SignedJobSchema = z.object({ job: z.unknown(), keyId: z.string(), signature: z.string() });
export type SignedJob = z.infer<typeof SignedJobSchema>;

export const JobResultSchema = z.discriminatedUnion("ok", [
  z.object({ jobId: z.string().uuid(), ok: z.literal(true), value: z.unknown() }),
  z.object({
    jobId: z.string().uuid(), ok: z.literal(false),
    code: z.string().max(64).regex(/^[A-Z0-9_]+$/), message: z.string().max(2000),
    /** PostgreSQL SQLSTATE when the database itself refused. */
    sqlState: z.string().max(5).optional(),
  }),
]);
export type JobResult = z.infer<typeof JobResultSchema>;

export const AdvertisedDatabaseSchema = z.object({
  key: z.string().regex(DATABASE_KEY_REGEX),
  /** Where lease holders connect, without credentials: postgresql://host:port/db?sslmode=… */
  clientUrl: z.string().max(500),
});
export type AdvertisedDatabase = z.infer<typeof AdvertisedDatabaseSchema>;

export const PollBodySchema = z.object({
  protocolVersion: z.number().int(),
  version: z.string().max(40),
  databases: z.array(AdvertisedDatabaseSchema).max(50),
});

/** Stable JSON: sorted keys, no whitespace. What both sides sign and verify. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** Raw 32-byte Ed25519 public key, base64. */
export function exportPublicKey(key: crypto.KeyObject): string {
  const pub = key.type === "public" ? key : crypto.createPublicKey(key);
  const spki = pub.export({ format: "der", type: "spki" });
  return Buffer.from(spki.subarray(spki.length - 32)).toString("base64");
}

export function importPublicKey(raw: string): crypto.KeyObject {
  const bytes = Buffer.from(raw, "base64");
  if (bytes.length !== 32) throw new Error("An Ed25519 public key is 32 bytes");
  return crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, bytes]), format: "der", type: "spki" });
}

export const keyIdOf = (publicKeyRaw: string) =>
  crypto.createHash("sha256").update(Buffer.from(publicKeyRaw, "base64")).digest("hex").slice(0, 16);

export function signJob(job: Job, privateKey: crypto.KeyObject, keyId: string): SignedJob {
  return { job, keyId, signature: crypto.sign(null, Buffer.from(canonicalJson(job)), privateKey).toString("base64") };
}

/** Returns the job only when the signature, shape, addressee and deadline all check out. */
export function verifyJob(signed: SignedJob, apiKey: crypto.KeyObject, apiKeyId: string, connectorId: string, now: number):
  { ok: true; job: Job } | { ok: false; reason: string } {
  if (signed.keyId !== apiKeyId) return { ok: false, reason: "signed with an unknown key" };
  let valid = false;
  try {
    valid = crypto.verify(null, Buffer.from(canonicalJson(signed.job)), apiKey, Buffer.from(signed.signature, "base64"));
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: "bad signature" };
  const parsed = JobSchema.safeParse(signed.job);
  if (!parsed.success) return { ok: false, reason: "unexpected job shape" };
  const job = parsed.data;
  if (job.connectorId !== connectorId) return { ok: false, reason: "addressed to another connector" };
  if (job.notAfter < now) return { ok: false, reason: "deadline passed" };
  if (job.issuedAt > now + REQUEST_WINDOW_MS) return { ok: false, reason: "issued in the future" };
  return { ok: true, job };
}

/** What a connector signs for each API request. The body hash binds the payload. */
export function requestSigningInput(method: string, path: string, timestamp: string, nonce: string, body: string) {
  const bodyHash = crypto.createHash("sha256").update(body).digest("hex");
  return Buffer.from(`aegislease-connector-request/v1\n${method.toUpperCase()}\n${path}\n${timestamp}\n${nonce}\n${bodyHash}`);
}
