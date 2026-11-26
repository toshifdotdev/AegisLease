import Redis from "ioredis";
import { env } from "./env";

export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
});

export function createBullMqConnection(): Redis {
  return new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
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

export async function isApiTokenRevokedInRedis(
  tokenHash: string
): Promise<boolean> {
  const exists = await redis.exists(`${REVOKED_TOKEN_PREFIX}${tokenHash}`);
  return exists === 1;
}
