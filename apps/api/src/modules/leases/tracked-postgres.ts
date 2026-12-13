import { randomUUID } from "node:crypto";
import type { Lease } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { log } from "../../utils/logger";
import { recordAuditEvent } from "../audit/audit.service";
import { scheduleDynamicExpiry } from "../reaper/reaper.queue";
import { generatePostgresLeaseCredentials } from "./pg-provisioner";
import { lockBoundDatabaseTarget } from "./target-environment";
import { provision, type TargetAccess } from "./target-ops";

type Intent = Pick<Lease, "organizationId" | "projectId" | "environmentId" | "scope" |
  "issuedTo" | "expiresAt" | "ttlSeconds"> & { databaseTargetId: string } &
  Partial<Pick<Lease, "createdByUserId" | "issuedByServiceTokenId" | "heartbeatIntervalSeconds" | "lastHeartbeatAt" | "grantedRole">>;

/** `target` is a direct admin URL, or how to reach the database (possibly through a connector). */
export async function issueTrackedPostgresLease(
  data: Intent, target: string | TargetAccess, defaultSchema: string, actor: string,
  auditMetadata: Record<string, unknown> = {}, sandbox = false
) {
  const access: TargetAccess = typeof target === "string" ? { kind: "direct", adminUrl: target, sandbox, defaultSchema } : target;
  const creds = generatePostgresLeaseCredentials();
  const id = randomUUID();
  const pgOwnershipMarker = `aegislease:v1:${data.databaseTargetId}:${id}`;
  const intent = await prisma.$transaction(async tx => {
    await lockBoundDatabaseTarget(tx, data.databaseTargetId, data.projectId, data.environmentId, sandbox);
    return tx.lease.create({
      data: { ...data, id, type: "POSTGRES_DYNAMIC", status: "PROVISIONING",
        pgRoleName: creds.roleName, pgOwnershipMarker },
    });
  });

  try {
    const provisioned = await provision(access, {
      ...creds, scope: data.scope, expiresAt: data.expiresAt,
      ownershipMarker: pgOwnershipMarker, grantRole: data.grantedRole ?? null,
    }, async () => {
      // Check AFTER acquiring the target DDL lock. A delayed issuer must not
      // recreate a role that another worker has already finished cleaning up.
      const pending = await prisma.lease.findFirst({ where: {
        id: intent.id, status: "PROVISIONING", expiresAt: { gt: new Date() },
      }, select: { id: true } });
      if (!pending) throw new HttpError(409, "Lease provisioning has ended", "LEASE_INACTIVE");
    });

    // The job ends the lease on time. Without it (Redis unreachable) the reconcile sweep,
    // which reads the database every 30 s, still ends it; the role's VALID UNTIL stops
    // new logins on time either way. So issuing doesn't depend on Redis.
    await scheduleDynamicExpiry(intent.id, data.expiresAt).catch((err) =>
      log("warn", "lease expiry job not scheduled; the reconcile sweep will end the lease", {
        leaseId: intent.id, error: err instanceof Error ? err.message : String(err),
      }));
    const lease = await prisma.$transaction(async (tx) => {
      const activated = await tx.lease.updateMany({
        where: { id: intent.id, status: "PROVISIONING", expiresAt: { gt: new Date() } },
        data: { status: "ACTIVE" },
      });
      if (!activated.count) throw new HttpError(409, "Lease provisioning has ended", "LEASE_INACTIVE");
      await recordAuditEvent({
        organizationId: data.organizationId, projectId: data.projectId, actor,
        action: "LEASE_ISSUED", targetId: intent.id,
        metadata: { ...auditMetadata, pgRoleName: creds.roleName, scope: data.scope,
          ...(data.grantedRole && { grantedRole: data.grantedRole }),
          ttlSeconds: data.ttlSeconds, expiresAt: data.expiresAt.toISOString() },
      }, tx);
      return tx.lease.findUniqueOrThrow({ where: { id: intent.id } });
    });
    return { lease, creds, provisioned };
  } catch (error) {
    // If this write also fails, the original committed intent is swept after its grace period.
    await prisma.lease.updateMany({
      where: { id: intent.id, status: "PROVISIONING" },
      data: { status: "REVOKING", revocationReason: "provisioning_incomplete", cleanupActor: actor,
        cleanupRequestedAt: new Date(), cleanupTargetId: data.databaseTargetId },
    }).catch(() => undefined);
    throw error;
  }
}
