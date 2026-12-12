import type { Prisma } from "@prisma/client";
import { markApiTokenRevokedInRedis, markLeasesRevokedInRedisBulk } from "../../config/redis";
import { log } from "../../utils/logger";

type Tx = Prisma.TransactionClient;
type Reason = "member_removed" | "member_left" | "account_deleted";

/**
 * Revokes the machine credentials a person holds in a workspace (every workspace
 * when `organizationId` is omitted): CLI tokens, the service tokens they created,
 * and their AI proxy tokens. Runs inside the transaction that ends the membership.
 * Browser sessions span workspaces; the removed membership already blocks them here.
 */
export async function revokeMemberCredentials(tx: Tx, userId: string, organizationId: string | undefined, reason: Reason) {
  const revokedAt = new Date();
  const scope = { ...(organizationId && { organizationId }) };
  const personal = await tx.apiToken.findMany({ where: { userId, ...scope, revokedAt: null }, select: { id: true, tokenHash: true } });
  const service = await tx.serviceToken.findMany({ where: { createdByUserId: userId, ...scope, revokedAt: null }, select: { id: true, tokenHash: true } });
  await tx.apiToken.updateMany({ where: { id: { in: personal.map((t) => t.id) } }, data: { revokedAt } });
  await tx.serviceToken.updateMany({ where: { id: { in: service.map((t) => t.id) } }, data: { revokedAt } });
  const proxies = await tx.lease.findMany({
    where: { ...scope, createdByUserId: userId, type: "SCOPED_PROXY", status: "ACTIVE" },
    select: { id: true, expiresAt: true },
  });
  if (proxies.length) {
    const ids = proxies.map((p) => p.id);
    const ttl = proxies.reduce((max, p) => Math.max(max, Math.ceil((p.expiresAt.getTime() - Date.now()) / 1000)), 86400);
    await markLeasesRevokedInRedisBulk(ids, ttl);
    await tx.lease.updateMany({
      where: { id: { in: ids }, status: "ACTIVE" },
      data: { status: "REVOKED", revokedAt, revocationReason: reason },
    });
  }
  return {
    counts: { personal: personal.length, service: service.length, proxies: proxies.length },
    tokenHashes: [...personal, ...service].map((t) => t.tokenHash),
  };
}

/** The person's live database leases, read inside the transaction (an account delete clears their creator). */
export async function liveDatabaseLeaseIds(tx: Tx, userId: string, organizationId?: string) {
  const leases = await tx.lease.findMany({
    where: { ...(organizationId && { organizationId }), createdByUserId: userId, type: "POSTGRES_DYNAMIC", status: { in: ["ACTIVE", "PROVISIONING"] } },
    select: { id: true },
  });
  return leases.map((l) => l.id);
}

/**
 * After the membership change commits: tells every API instance at once that the
 * tokens are revoked, and ends the person's database logins. A database that
 * can't be reached keeps the lease in cleanup, where the reaper retries it and
 * the stalled-revocation alert fires.
 */
export async function endMemberAccess(leaseIds: string[], tokenHashes: string[], actor: string, reason: Reason) {
  for (const hash of tokenHashes) await markApiTokenRevokedInRedis(hash).catch(() => undefined);
  if (!leaseIds.length) return;
  // Loaded on demand: the lease service pulls in the queue and database drivers,
  // which the auth module (and its unit tests) shouldn't need to load.
  const { reapOrRevokeLease } = await import("../leases/lease.service");
  for (const id of leaseIds) {
    await reapOrRevokeLease(id, "REVOKED", actor, reason).catch((err) =>
      log("warn", "lease of a departed member could not be revoked now; cleanup will retry", { leaseId: id, error: err instanceof Error ? err.message : String(err) }));
  }
}
