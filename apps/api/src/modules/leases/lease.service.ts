import {
  PLAN_QUOTAS,
  type CreateLeaseInput,
  type CreateProjectInput,
  type RegisterDatabaseTargetInput,
} from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import {
  markLeaseRevokedInRedis,
  markLeasesRevokedInRedisBulk,
  registerActiveLeaseInRedis,
} from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { decryptSecret, encryptSecret } from "../crypto/envelope";
import { keyring } from "../crypto/keyring";
import {
  cancelScheduledLeaseExpiryJob,
  scheduleLeaseExpiryJob,
} from "../reaper/reaper.queue";
import {
  generatePostgresLeaseCredentials,
  provisionDynamicPostgresRole,
  revokeDynamicPostgresRole,
  verifyTargetDatabaseConnectivity,
} from "./pg-provisioner";

export async function createProject(
  principal: AuthenticatedPrincipal,
  input: CreateProjectInput
) {
  const { organization } = await assertOrgRole(
    principal,
    input.organizationId,
    "ADMIN"
  );
  const quota = PLAN_QUOTAS[organization.planTier];

  const count = await prisma.project.count({
    where: { organizationId: organization.id },
  });
  if (count >= quota.maxProjects) {
    throw new HttpError(
      403,
      `Project limit reached for ${organization.planTier} tier (${quota.maxProjects} max)`,
      "PLAN_QUOTA_EXCEEDED"
    );
  }

  const existing = await prisma.project.findUnique({
    where: {
      organizationId_name: {
        organizationId: organization.id,
        name: input.name,
      },
    },
  });
  if (existing) {
    throw new HttpError(
      409,
      "A project with this name already exists in the organization",
      "PROJECT_EXISTS"
    );
  }

  return prisma.$transaction(async (tx) => {
    const project = await tx.project.create({
      data: {
        organizationId: organization.id,
        name: input.name,
        description: input.description,
        environments: {
          create: [
            { name: "dev", maxLeaseTtlSeconds: 14400 },
            { name: "staging", maxLeaseTtlSeconds: 7200 },
            { name: "prod", maxLeaseTtlSeconds: 1800 },
          ],
        },
      },
      include: { environments: true },
    });

    await recordAuditEvent(
      {
        organizationId: organization.id,
        projectId: project.id,
        actor: principal.email,
        action: "PROJECT_CREATED",
        targetId: project.id,
        metadata: { name: project.name },
      },
      tx
    );

    return project;
  });
}

export async function registerDatabaseTarget(
  principal: AuthenticatedPrincipal,
  input: RegisterDatabaseTargetInput
) {
  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  const { organization } = await assertOrgRole(
    principal,
    project.organizationId,
    "ADMIN"
  );
  const quota = PLAN_QUOTAS[organization.planTier];

  const targetCount = await prisma.databaseTarget.count({
    where: { project: { organizationId: organization.id } },
  });
  if (targetCount >= quota.maxDbTargets) {
    throw new HttpError(
      403,
      `Database target limit reached for ${organization.planTier} tier (${quota.maxDbTargets} max)`,
      "PLAN_QUOTA_EXCEEDED"
    );
  }

  try {
    await verifyTargetDatabaseConnectivity(input.adminConnectionUrl);
  } catch (err) {
    throw new HttpError(
      400,
      `Failed to connect to target PostgreSQL database: ${(err as Error).message}`,
      "DB_TARGET_UNREACHABLE"
    );
  }

  const activeKek = keyring.getActiveKek();
  const envelope = encryptSecret(
    input.adminConnectionUrl,
    activeKek.hex,
    activeKek.version
  );

  const dbTarget = await prisma.databaseTarget.create({
    data: {
      projectId: project.id,
      name: input.name,
      defaultSchema: input.defaultSchema,
      maxLeaseTtlSeconds: input.maxLeaseTtlSeconds,
      ...envelope,
    },
    select: {
      id: true,
      projectId: true,
      name: true,
      defaultSchema: true,
      maxLeaseTtlSeconds: true,
      kekVersion: true,
      isSandbox: true,
      createdAt: true,
    },
  });

  await recordAuditEvent({
    organizationId: organization.id,
    projectId: project.id,
    actor: principal.email,
    action: "DB_TARGET_REGISTERED",
    targetId: dbTarget.id,
    metadata: {
      name: dbTarget.name,
      defaultSchema: dbTarget.defaultSchema,
      maxLeaseTtlSeconds: dbTarget.maxLeaseTtlSeconds,
    },
  });

  return dbTarget;
}

