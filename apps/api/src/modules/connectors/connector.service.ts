import crypto from "node:crypto";
import type { DatabaseConnector, Prisma } from "@prisma/client";
import {
  CONNECTOR_PROTOCOL_VERSION, ENROLLMENT_TOKEN_PREFIX, importPublicKey, JobResultSchema, PollBodySchema,
  REQUEST_WINDOW_MS, requestSigningInput, type AdvertisedDatabase,
} from "@aegislease/connector";
import type { CreateDatabaseConnectorInput } from "@aegislease/shared";
import type { Request } from "express";
import { z } from "zod";
import { prisma } from "../../config/prisma";
import { blockingConnection, redis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { log } from "../../utils/logger";
import { recordAuditEvent } from "../audit/audit.service";
import { assertOrgRole, assertServiceTokenScope, type AuthenticatedPrincipal } from "../auth/auth.middleware";
import { sha256Hex } from "../auth/crypto-auth";
import { connectorSigningKey, isConnectorOnline, ownerKey, queueKey, resultKey } from "./connector-dispatch";

/** Connectors older than this protocol are refused with 426. */
export const MIN_CONNECTOR_PROTOCOL = 1;
const ENROLLMENT_TTL_MS = 24 * 3600_000;
const POLL_SECONDS = 20;
const MAX_JOBS_PER_POLL = 10;

const view = (c: DatabaseConnector & { targets?: Array<{ id: string; name: string; connectorDatabase: string | null }> }) => ({
  id: c.id, name: c.name, projectId: c.projectId,
  status: c.revokedAt ? "REVOKED" : !c.enrolledAt ? "AWAITING_ENROLLMENT" : isConnectorOnline(c) ? "ONLINE" : "OFFLINE",
  enrolledAt: c.enrolledAt, lastSeenAt: c.lastSeenAt, version: c.version, keyRotatedAt: c.keyRotatedAt,
  enrollmentExpiresAt: c.enrolledAt ? null : c.enrollmentExpiresAt,
  databases: c.databases as AdvertisedDatabase[], createdAt: c.createdAt, revokedAt: c.revokedAt,
  ...(c.targets && { targets: c.targets }),
});

async function projectFor(principal: AuthenticatedPrincipal, projectId: string, role: "READER" | "ADMIN") {
  assertServiceTokenScope(principal, projectId, undefined, { isMutation: role === "ADMIN" });
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new HttpError(404, "Project not found", "NOT_FOUND");
  await assertOrgRole(principal, project.organizationId, role);
  return project;
}

/** Creates a connector and returns its one-time enrollment token. The token is shown once. */
export async function createConnector(principal: AuthenticatedPrincipal, projectId: string, input: CreateDatabaseConnectorInput) {
  if (principal.authType === "SERVICE_TOKEN") throw new HttpError(403, "Service tokens cannot add connectors", "FORBIDDEN");
  const project = await projectFor(principal, projectId, "ADMIN");
  const token = `${ENROLLMENT_TOKEN_PREFIX}${crypto.randomBytes(32).toString("base64url")}`;
  const connector = await prisma.$transaction(async (tx) => {
    const exists = await tx.databaseConnector.findUnique({ where: { projectId_name: { projectId, name: input.name } } });
    if (exists) throw new HttpError(409, `A connector named ${input.name} already exists`, "CONNECTOR_EXISTS");
    const row = await tx.databaseConnector.create({ data: {
      organizationId: project.organizationId, projectId, name: input.name, createdByUserId: principal.userId,
      enrollmentTokenHash: sha256Hex(token), enrollmentExpiresAt: new Date(Date.now() + ENROLLMENT_TTL_MS),
    } });
    await recordAuditEvent({
      organizationId: project.organizationId, projectId, actor: principal.email,
      action: "CONNECTOR_CREATED", targetId: row.id, metadata: { name: row.name },
    }, tx);
    return row;
  });
  return { connector: view(connector), enrollmentToken: token };
}

export async function listConnectors(principal: AuthenticatedPrincipal, projectId: string) {
  await projectFor(principal, projectId, "READER");
  const rows = await prisma.databaseConnector.findMany({
    where: { projectId, revokedAt: null }, orderBy: { createdAt: "asc" },
    include: { targets: { select: { id: true, name: true, connectorDatabase: true } } },
  });
  return { connectors: rows.map(view), serverTime: new Date().toISOString() };
}

/** Removes a connector. Refused while databases still depend on it for revocation. */
export async function revokeConnector(principal: AuthenticatedPrincipal, projectId: string, connectorId: string) {
  if (principal.authType === "SERVICE_TOKEN") throw new HttpError(403, "Service tokens cannot remove connectors", "FORBIDDEN");
  const project = await projectFor(principal, projectId, "ADMIN");
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "DatabaseConnector" WHERE id = ${connectorId} FOR UPDATE`;
    const connector = await tx.databaseConnector.findFirst({ where: { id: connectorId, projectId, revokedAt: null } });
    if (!connector) throw new HttpError(404, "Connector not found", "NOT_FOUND");
    const inUse = await tx.databaseTarget.count({ where: { connectorId } });
    if (inUse) {
      throw new HttpError(409, "Disconnect this connector's databases first. Their leases still need it to be revoked.", "CONNECTOR_IN_USE");
    }
    await tx.databaseConnector.update({ where: { id: connectorId }, data: { revokedAt: new Date(), enrollmentTokenHash: null } });
    await recordAuditEvent({
      organizationId: project.organizationId, projectId, actor: principal.email,
      action: "CONNECTOR_REVOKED", targetId: connectorId, metadata: { name: connector.name },
    }, tx);
  });
  await redis.del(queueKey(connectorId)).catch(() => undefined);
  return { id: connectorId, status: "REVOKED" };
}

// ── Connector-facing endpoints ─────────────────────────────────────────────

const EnrollSchema = z.object({
  token: z.string().startsWith(ENROLLMENT_TOKEN_PREFIX).max(100),
  publicKey: z.string().max(100),
  protocolVersion: z.number().int(),
  version: z.string().max(40),
  databases: PollBodySchema.shape.databases,
});

function requireProtocol(version: number) {
  if (version < MIN_CONNECTOR_PROTOCOL) {
    throw new HttpError(426, `Upgrade the connector: this API needs protocol ${MIN_CONNECTOR_PROTOCOL} or later`, "CONNECTOR_UPGRADE_REQUIRED");
  }
}

const advertised = (databases: AdvertisedDatabase[]) => databases.map((d) => {
  const url = new URL(d.clientUrl);
  // A client URL that carried a credential would put it in AegisLease's database.
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.username || url.password) {
    throw new HttpError(400, `Database ${d.key} must be advertised without credentials`, "VALIDATION_ERROR");
  }
  return { key: d.key, clientUrl: url.toString() };
}) as unknown as Prisma.InputJsonValue;

/** Exchanges a one-time token for the connector's own public key. */
export async function enrollConnector(body: unknown) {
  const input = EnrollSchema.parse(body);
  requireProtocol(input.protocolVersion);
  importPublicKey(input.publicKey);
  const databases = advertised(input.databases);
  const connector = await prisma.$transaction(async (tx) => {
    const row = await tx.databaseConnector.findUnique({ where: { enrollmentTokenHash: sha256Hex(input.token) } });
    if (!row || row.revokedAt || row.enrolledAt || !row.enrollmentExpiresAt || row.enrollmentExpiresAt < new Date()) {
      throw new HttpError(401, "This enrollment token is invalid, used or expired", "CONNECTOR_TOKEN_INVALID");
    }
    // Consume the token in the same statement that checks it, so it works once.
    const claimed = await tx.databaseConnector.updateMany({
      where: { id: row.id, enrollmentTokenHash: row.enrollmentTokenHash, enrolledAt: null },
      data: { enrollmentTokenHash: null, publicKey: input.publicKey, enrolledAt: new Date(), keyRotatedAt: new Date(),
        lastSeenAt: new Date(), version: input.version, databases },
    });
    if (!claimed.count) throw new HttpError(401, "This enrollment token is invalid, used or expired", "CONNECTOR_TOKEN_INVALID");
    await recordAuditEvent({
      organizationId: row.organizationId, projectId: row.projectId, actor: `connector:${row.name}`,
      action: "CONNECTOR_ENROLLED", targetId: row.id,
      metadata: { version: input.version, databases: input.databases.map((d) => d.key) },
    }, tx);
    return row;
  });
  const key = connectorSigningKey();
  return { connectorId: connector.id, apiPublicKey: key.publicKey, apiKeyId: key.keyId, serverTime: new Date().toISOString() };
}

const SignedHeadersSchema = z.object({
  "x-aegis-connector": z.string().uuid(),
  "x-aegis-timestamp": z.string().regex(/^\d{10,16}$/),
  "x-aegis-nonce": z.string().regex(/^[0-9a-f]{32}$/),
  "x-aegis-signature": z.string().max(200),
});

/**
 * Checks a connector's signed request: known and active connector, fresh
 * timestamp, unused nonce, and an Ed25519 signature over method, path and body.
 */
export async function authenticateConnector(req: Request & { body: Buffer }): Promise<DatabaseConnector> {
  const parsed = SignedHeadersSchema.safeParse(req.headers);
  if (!parsed.success) throw new HttpError(401, "Missing or malformed connector signature", "CONNECTOR_UNAUTHENTICATED");
  const h = parsed.data;
  const connector = await prisma.databaseConnector.findUnique({ where: { id: h["x-aegis-connector"] } });
  if (!connector?.publicKey) throw new HttpError(401, "Unknown connector", "CONNECTOR_UNAUTHENTICATED");
  if (connector.revokedAt) throw new HttpError(401, "This connector was removed", "CONNECTOR_REVOKED");
  if (Math.abs(Date.now() - Number(h["x-aegis-timestamp"])) > REQUEST_WINDOW_MS) {
    throw new HttpError(401, "The connector's clock is off; it adjusts from serverTime and retries", "CONNECTOR_CLOCK_SKEW");
  }
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  const signed = requestSigningInput(req.method, req.baseUrl + req.path, h["x-aegis-timestamp"], h["x-aegis-nonce"], raw);
  let valid = false;
  try {
    valid = crypto.verify(null, signed, importPublicKey(connector.publicKey), Buffer.from(h["x-aegis-signature"], "base64"));
  } catch {
    valid = false;
  }
  if (!valid) throw new HttpError(401, "Bad connector signature", "CONNECTOR_UNAUTHENTICATED");
  // A captured request can't be replayed inside the window.
  const fresh = await redis.set(`aegis:connector:nonce:${connector.id}:${h["x-aegis-nonce"]}`, "1", "PX", REQUEST_WINDOW_MS * 2, "NX");
  if (fresh !== "OK") throw new HttpError(401, "Replayed connector request", "CONNECTOR_UNAUTHENTICATED");
  return connector;
}

export function parseJsonBody(req: Request & { body: Buffer }): unknown {
  try {
    return JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "{}");
  } catch {
    throw new HttpError(400, "Body must be JSON", "VALIDATION_ERROR");
  }
}

/** Long-poll: waits up to 20 s for signed jobs. Also records that the connector is alive. */
export async function pollConnectorJobs(connector: DatabaseConnector, body: unknown, onReconnect: (id: string) => void, signal?: AbortSignal) {
  const input = PollBodySchema.parse(body);
  requireProtocol(input.protocolVersion);
  const wasOnline = isConnectorOnline(connector);
  await prisma.databaseConnector.update({ where: { id: connector.id }, data: {
    lastSeenAt: new Date(), version: input.version, databases: advertised(input.databases),
  } });
  // Revocations queued while it was away are retried first, right away.
  if (!wasOnline) onReconnect(connector.id);

  // Redis gives a job to the longest-waiting BLPOP. A poll whose connector already
  // hung up must stop waiting, or it takes the next job and the job is lost.
  const blocker = blockingConnection();
  const stop = () => blocker.disconnect();
  signal?.addEventListener("abort", stop, { once: true });
  let raw: string[] = [];
  try {
    if (!signal?.aborted) {
      const first = await blocker.blpop(queueKey(connector.id), POLL_SECONDS).catch(() => null);
      if (first) raw = [first[1], ...((await redis.lpop(queueKey(connector.id), MAX_JOBS_PER_POLL - 1)) ?? [])];
    }
  } finally {
    signal?.removeEventListener("abort", stop);
    blocker.disconnect();
  }
  if (raw.length && signal?.aborted) {
    // Taken after the connector left: put them back at the front, in order.
    await redis.lpush(queueKey(connector.id), ...[...raw].reverse());
    raw = [];
  }
  return { jobs: raw.map((j) => JSON.parse(j) as unknown), serverTime: new Date().toISOString() };
}

const ResultsSchema = z.object({ results: z.array(z.unknown()).max(20) });

/** Accepts results only for jobs issued to this connector. The first result for a job wins. */
export async function acceptConnectorResults(connector: DatabaseConnector, body: unknown) {
  const { results } = ResultsSchema.parse(body);
  let accepted = 0;
  for (const item of results) {
    const parsed = JobResultSchema.safeParse(item);
    if (!parsed.success) continue;
    const result = parsed.data;
    // Compare-and-delete: only the connector the job was given to can answer it, once.
    const claimed = await redis.eval(
      "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
      1, ownerKey(result.jobId), connector.id,
    );
    if (claimed !== 1) {
      log("warn", "Ignored a connector result for a job it doesn't hold", { connectorId: connector.id, jobId: result.jobId });
      continue;
    }
    await redis.multi().lpush(resultKey(result.jobId), JSON.stringify(result)).expire(resultKey(result.jobId), 60).exec();
    accepted++;
  }
  return { accepted, serverTime: new Date().toISOString() };
}

export async function rotateConnectorKey(connector: DatabaseConnector, body: unknown) {
  const { publicKey } = z.object({ publicKey: z.string().max(100) }).parse(body);
  importPublicKey(publicKey);
  await prisma.databaseConnector.update({ where: { id: connector.id }, data: { publicKey, keyRotatedAt: new Date() } });
  return { rotated: true, serverTime: new Date().toISOString() };
}

export { CONNECTOR_PROTOCOL_VERSION };
