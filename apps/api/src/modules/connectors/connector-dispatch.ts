import crypto from "node:crypto";
import {
  CONNECTOR_PROTOCOL_VERSION, exportPublicKey, JobResultSchema, keyIdOf, signJob, type Job, type JobOp,
} from "@aegislease/connector";
import { env } from "../../config/env";
import { prisma } from "../../config/prisma";
import { blockingConnection, redis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";

/** A connector that polled within this window is online. Polls last up to 20 s. */
export const CONNECTOR_ONLINE_MS = 60_000;
export const queueKey = (connectorId: string) => `aegis:connector:jobs:${connectorId}`;
export const ownerKey = (jobId: string) => `aegis:connector:job:${jobId}`;
export const resultKey = (jobId: string) => `aegis:connector:result:${jobId}`;

const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
let signingKey: { privateKey: crypto.KeyObject; publicKey: string; keyId: string } | undefined;

/**
 * The key the API signs jobs with. Connectors pin its public half at enrollment,
 * so a job written straight into Redis, without this key, is refused.
 * AEGIS_CONNECTOR_SIGNING_KEY (base64 32-byte seed) overrides the HKDF derivation
 * from the Master KEK; set it before rotating the KEK, or connectors must re-enroll.
 */
export function connectorSigningKey() {
  if (signingKey) return signingKey;
  const configured = process.env.AEGIS_CONNECTOR_SIGNING_KEY?.trim();
  const seed = configured
    ? Buffer.from(configured, "base64")
    : Buffer.from(crypto.hkdfSync("sha256", Buffer.from(env.AEGIS_MASTER_KEK, "hex"), "aegislease", "connector-job-signing/v1", 32));
  if (seed.length !== 32) throw new Error("AEGIS_CONNECTOR_SIGNING_KEY must be a base64 32-byte seed");
  const privateKey = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: "der", type: "pkcs8" });
  const publicKey = exportPublicKey(privateKey);
  signingKey = { privateKey, publicKey, keyId: keyIdOf(publicKey) };
  return signingKey;
}

/** The connector ran the job and the database refused, or the job was invalid there. */
export class ConnectorJobError extends Error {
  constructor(readonly code: string, message: string, readonly sqlState?: string) { super(message); }
}

export const isConnectorOnline = (c: { lastSeenAt: Date | null; revokedAt: Date | null }, now = Date.now()) =>
  !c.revokedAt && c.lastSeenAt !== null && now - c.lastSeenAt.getTime() < CONNECTOR_ONLINE_MS;

export interface ConnectorRoute { connectorId: string; connectorDatabase: string }

/**
 * Queues one signed job for a connector and waits for its result. Jobs for one
 * connector run in queue order, so a revoke queued after a provision always runs after it.
 */
export async function runConnectorJob<T>(route: ConnectorRoute, op: JobOp, timeoutMs = 20_000): Promise<T> {
  const connector = await prisma.databaseConnector.findUnique({ where: { id: route.connectorId } });
  if (!connector || connector.revokedAt || !connector.publicKey) {
    throw new HttpError(409, "This database's connector was removed or never enrolled", "CONNECTOR_UNAVAILABLE");
  }
  if (!isConnectorOnline(connector)) {
    throw new HttpError(503, `Connector ${connector.name} is offline. Leases on its databases resume when it reconnects.`, "CONNECTOR_OFFLINE");
  }
  const now = Date.now();
  const job: Job = {
    v: CONNECTOR_PROTOCOL_VERSION, id: crypto.randomUUID(), connectorId: connector.id, database: route.connectorDatabase,
    issuedAt: now, notAfter: now + timeoutMs, op,
  };
  const key = connectorSigningKey();
  const ttl = Math.ceil(timeoutMs / 1000) + 60;
  await redis.multi()
    .set(ownerKey(job.id), connector.id, "EX", ttl)
    .rpush(queueKey(connector.id), JSON.stringify(signJob(job, key.privateKey, key.keyId)))
    .expire(queueKey(connector.id), 300)
    .exec();

  // BLPOP blocks its connection, so it never runs on the shared client.
  const waiter = blockingConnection();
  try {
    const popped = await waiter.blpop(resultKey(job.id), Math.max(1, Math.ceil(timeoutMs / 1000)));
    if (!popped) throw new HttpError(504, `Connector ${connector.name} didn't answer in time`, "CONNECTOR_TIMEOUT");
    const result = JobResultSchema.parse(JSON.parse(popped[1]));
    if (!result.ok) throw new ConnectorJobError(result.code, result.message, result.sqlState);
    return result.value as T;
  } finally {
    waiter.disconnect();
  }
}