export async function issueDynamicPostgresLease(
  principal: AuthenticatedPrincipal,
  input: CreateLeaseInput
) {
  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    include: { environments: true },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  const { membership, organization } = await assertOrgRole(
    principal,
    project.organizationId,
    "READER"
  );

  // Enforce RBAC boundaries on scope and environment
  if (membership.role === "READER" && input.scope !== "READ_ONLY") {
    throw new HttpError(
      403,
      "READER role can only request READ_ONLY database leases",
      "INSUFFICIENT_ROLE"
    );
  }
  if (
    input.environment === "prod" &&
    input.scope === "READ_WRITE" &&
    membership.role === "DEVELOPER"
  ) {
    throw new HttpError(
      403,
      "DEVELOPER role cannot request READ_WRITE leases in prod (requires ADMIN or OWNER)",
      "INSUFFICIENT_ROLE"
    );
  }

  const environment = project.environments.find(
    (e) => e.name === input.environment
  );
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  const target = input.databaseTargetId
    ? await prisma.databaseTarget.findFirst({
        where: { id: input.databaseTargetId, projectId: project.id },
      })
    : await prisma.databaseTarget.findFirst({
        where: { projectId: project.id },
        orderBy: { createdAt: "asc" },
      });

  if (!target) {
    throw new HttpError(
      400,
      "No PostgreSQL database target registered on this project",
      "NO_DB_TARGET"
    );
  }

  const planQuota = PLAN_QUOTAS[organization.planTier];
  const effectiveTtlSeconds = Math.min(
    input.ttlSeconds,
    environment.maxLeaseTtlSeconds,
    target.maxLeaseTtlSeconds,
    planQuota.maxLeaseTtlSeconds
  );
  const cappedByPolicy = effectiveTtlSeconds < input.ttlSeconds;
  const expiresAt = new Date(Date.now() + effectiveTtlSeconds * 1000);

  const adminUrl = decryptSecret(
    {
      ciphertext: target.ciphertext,
      iv: target.iv,
      authTag: target.authTag,
      encryptedDek: target.encryptedDek,
      dekIv: target.dekIv,
      dekAuthTag: target.dekAuthTag,
      kekVersion: target.kekVersion,
    },
    keyring.getKekForVersion(target.kekVersion)
  );

  const creds = generatePostgresLeaseCredentials();
  const provisioned = await provisionDynamicPostgresRole({
    adminUrl,
    roleName: creds.roleName,
    password: creds.password,
    scope: input.scope,
    expiresAt,
    defaultSchema: target.defaultSchema,
  });

  const lease = await prisma.lease.create({
    data: {
      organizationId: organization.id,
      projectId: project.id,
      environmentId: environment.id,
      databaseTargetId: target.id,
      createdByUserId: principal.userId,
      type: "POSTGRES_DYNAMIC",
      scope: input.scope,
      status: "ACTIVE",
      pgRoleName: creds.roleName,
      issuedTo: input.issuedTo ?? principal.email,
      ttlSeconds: effectiveTtlSeconds,
      expiresAt,
    },
  });

  await registerActiveLeaseInRedis(lease.id, effectiveTtlSeconds);
  await scheduleLeaseExpiryJob(lease.id, effectiveTtlSeconds * 1000);

  await recordAuditEvent({
    organizationId: organization.id,
    projectId: project.id,
    actor: principal.email,
    action: "LEASE_ISSUED",
    targetId: lease.id,
    metadata: {
      pgRoleName: creds.roleName,
      scope: lease.scope,
      environment: environment.name,
      ttlSeconds: effectiveTtlSeconds,
      cappedByPolicy,
      expiresAt: expiresAt.toISOString(),
    },
  });

  return {
    lease,
    credentials: {
      connectionUrl: provisioned.connectionUrl,
      username: creds.roleName,
      password: creds.password,
      expiresAt: expiresAt.toISOString(),
      ttlSeconds: effectiveTtlSeconds,
      cappedByPolicy,
    },
  };
}

/**
 * Idempotent revocation/expiration handler invoked by BullMQ reaper,
 * 60s drift reconciler, CLI Ctrl+C exit, and manual revoke endpoints.
 */
