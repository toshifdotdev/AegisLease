import Redis from "ioredis";
import { env } from "./env";

/**
 * The shared client for request work. A command fails after one reconnect attempt
 * or 5 seconds, instead of waiting for Redis to come back: with ioredis's
 * `maxRetriesPerRequest: null`, a Redis outage made every request hang, and the
 * rate limiters' fail-open and fail-closed paths never ran.
 */
export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: 1,
  enableReadyCheck: true,
  connectTimeout: 5_000,
  commandTimeout: 5_000,
});

/** A separate connection for a blocking command (BLPOP), which waits longer than `commandTimeout`. */
export function blockingConnection(): Redis {
  return redis.duplicate({ commandTimeout: undefined });
}

/** BullMQ workers: they must wait out an outage and resume (BullMQ requires `maxRetriesPerRequest: null`). */
export function createBullMqConnection(): Redis {
  return new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
  });
}

/**
 * BullMQ queues that requests add jobs to. Without the offline queue, `add` fails at once
 * while Redis is down, rather than holding the request until it returns.
 */
export function createBullMqQueueConnection(): Redis {
  return new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableOfflineQueue: false,
  });
}

const REVOKED_LEASE_PREFIX = "aegis:revoked:lease:";
const ACTIVE_LEASE_PREFIX = "aegis:active:lease:";
const REVOKED_TOKEN_PREFIX = "aegis:revoked:pat:";

export async function registerActiveLeaseInRedis(
  leaseId: string,
  ttlSeconds: number
): Promise<void> {
  await redis.set(
    `${ACTIVE_LEASE_PREFIX}${leaseId}`,
    "1",
    "EX",
    Math.max(1, ttlSeconds)
  );
}

export async function markLeaseRevokedInRedis(
  leaseId: string,
  retentionSeconds = 86400
): Promise<void> {
  const pipeline = redis.pipeline();
  pipeline.del(`${ACTIVE_LEASE_PREFIX}${leaseId}`);
  pipeline.set(
    `${REVOKED_LEASE_PREFIX}${leaseId}`,
    String(Date.now()),
    "EX",
    retentionSeconds
  );
  await pipeline.exec();
}

export async function markLeasesRevokedInRedisBulk(
  leaseIds: string[],
  retentionSeconds = 86400
): Promise<void> {
  if (leaseIds.length === 0) return;
  const pipeline = redis.pipeline();
  const now = String(Date.now());
  for (const id of leaseIds) {
    pipeline.del(`${ACTIVE_LEASE_PREFIX}${id}`);
    pipeline.set(`${REVOKED_LEASE_PREFIX}${id}`, now, "EX", retentionSeconds);
  }
  await pipeline.exec();
}

export async function isLeaseRevokedInRedis(leaseId: string): Promise<boolean> {
  const exists = await redis.exists(`${REVOKED_LEASE_PREFIX}${leaseId}`);
  return exists === 1;
}

export async function markApiTokenRevokedInRedis(
  tokenHash: string,
  retentionSeconds = 86400 * 30
): Promise<void> {
  await redis.set(
    `${REVOKED_TOKEN_PREFIX}${tokenHash}`,
    "1",
    "EX",
    retentionSeconds
  );
}

/**
 * A fast "revoked" answer that every API instance shares. The database's `revokedAt`
 * is the authority and is checked next, so an unreachable Redis answers "not known revoked".
 */
export async function isApiTokenRevokedInRedis(
  tokenHash: string
): Promise<boolean> {
  const exists = await redis.exists(`${REVOKED_TOKEN_PREFIX}${tokenHash}`).catch(() => 0);
  return exists === 1;
}