export async function reapOrRevokeLease(
  leaseId: string,
  finalStatus: "EXPIRED" | "REVOKED",
  actor: string,
  reason: string
) {
  const lease = await prisma.lease.findUnique({
    where: { id: leaseId },
    include: { databaseTarget: true },
  });

  if (!lease || lease.status !== "ACTIVE") {
    return { id: leaseId, alreadyInactive: true };
  }

  // Mark revoked immediately in Redis (<1ms O(1) lookup)
  await markLeaseRevokedInRedis(lease.id);

  let pgRevokeResult = { dropped: false, terminatedSessions: 0 };
  if (lease.pgRoleName && lease.databaseTarget) {
    const adminUrl = decryptSecret(
      {
        ciphertext: lease.databaseTarget.ciphertext,
        iv: lease.databaseTarget.iv,
        authTag: lease.databaseTarget.authTag,
        encryptedDek: lease.databaseTarget.encryptedDek,
        dekIv: lease.databaseTarget.dekIv,
        dekAuthTag: lease.databaseTarget.dekAuthTag,
        kekVersion: lease.databaseTarget.kekVersion,
      },
      keyring.getKekForVersion(lease.databaseTarget.kekVersion)
    );

    pgRevokeResult = await revokeDynamicPostgresRole({
      adminUrl,
      roleName: lease.pgRoleName,
      defaultSchema: lease.databaseTarget.defaultSchema,
    });
  }

  if (finalStatus === "REVOKED") {
    await cancelScheduledLeaseExpiryJob(lease.id);
  }

  const updateRes = await prisma.lease.updateMany({
    where: { id: lease.id, status: "ACTIVE" },
    data: {
      status: finalStatus,
      revokedAt: new Date(),
      revocationReason: reason,
    },
  });

  if (updateRes.count > 0) {
    await recordAuditEvent({
      organizationId: lease.organizationId,
      projectId: lease.projectId,
      actor,
      action: finalStatus === "EXPIRED" ? "LEASE_EXPIRED" : "LEASE_REVOKED",
      targetId: lease.id,
      metadata: {
        pgRoleName: lease.pgRoleName,
        reason,
        ...pgRevokeResult,
      },
    });
  }

  return {
    id: lease.id,
    status: finalStatus,
    ...pgRevokeResult,
  };
}

export async function revokeSingleLeaseByUser(
  principal: AuthenticatedPrincipal,
  leaseId: string,
  reason = "manual_revoke"
) {
  const lease = await prisma.lease.findUnique({ where: { id: leaseId } });
  if (!lease) {
    throw new HttpError(404, "Lease not found", "NOT_FOUND");
  }

  // Owner of the lease can revoke their own CLI session (e.g. Ctrl+C); others need ADMIN+
  if (lease.createdByUserId === principal.userId) {
    await assertOrgRole(principal, lease.organizationId, "READER");
  } else {
    await assertOrgRole(principal, lease.organizationId, "ADMIN");
  }

  return reapOrRevokeLease(lease.id, "REVOKED", principal.email, reason);
}

export async function triggerProjectKillSwitch(
  principal: AuthenticatedPrincipal,
  projectId: string,
  reason = "emergency_kill_switch"
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  await assertOrgRole(principal, project.organizationId, "ADMIN");

  const activeLeases = await prisma.lease.findMany({
    where: { projectId: project.id, status: "ACTIVE" },
    select: { id: true },
  });

  const leaseIds = activeLeases.map((l) => l.id);
  await markLeasesRevokedInRedisBulk(leaseIds);

  const results = await Promise.all(
    leaseIds.map((id) =>
      reapOrRevokeLease(id, "REVOKED", principal.email, reason)
    )
  );

  await recordAuditEvent({
    organizationId: project.organizationId,
    projectId: project.id,
    actor: principal.email,
    action: "KILL_SWITCH_TRIGGERED",
    targetId: project.id,
    metadata: {
      revokedLeaseCount: results.length,
      reason,
    },
  });

  return {
    projectId: project.id,
    revokedCount: results.length,
    leases: results,
  };
}

export async function listProjectLeases(
  principal: AuthenticatedPrincipal,
  projectId: string
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  await assertOrgRole(principal, project.organizationId, "READER");

  return prisma.lease.findMany({
    where: { projectId: project.id },
    orderBy: { createdAt: "desc" },
    include: {
      environment: { select: { name: true } },
      databaseTarget: { select: { id: true, name: true } },
    },
  });
}
