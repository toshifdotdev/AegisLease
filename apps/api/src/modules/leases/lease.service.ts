import { Prisma, type Lease } from "@prisma/client";
import { inspectLeaseTarget } from "./target-inventory";
import { databaseTargetUrl } from "./target-credential";
import { issueTrackedPostgresLease } from "./tracked-postgres";
import { assertDatabaseTargetEnvironment, findDatabaseTargetForEnvironment, lockBoundDatabaseTarget } from "./target-environment";
import { lockWorkspacePlan } from "../billing/plan-lock";
import {
  PLAN_QUOTAS,
  hasMinimumOrgRole,
  type EnvironmentName,
  type CreateLeaseInput,
  type CreateProjectInput,
  type LeaseScope,
  type RegisterDatabaseTargetInput,
  type RenewLeaseInput,
  type SetDatabaseTargetRolesInput,
} from "@aegislease/shared";
import crypto from "node:crypto";
import { targetClient } from "./target-egress";
import { prisma } from "../../config/prisma";
import {
  redis,
  markLeaseRevokedInRedis,
  markLeasesRevokedInRedisBulk,
  registerActiveLeaseInRedis,
} from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { log } from "../../utils/logger";
import { parseListPagination, buildPagination, type ListPagination } from "../../utils/pagination";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  assertServiceTokenScope,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { encryptSecret } from "../crypto/envelope";
import { keyring } from "../crypto/keyring";
import { getOrgKek } from "../crypto/org-kek";
import {
  cancelScheduledLeaseExpiryJob,
  scheduleLeaseExpiryJob,
  scheduleDynamicExpiry,
} from "../reaper/reaper.queue";
import { dispatchProjectWebhooks } from "../webhooks/webhook.service";
import { extendScopedProxyExpiry, getScopedProxyUsage } from "../proxy/proxy.service";
import {
  publicKeys,
  RECEIPT_SCOPE_NOTE,
  RECEIPT_VERSION,
  receiptDocument,
  receiptSha256,
  signReceipt,
  verifyReceiptDocument,
  type ReceiptBody,
} from "./revocation-receipt";
import {
  IDENTIFIER_REGEX,
  quoteIdent,
  quoteLiteral,
} from "./pg-provisioner";
import { verifyTargetDatabaseConnectivity } from "./pg-provisioner";
import { checkRoles, connectorPlaceholder, extend, revoke, targetAccess } from "./target-ops";
import { runConnectorJob } from "../connectors/connector-dispatch";
import type { AdvertisedDatabase } from "@aegislease/connector";

export async function createProject(
  principal: AuthenticatedPrincipal,
  input: CreateProjectInput
) {
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(403, "Service tokens cannot create projects", "FORBIDDEN");
  }

  const { organization } = await assertOrgRole(
    principal,
    input.organizationId,
    "ADMIN"
  );
  return prisma.$transaction(async (tx) => {
    const { tier, quota } = await lockWorkspacePlan(tx, organization.id);

    const count = await tx.project.count({
      where: { organizationId: organization.id },
    });
    if (count >= quota.maxProjects) {
      throw new HttpError(
        403,
        `Project limit reached for ${tier} tier (${quota.maxProjects} max)`,
        "PLAN_QUOTA_EXCEEDED"
      );
    }

    const existing = await tx.project.findUnique({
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
  assertServiceTokenScope(principal, input.projectId, undefined, {
    isMutation: true,
  });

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
  await requireProjectTargetEnvironment(project.id, input.environment);
  let stored: string;
  let connector: { connectorId: string; connectorDatabase: string } | undefined;
  if (input.connectorId && input.connectorDatabase) {
    // The admin password stays with the connector; AegisLease stores only which connector and database.
    const row = await prisma.databaseConnector.findFirst({ where: { id: input.connectorId, projectId: project.id, revokedAt: null } });
    if (!row?.enrolledAt) throw new HttpError(404, "Connector not found in this project, or not enrolled yet", "NOT_FOUND");
    if (!(row.databases as AdvertisedDatabase[]).some((d) => d.key === input.connectorDatabase)) {
      throw new HttpError(400, `Connector ${row.name} has no database named ${input.connectorDatabase} in its config`, "CONNECTOR_DATABASE_UNKNOWN");
    }
    const taken = await prisma.databaseTarget.findFirst({ where: { connectorId: row.id, connectorDatabase: input.connectorDatabase }, select: { name: true } });
    if (taken) throw new HttpError(409, `That database is already registered as ${taken.name}`, "DB_TARGET_EXISTS");
    connector = { connectorId: row.id, connectorDatabase: input.connectorDatabase };
    try {
      await runConnectorJob(connector, { op: "describe" });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, `The connector couldn't reach ${input.connectorDatabase}: ${(err as Error).message}`, "DB_TARGET_UNREACHABLE");
    }
    stored = connectorPlaceholder(row.id, input.connectorDatabase);
  } else {
    if (!input.adminConnectionUrl) throw new HttpError(400, "Give an admin connection URL or a connector", "VALIDATION_ERROR");
    try {
      await verifyTargetDatabaseConnectivity(input.adminConnectionUrl);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(
        400,
        `Failed to connect to target PostgreSQL database: ${(err as Error).message}`,
        "DB_TARGET_UNREACHABLE"
      );
    }
    stored = input.adminConnectionUrl;
  }

  const orgKek = await getOrgKek(project.organizationId);
  const envelope = encryptSecret(
    stored,
    orgKek.hex,
    orgKek.version,
    "org"
  );

  return prisma.$transaction(async (tx) => {
    const { tier, quota } = await lockWorkspacePlan(tx, organization.id);

    const targetCount = await tx.databaseTarget.count({
      where: { project: { organizationId: organization.id }, isSandbox: false },
    });
    if (targetCount >= quota.maxDbTargets) {
      throw new HttpError(
        403,
        `Database target limit reached for ${tier} tier (${quota.maxDbTargets} max)`,
        "PLAN_QUOTA_EXCEEDED"
      );
    }

    const dbTarget = await tx.databaseTarget.create({
      data: {
        projectId: project.id,
        environmentName: input.environment,
        name: input.name,
        defaultSchema: input.defaultSchema,
        maxLeaseTtlSeconds: input.maxLeaseTtlSeconds,
        ...envelope,
        ...connector,
      },
      select: {
        id: true,
        projectId: true,
        environmentName: true,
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
        environment: dbTarget.environmentName,
        defaultSchema: dbTarget.defaultSchema,
        maxLeaseTtlSeconds: dbTarget.maxLeaseTtlSeconds,
        ...(connector && { via: "connector", ...connector }),
      },
    }, tx);

    return { ...dbTarget, connectorId: connector?.connectorId ?? null, connectorDatabase: connector?.connectorDatabase ?? null };
  });
}

async function requireProjectTargetEnvironment(projectId: string, name: EnvironmentName) {
  const environment = await prisma.environment.findUnique({ where: { projectId_name: { projectId, name } } });
  if (!environment) throw new HttpError(404, "Environment not found", "NOT_FOUND");
}

export async function assignDatabaseTargetEnvironment(
  principal: AuthenticatedPrincipal,
  projectId: string,
  targetId: string,
  environment: EnvironmentName,
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new HttpError(404, "Project not found", "NOT_FOUND");
  await assertOrgRole(principal, project.organizationId, "ADMIN");
  await requireProjectTargetEnvironment(projectId, environment);

  return prisma.$transaction(async (tx) => {
    const where = { id: targetId, projectId, isSandbox: false };
    const changed = await tx.databaseTarget.updateMany({
      where: { ...where, environmentName: null, disconnectRequestedAt: null },
      data: { environmentName: environment },
    });
    const target = await tx.databaseTarget.findFirst({
      where,
      select: { id: true, environmentName: true, disconnectRequestedAt: true },
    });
    if (!target) throw new HttpError(404, "Customer database target not found", "NOT_FOUND");
    if (target.disconnectRequestedAt) throw new HttpError(409, "PostgreSQL target is disconnecting", "TARGET_UNAVAILABLE");
    if (target.environmentName !== environment) {
      throw new HttpError(409, "The PostgreSQL target already has an environment", "DB_TARGET_ALREADY_ASSIGNED");
    }
    if (changed.count) {
      await recordAuditEvent({
        organizationId: project.organizationId, projectId, actor: principal.email,
        action: "DB_TARGET_ENVIRONMENT_ASSIGNED", targetId, metadata: { environment },
      }, tx);
    }
    return { id: target.id, environmentName: target.environmentName };
  });
}

/**
 * Replaces the set of existing roles that leases on a target may be granted.
 * Newly added roles are checked on the database first: they must exist, carry no
 * admin powers (directly or inherited) and be grantable by the connector role.
 */
export async function setDatabaseTargetRoles(
  principal: AuthenticatedPrincipal,
  projectId: string,
  targetId: string,
  input: SetDatabaseTargetRolesInput,
) {
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(403, "Service tokens cannot change lease roles", "FORBIDDEN");
  }
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new HttpError(404, "Project not found", "NOT_FOUND");
  await assertOrgRole(principal, project.organizationId, "ADMIN");
  const target = await prisma.databaseTarget.findFirst({
    where: { id: targetId, projectId, isSandbox: false },
    include: { roles: true },
  });
  if (!target) throw new HttpError(404, "Customer database target not found", "NOT_FOUND");
  if (target.disconnectRequestedAt) throw new HttpError(409, "PostgreSQL target is disconnecting", "TARGET_UNAVAILABLE");

  const existing = new Map(target.roles.map((r) => [r.roleName, r]));
  const added = input.roles.filter((r) => !existing.has(r.roleName)).map((r) => r.roleName);
  if (added.length) {
    let problems: Record<string, string>;
    try {
      problems = await checkRoles(await targetAccess(target, project.organizationId), added);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, `Could not check roles on ${target.name}: ${(err as Error).message}`, "DB_TARGET_UNREACHABLE");
    }
    const listed = Object.entries(problems);
    if (listed.length) {
      throw new HttpError(400, listed.map(([name, why]) => `${name} ${why}`).join("; "), "ROLE_NOT_GRANTABLE");
    }
  }

  const wanted = new Set(input.roles.map((r) => r.roleName));
  const removed = target.roles.filter((r) => !wanted.has(r.roleName)).map((r) => r.roleName);
  const changed = input.roles.filter((r) => {
    const prev = existing.get(r.roleName);
    return prev && (prev.access !== r.access || (prev.description ?? "") !== (r.description ?? ""));
  }).map((r) => r.roleName);

  return prisma.$transaction(async (tx) => {
    await tx.databaseTargetRole.deleteMany({ where: { databaseTargetId: target.id, roleName: { notIn: [...wanted] } } });
    for (const role of input.roles) {
      await tx.databaseTargetRole.upsert({
        where: { databaseTargetId_roleName: { databaseTargetId: target.id, roleName: role.roleName } },
        create: { databaseTargetId: target.id, roleName: role.roleName, access: role.access, description: role.description ?? null },
        update: { access: role.access, description: role.description ?? null },
      });
    }
    if (added.length || removed.length || changed.length) {
      await recordAuditEvent({
        organizationId: project.organizationId, projectId, actor: principal.email,
        action: "DB_TARGET_ROLES_UPDATED", targetId: target.id,
        metadata: { targetName: target.name, added, removed, changed },
      }, tx);
    }
    const roles = await tx.databaseTargetRole.findMany({
      where: { databaseTargetId: target.id }, orderBy: { roleName: "asc" },
      select: { roleName: true, access: true, description: true },
    });
    return { targetId: target.id, roles };
  });
}

export async function issueDynamicPostgresLease(
  principal: AuthenticatedPrincipal,
  input: CreateLeaseInput,
  options?: { bypassProdWriteRbac?: boolean }
) {
  assertServiceTokenScope(principal, input.projectId, input.environment, {
    requiresDynamicDb: true,
  });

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

  const assertScopeAllowed = (scope: LeaseScope) => {
    if (principal.authType === "SERVICE_TOKEN" && scope !== "READ_ONLY") {
      throw new HttpError(403, "CI/CD service tokens can only provision READ_ONLY database leases", "FORBIDDEN_SERVICE_TOKEN_SCOPE");
    }
    if (options?.bypassProdWriteRbac) return;
    // Production data needs a working role or a reviewer's approval. Service tokens report
    // as READER here, but a prod token is environment-locked and was minted by an admin.
    if (input.environment === "prod" && membership.role === "READER" && principal.authType !== "SERVICE_TOKEN") {
      throw new HttpError(403, "Readers can't open production databases directly. Submit an access request instead.", "INSUFFICIENT_ROLE");
    }
    if (membership.role === "READER" && scope !== "READ_ONLY") {
      throw new HttpError(403, "READER role can only request READ_ONLY database leases", "INSUFFICIENT_ROLE");
    }
    if (input.environment === "prod" && scope === "READ_WRITE" && membership.role === "DEVELOPER") {
      throw new HttpError(
        403,
        "DEVELOPER role cannot request READ_WRITE leases in prod directly. Submit an access request instead.",
        "INSUFFICIENT_ROLE"
      );
    }
  };
  assertScopeAllowed(input.scope);

  const environment = project.environments.find(
    (e) => e.name === input.environment
  );
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  const target = await findDatabaseTargetForEnvironment(project.id, environment.name, input.databaseTargetId);
  // The admins asked for this: revocation may not work here until the drill passes again.
  if (target.drillEnabled && target.drillBlocksLeases && target.drillLastOk === false) {
    throw new HttpError(409, `New leases on ${target.name} are paused: its last revocation drill failed, so revoking access there may not work. An admin can run the drill again from Databases once it's fixed.`, "DRILL_FAILED");
  }

  // An approved existing role brings its own declared access level.
  let scope = input.scope;
  let grantedRole: string | null = null;
  if (input.grantRole) {
    const approved = await prisma.databaseTargetRole.findUnique({
      where: { databaseTargetId_roleName: { databaseTargetId: target.id, roleName: input.grantRole } },
    });
    if (!approved) {
      throw new HttpError(400, `Role ${input.grantRole} is not approved for leases on ${target.name}`, "ROLE_NOT_APPROVED");
    }
    scope = approved.access;
    grantedRole = approved.roleName;
    assertScopeAllowed(scope);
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

  const access = await targetAccess(target, project.organizationId);

  const { lease, creds, provisioned } = await issueTrackedPostgresLease({
    organizationId: organization.id, projectId: project.id, environmentId: environment.id,
    databaseTargetId: target.id, createdByUserId: principal.userId,
    issuedByServiceTokenId: principal.serviceTokenId, scope, grantedRole,
    issuedTo: input.issuedTo ?? principal.email, ttlSeconds: effectiveTtlSeconds,
    heartbeatIntervalSeconds: input.heartbeatIntervalSeconds ?? null,
    lastHeartbeatAt: input.heartbeatIntervalSeconds ? new Date() : null, expiresAt,
  }, access, target.defaultSchema, principal.email, {
    environment: environment.name, cappedByPolicy, heartbeatIntervalSeconds: input.heartbeatIntervalSeconds ?? null,
    ...(access.kind === "connector" && { via: "connector", connectorId: access.connectorId }),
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

async function authorizeLeaseControl(
  principal: AuthenticatedPrincipal,
  lease: {
    organizationId: string;
    projectId: string;
    createdByUserId: string | null;
    issuedByServiceTokenId: string | null;
    environment: { name: EnvironmentName };
  }
) {
  if (principal.authType === "SERVICE_TOKEN") {
    assertServiceTokenScope(principal, lease.projectId, lease.environment.name);
    if (!principal.serviceTokenId || lease.issuedByServiceTokenId !== principal.serviceTokenId) {
      throw new HttpError(403, "The service token does not own this lease", "FORBIDDEN_SERVICE_TOKEN_SCOPE");
    }
  }
  await assertOrgRole(principal, lease.organizationId, lease.createdByUserId === principal.userId ? "READER" : "ADMIN");
}

/**
 * Records a live client heartbeat for Dead-Man's Switch leases.
 */
export async function recordLeaseHeartbeat(
  principal: AuthenticatedPrincipal,
  leaseId: string
) {
  const lease = await prisma.lease.findUnique({
    where: { id: leaseId },
    include: { environment: { select: { name: true } }, databaseTarget: true },
  });
  if (!lease) {
    throw new HttpError(404, "Lease not found", "NOT_FOUND");
  }
  if (lease.status !== "ACTIVE") {
    throw new HttpError(409, `Lease is already ${lease.status}`, "LEASE_INACTIVE");
  }

  await authorizeLeaseControl(principal, lease);
  if (lease.type === "POSTGRES_DYNAMIC") {
    if (!lease.databaseTarget || lease.databaseTarget.projectId !== lease.projectId) {
      throw new HttpError(409, "PostgreSQL target is unavailable", "TARGET_UNAVAILABLE");
    }
    assertDatabaseTargetEnvironment(lease.databaseTarget, lease.environment.name);
  }

  const now = new Date();
  try {
    await prisma.lease.update({
      where: { id: lease.id, status: "ACTIVE", expiresAt: { gt: now } },
      data: { lastHeartbeatAt: now },
    });
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "P2025") {
      throw new HttpError(409, "Lease is no longer active", "LEASE_INACTIVE");
    }
    throw err;
  }

  return {
    leaseId: lease.id,
    lastHeartbeatAt: now.toISOString(),
    expiresAt: lease.expiresAt.toISOString(),
  };
}

/**
 * Extends an active lease's TTL (capped by environment & plan max TTL policies)
 * and updates `ALTER ROLE ... VALID UNTIL` on PostgreSQL if dynamic.
 */
export async function renewActiveLease(
  principal: AuthenticatedPrincipal,
  leaseId: string,
  input: RenewLeaseInput
) {
  const identity = await prisma.lease.findUnique({ where: { id: leaseId }, include: { environment: true, databaseTarget: true } });
  if (!identity) throw new HttpError(404, "Lease not found", "NOT_FOUND");
  await authorizeLeaseControl(principal, identity);
  // A reviewer approved this lease for a set time. Letting the requester extend it
  // would turn a 5-minute approval into open-ended access, so only admins can.
  if (await prisma.accessRequest.findFirst({ where: { issuedLeaseId: leaseId }, select: { id: true } })) {
    const { membership } = await assertOrgRole(principal, identity.organizationId, "READER");
    if (!hasMinimumOrgRole(membership.role, "ADMIN")) {
      throw new HttpError(403, "This lease came from an access request, so it ends when the approval does. Ask for more time with a new request.", "APPROVED_LEASE_NOT_RENEWABLE");
    }
  }
  const target = identity.databaseTarget;

  const result = await prisma.$transaction(async (tx) => {
    if (identity.type === "POSTGRES_DYNAMIC") {
      if (!target || target.projectId !== identity.projectId) {
        throw new HttpError(409, "PostgreSQL target is unavailable", "TARGET_UNAVAILABLE");
      }
      assertDatabaseTargetEnvironment(target, identity.environment.name);
      await lockBoundDatabaseTarget(tx, target.id, identity.projectId, identity.environmentId, target.isSandbox);
    }
    await tx.$queryRaw`SELECT id FROM "Lease" WHERE id = ${leaseId} FOR UPDATE`;
    const lease = await tx.lease.findUniqueOrThrow({
      where: { id: leaseId }, include: { organization: true, environment: true, databaseTarget: true },
    });
    if (lease.status !== "ACTIVE" || lease.expiresAt.getTime() <= Date.now()) {
      throw new HttpError(409, "Cannot renew an expired or revoked lease", "LEASE_INACTIVE");
    }

    const planQuota = PLAN_QUOTAS[lease.organization.planTier];
    const maxAllowedWindowSec = Math.min(
      lease.environment.maxLeaseTtlSeconds,
      lease.databaseTarget?.maxLeaseTtlSeconds ?? Number.MAX_SAFE_INTEGER,
      planQuota.maxLeaseTtlSeconds
    );

    const nowMs = Date.now();
    const desiredExpiresMs =
      Math.max(nowMs, lease.expiresAt.getTime()) + input.additionalSeconds * 1000;
    const maxAllowedExpiresMs = nowMs + maxAllowedWindowSec * 1000;
    const finalExpiresAt = new Date(Math.min(desiredExpiresMs, maxAllowedExpiresMs));
    const newRemainingSec = Math.max(
      5,
      Math.ceil((finalExpiresAt.getTime() - nowMs) / 1000)
    );

    if (lease.type === "POSTGRES_DYNAMIC") {
      const access = lease.databaseTarget ? await targetAccess(lease.databaseTarget, identity.organizationId) : null;
      if (!access || !lease.pgRoleName) throw new Error("Dynamic lease target is missing");
      // Without the job (Redis unreachable), the reconcile sweep ends the lease at its new deadline.
      await scheduleDynamicExpiry(lease.id, finalExpiresAt).catch((err) =>
        log("warn", "renewed lease's expiry job not scheduled; the reconcile sweep will end it", {
          leaseId: lease.id, error: err instanceof Error ? err.message : String(err),
        }));
      await extend(access, {
        roleName: lease.pgRoleName,
        newExpiresAt: finalExpiresAt,
        ownershipMarker: lease.pgOwnershipMarker,
      });
    }
    if (lease.type === "SCOPED_PROXY") {
      // The proxy enforces the deadline stored with its policy; move it before committing,
      // or the token would stop at the old time while the lease said it was extended.
      await extendScopedProxyExpiry(lease.id, finalExpiresAt);
    }

    const updated = await tx.lease.update({
      where: { id: lease.id },
      data: {
        expiresAt: finalExpiresAt,
        ttlSeconds: newRemainingSec,
        lastHeartbeatAt: lease.heartbeatIntervalSeconds ? new Date() : lease.lastHeartbeatAt,
      },
    });

    await recordAuditEvent({
      organizationId: lease.organizationId,
      projectId: lease.projectId,
      actor: principal.email,
      action: "LEASE_RENEWED",
      targetId: lease.id,
      metadata: {
        pgRoleName: lease.pgRoleName,
        newExpiresAt: finalExpiresAt.toISOString(),
        newRemainingSeconds: newRemainingSec,
      },
    }, tx);

    return {
      lease: updated,
      expiresAt: finalExpiresAt.toISOString(),
      remainingSeconds: newRemainingSec,
    };
  }, { timeout: 25000 });
  if (result.lease.type !== "POSTGRES_DYNAMIC") {
    // Timing only: the reconcile sweep ends the lease at its new deadline without the job.
    await registerActiveLeaseInRedis(leaseId, result.remainingSeconds).catch(() => undefined);
    await scheduleLeaseExpiryJob(leaseId, result.remainingSeconds * 1000).catch(() => undefined);
  }
  return result;
}

async function finishPostgresLease(
  initial: Lease, requested: "EXPIRED" | "REVOKED", actor: string, reason: string
) {
  const now = new Date();
  const condition: Prisma.LeaseWhereInput = { id: initial.id, status: { in: ["ACTIVE", "PROVISIONING"] } };
  if (requested === "EXPIRED") condition.expiresAt = { lte: now };
  if (actor === "system:heartbeat-watchdog") {
    if (!initial.lastHeartbeatAt || !initial.heartbeatIntervalSeconds ||
        initial.lastHeartbeatAt.getTime() + initial.heartbeatIntervalSeconds * 3000 >= now.getTime()) {
      return { id: initial.id, stillActive: true };
    }
    condition.status = "ACTIVE";
    condition.lastHeartbeatAt = initial.lastHeartbeatAt;
  }
  if (actor === "system:drift-reconciler" && reason === "provisioning_abandoned") {
    condition.status = "PROVISIONING";
  }
  // Persist the decision before touching the target. A retry resumes the same decision.
  await prisma.lease.updateMany({
    where: condition,
    data: { status: requested === "EXPIRED" ? "EXPIRING" : "REVOKING", cleanupActor: actor, revocationReason: reason,
      cleanupRequestedAt: now, cleanupTargetId: initial.databaseTargetId },
  });
  const lease = await prisma.lease.findUniqueOrThrow({
    where: { id: initial.id },
    include: {
      databaseTarget: true,
      // Names for the revocation receipt.
      environment: { select: { name: true } },
      project: { select: { name: true } },
      organization: { select: { name: true } },
      agentIdentity: { select: { name: true } },
    },
  });
  if (lease.status === "ACTIVE" || lease.status === "PROVISIONING") return { id: lease.id, stillActive: true };
  if (lease.status !== "REVOKING" && lease.status !== "EXPIRING") return { id: lease.id, alreadyInactive: true };
  const target = lease.databaseTarget;
  if (!target || !lease.pgRoleName) throw new Error("Dynamic lease cleanup requires its registered target and role");
  await prisma.lease.updateMany({ where: { id: lease.id, status: lease.status },
    data: { cleanupAttemptedAt: new Date() } });
  const access = await targetAccess(target, lease.organizationId);
  const { server, loginDisabledFirst, ...outcome } = await revoke(access, {
    roleName: lease.pgRoleName, ownershipMarker: lease.pgOwnershipMarker,
  });
  const verifiedAt = new Date();
  const status = lease.status === "EXPIRING" ? "EXPIRED" : "REVOKED";
  const savedReason = lease.revocationReason ?? reason;
  const requestedBy = lease.cleanupActor ?? actor;
  const requestedAt = lease.cleanupRequestedAt ?? now;

  // The database confirmed it: sign a receipt that says exactly what was checked.
  const receiptBody: ReceiptBody = {
    type: "aegislease.revocation-receipt",
    version: RECEIPT_VERSION,
    receiptId: `rcpt_${crypto.randomUUID()}`,
    issuedAt: verifiedAt.toISOString(),
    organization: { id: lease.organizationId, name: lease.organization.name },
    project: { id: lease.projectId, name: lease.project.name },
    environment: lease.environment.name,
    lease: {
      id: lease.id, holder: lease.issuedTo, agent: lease.agentIdentity?.name ?? null, access: lease.scope,
      grantedRole: lease.grantedRole ?? null, roleName: lease.pgRoleName,
      issuedAt: lease.createdAt.toISOString(), scheduledEnd: lease.expiresAt.toISOString(),
    },
    database: { targetId: target.id, name: target.name, ...server },
    revocation: {
      outcome: status === "EXPIRED" ? "expired" : "revoked", reason: savedReason, requestedBy,
      requestedAt: requestedAt.toISOString(), confirmedAt: verifiedAt.toISOString(),
      secondsToConfirm: Math.max(0, Math.round((verifiedAt.getTime() - requestedAt.getTime()) / 1000)),
      loginDisabledFirst, sessionsEnded: outcome.terminatedSessions, sessionsRemaining: 0,
      roleRemoved: outcome.dropped, roleAbsentAtCheck: true, objectsKeptAndReassigned: outcome.keptObjects,
    },
    scope: RECEIPT_SCOPE_NOTE,
  };
  const signed = signReceipt(receiptBody);

  const changed = await prisma.$transaction(async (tx) => {
    const updated = await tx.lease.updateMany({ where: { id: lease.id, status: lease.status },
      data: { status, revokedAt: new Date(), cleanupVerifiedAt: verifiedAt, cleanupTargetId: target.id } });
    if (updated.count) {
      await recordAuditEvent({
        organizationId: lease.organizationId, projectId: lease.projectId, actor: requestedBy,
        action: status === "EXPIRED" ? "LEASE_EXPIRED" : "LEASE_REVOKED", targetId: lease.id,
        metadata: { pgRoleName: lease.pgRoleName, reason: savedReason, databaseTargetId: target.id, verifiedAt: verifiedAt.toISOString(), ...outcome,
          // The customer's connector ran the checks beside the database.
          ...(access.kind === "connector" && { verifiedVia: "connector", connectorId: access.connectorId }) },
      }, tx);
      await tx.revocationReceipt.create({
        data: {
          id: receiptBody.receiptId, leaseId: lease.id, organizationId: lease.organizationId, projectId: lease.projectId,
          body: receiptBody as unknown as Prisma.InputJsonValue, bodySha256: signed.bodySha256, signature: signed.signature, keyId: signed.keyId,
        },
      });
      // Chaining the receipt's hash means it can't be swapped or dropped later without breaking the audit log.
      await recordAuditEvent({
        organizationId: lease.organizationId, projectId: lease.projectId, actor: "system:revocation-receipts",
        action: "REVOCATION_RECEIPT_ISSUED", targetId: lease.id,
        metadata: { receiptId: receiptBody.receiptId, sha256: signed.bodySha256, keyId: signed.keyId, pgRoleName: lease.pgRoleName,
          sessionsEnded: outcome.terminatedSessions, secondsToConfirm: receiptBody.revocation.secondsToConfirm },
      }, tx);
    }
    return updated.count;
  });
  // Drills test revocation on a schedule; their test logins aren't news for webhook receivers.
  const drill = savedReason === "revocation_drill";
  if (changed && status === "REVOKED" && !drill) {
    dispatchProjectWebhooks(lease.projectId, "LEASE_REVOKED", {
      leaseId: lease.id, pgRoleName: lease.pgRoleName, reason: savedReason,
    }).catch(() => undefined);
  }
  if (changed && !drill) {
    dispatchProjectWebhooks(lease.projectId, "REVOCATION_RECEIPT_ISSUED", {
      leaseId: lease.id, receiptId: receiptBody.receiptId, url: `/api/leases/${lease.id}/revocation-receipt`,
      ...receiptDocument({ body: receiptBody, ...signed }),
    }).catch(() => undefined);
  }
  // The revocation is committed; the marker is only the shared fast path.
  if (redis.status === "ready") await markLeaseRevokedInRedis(lease.id).catch(() => undefined);
  return { id: lease.id, status, ...outcome, receiptId: changed ? receiptBody.receiptId : undefined };
}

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

  if (lease?.type === "POSTGRES_DYNAMIC") {
    return finishPostgresLease(lease, finalStatus, actor, reason);
  }
  if (!lease || lease.status !== "ACTIVE") {
    return { id: leaseId, alreadyInactive: true };
  }

  if (finalStatus === "EXPIRED" && lease.expiresAt.getTime() > Date.now()) {
    return { id: leaseId, stillActive: true };
  }

  const pgRevokeResult = { dropped: false, terminatedSessions: 0 };

  // The database is the authority: the proxy checks this status on every call, so the
  // revoke holds even if Redis can't be told right now. The marker only stops calls sooner.
  const updateRes = await prisma.lease.updateMany({
    where: { id: lease.id, status: "ACTIVE" },
    data: {
      status: finalStatus,
      revokedAt: new Date(),
      revocationReason: reason,
    },
  });
  await markLeaseRevokedInRedis(lease.id).catch((err) =>
    log("warn", "revoked lease not marked in Redis; the proxy's database check still refuses it", {
      leaseId: lease.id, error: err instanceof Error ? err.message : String(err),
    }));
  if (finalStatus === "REVOKED") {
    await cancelScheduledLeaseExpiryJob(lease.id).catch(() => undefined);
  }

  if (updateRes.count > 0) {
    const auditAction =
      finalStatus === "EXPIRED" ? "LEASE_EXPIRED" : "LEASE_REVOKED";
    await recordAuditEvent({
      organizationId: lease.organizationId,
      projectId: lease.projectId,
      actor,
      action: auditAction,
      targetId: lease.id,
      metadata: {
        pgRoleName: lease.pgRoleName,
        reason,
        ...pgRevokeResult,
      },
    });

    if (finalStatus === "REVOKED") {
      dispatchProjectWebhooks(lease.projectId, "LEASE_REVOKED", {
        leaseId: lease.id,
        pgRoleName: lease.pgRoleName,
        reason,
      }).catch(() => undefined);
    }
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
  const lease = await prisma.lease.findUnique({ where: { id: leaseId }, include: { environment: { select: { name: true } } } });
  if (!lease) {
    throw new HttpError(404, "Lease not found", "NOT_FOUND");
  }

  await authorizeLeaseControl(principal, lease);

  if (lease.type !== "POSTGRES_DYNAMIC") return reapOrRevokeLease(lease.id, "REVOKED", principal.email, reason);
  let result;
  try {
    result = await reapOrRevokeLease(lease.id, "REVOKED", principal.email, reason);
  } catch (err) {
    const current = await prisma.lease.findUniqueOrThrow({ where: { id: lease.id } });
    if (current.status !== "REVOKING" && current.status !== "EXPIRING") throw err;
    return { id: lease.id, status: current.status, verification: leaseVerification(current) };
  }
  const current = await prisma.lease.findUniqueOrThrow({ where: { id: lease.id } });
  return { ...result, verification: leaseVerification(current) };
}

/**
 * Internal reusable Kill-Switch engine invoked by manual Admin action
 * OR automatically by Canary Tripwire intrusion detection.
 */
/** Every lease the kill switch acts on: live, or ending but not yet confirmed. */
const KILL_SWITCH_STATUSES: Lease["status"][] = ["ACTIVE", "PROVISIONING", "REVOKING", "EXPIRING"];
const KILL_SWITCH_CONCURRENCY = 8;

/** Runs `fn` over `items`, at most `limit` at once, and reports every outcome. */
async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const outcomes: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        outcomes[i] = { status: "fulfilled", value: await fn(items[i]!) };
      } catch (reason) {
        outcomes[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return outcomes;
}

/**
 * Dry run of the kill switch: exactly what it would revoke, by environment,
 * kind and holder. Changes nothing. Any member can look; running it needs ADMIN.
 */
export async function previewProjectKillSwitch(principal: AuthenticatedPrincipal, projectId: string) {
  assertServiceTokenScope(principal, projectId);
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new HttpError(404, "Project not found", "NOT_FOUND");
  const { membership } = await assertOrgRole(principal, project.organizationId, "READER");

  const leases = await prisma.lease.findMany({
    where: { projectId, status: { in: KILL_SWITCH_STATUSES } },
    select: { type: true, issuedTo: true, environment: { select: { name: true } }, agentIdentity: { select: { name: true } } },
  });
  const kinds = { POSTGRES_DYNAMIC: "database", STATIC_ENV_BUNDLE: "bundle", SCOPED_PROXY: "proxy" } as const;
  const byEnvironment = Object.fromEntries((["prod", "staging", "dev"] as const).map((e) => [e, { database: 0, bundle: 0, proxy: 0 }]));
  const holders = new Map<string, { holder: string; database: number; bundle: number; proxy: number; total: number }>();
  for (const l of leases) {
    const kind = kinds[l.type];
    const env = byEnvironment[l.environment.name];
    if (env) env[kind] += 1;
    const holder = l.agentIdentity ? `agent:${l.agentIdentity.name}` : l.issuedTo;
    const h = holders.get(holder) ?? { holder, database: 0, bundle: 0, proxy: 0, total: 0 };
    h[kind] += 1;
    h.total += 1;
    holders.set(holder, h);
  }
  return {
    projectId,
    total: leases.length,
    byEnvironment,
    holders: [...holders.values()].sort((a, b) => b.total - a.total || a.holder.localeCompare(b.holder)).slice(0, 20),
    holderCount: holders.size,
    canRun: membership.role === "ADMIN" || membership.role === "OWNER",
  };
}

export async function executeProjectKillSwitchInternal(
  projectId: string,
  organizationId: string,
  actor: string,
  reason: string
) {
  const activeLeases = await prisma.lease.findMany({
    where: { projectId, status: { in: KILL_SWITCH_STATUSES } },
    select: { id: true, type: true },
  });
  const databaseIds = activeLeases.filter((lease) => lease.type === "POSTGRES_DYNAMIC").map((lease) => lease.id);
  const redisIds = activeLeases.filter((lease) => lease.type !== "POSTGRES_DYNAMIC").map((lease) => lease.id);

  // Decide every database revocation in one statement before touching any database.
  // If cleanup can't finish now (a database is down, the pool is busy), the leases are
  // already being revoked: the reaper retries them and the stalled-revocation alert fires.
  if (databaseIds.length) {
    await prisma.$executeRaw`
      UPDATE "Lease" SET status = 'REVOKING', "cleanupActor" = ${actor}, "revocationReason" = ${reason},
        "cleanupRequestedAt" = (now() AT TIME ZONE 'UTC'), "cleanupTargetId" = "databaseTargetId"
      WHERE id IN (${Prisma.join(databaseIds)}) AND status IN ('ACTIVE', 'PROVISIONING')`;
  }
  await markLeasesRevokedInRedisBulk(redisIds).catch(() => undefined);

  // A few at a time: hundreds of parallel cleanups would exhaust the database pool.
  const outcomes = await mapWithConcurrency(activeLeases, KILL_SWITCH_CONCURRENCY, ({ id }) =>
    reapOrRevokeLease(id, "REVOKED", actor, reason));
  const results = outcomes.map((outcome, i) =>
    outcome.status === "fulfilled" ? outcome.value : { id: activeLeases[i]!.id, status: "REVOKING", pending: true });
  const pending = outcomes.filter((outcome) => outcome.status === "rejected").length;
  if (pending) log("warn", "kill switch: some cleanups will finish on retry", { projectId, pending });

  await recordAuditEvent({
    organizationId,
    projectId,
    actor,
    action: "KILL_SWITCH_TRIGGERED",
    targetId: projectId,
    metadata: {
      revokedLeaseCount: results.length,
      ...(pending > 0 && { pendingCleanupCount: pending }),
      reason,
    },
  });

  dispatchProjectWebhooks(projectId, "KILL_SWITCH_TRIGGERED", {
    revokedLeaseCount: results.length,
    actor,
    reason,
  }).catch(() => undefined);

  return {
    projectId,
    revokedCount: results.length,
    leases: results,
  };
}

export async function triggerProjectKillSwitch(
  principal: AuthenticatedPrincipal,
  projectId: string,
  reason = "emergency_kill_switch"
) {
  assertServiceTokenScope(principal, projectId, undefined, { isMutation: true });

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  await assertOrgRole(principal, project.organizationId, "ADMIN");

  return executeProjectKillSwitchInternal(
    project.id,
    project.organizationId,
    principal.email,
    reason
  );
}

function leaseVerification(lease: Lease) {
  if (lease.type !== "POSTGRES_DYNAMIC") return null;
  let state = "NOT_REQUESTED";
  if (lease.cleanupVerifiedAt) state = "CONFIRMED";
  else if (lease.status === "REVOKING" || lease.status === "EXPIRING") state = "PENDING";
  else if (lease.status === "REVOKED" || lease.status === "EXPIRED") state = "UNKNOWN";
  return {
    state, targetId: lease.cleanupTargetId ?? lease.databaseTargetId,
    requestedAt: lease.cleanupRequestedAt, lastAttemptAt: lease.cleanupAttemptedAt, verifiedAt: lease.cleanupVerifiedAt,
    // Admins were told this revocation is taking too long.
    alertedAt: lease.cleanupAlertedAt,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Revocation receipts and stalled revocations.
// ─────────────────────────────────────────────────────────────────────────────

/** The signed receipt for one lease, as the downloadable document. */
export async function getLeaseRevocationReceipt(principal: AuthenticatedPrincipal, leaseId: string) {
  const lease = await prisma.lease.findUnique({ where: { id: leaseId }, include: { receipt: true, environment: { select: { name: true } } } });
  if (!lease) throw new HttpError(404, "Lease not found", "NOT_FOUND");
  assertServiceTokenScope(principal, lease.projectId, lease.environment.name);
  await assertOrgRole(principal, lease.organizationId, "READER");
  if (!lease.receipt) {
    const pending = lease.status === "REVOKING" || lease.status === "EXPIRING";
    throw new HttpError(404, pending
      ? "The database hasn't confirmed this revocation yet, so there is no receipt. It keeps retrying."
      : "This lease has no revocation receipt. Receipts are issued for database leases ended after receipts were introduced.",
      pending ? "RECEIPT_PENDING" : "NOT_FOUND");
  }
  const audit = await prisma.auditLog.findFirst({
    where: { organizationId: lease.organizationId, action: "REVOCATION_RECEIPT_ISSUED", targetId: lease.id },
    select: { sequence: true, entryHash: true },
  });
  return { ...receiptDocument(lease.receipt), auditEntry: audit ?? null };
}

export const listReceiptPublicKeys = () => ({ keys: publicKeys() });

/**
 * Checks a receipt someone pasted or uploaded: is the signature valid for one
 * of this deployment's keys, and does it match the receipt on record for a
 * workspace the caller belongs to?
 */
export async function checkRevocationReceipt(principal: AuthenticatedPrincipal, document: unknown) {
  const result = verifyReceiptDocument(document);
  let onRecord: boolean | null = null;
  if (result.receiptId) {
    const row = await prisma.revocationReceipt.findUnique({ where: { id: result.receiptId }, select: { organizationId: true, bodySha256: true } });
    // The same check as reading the receipt, so a token scoped to one workspace learns nothing about another.
    const member = row && await assertOrgRole(principal, row.organizationId, "READER").then(() => true, () => false);
    const doc = document as { receipt?: unknown };
    onRecord = row && member ? row.bodySha256 === receiptSha256(doc.receipt) : null;
  }
  return { ...result, onRecord };
}

const positiveMinutes = (raw: string | undefined, fallback: number) => {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * Tells admins (email, Inbox, audit log and the LEASE_REVOCATION_STALLED
 * webhook) about database leases whose revocation still isn't confirmed a
 * while after it was asked for: until then the login may still work. Each
 * lease is reported once. Runs after every reaper sweep.
 */
export async function alertStalledRevocations(now = new Date()): Promise<number> {
  const minutes = positiveMinutes(process.env.AEGIS_REVOCATION_ALERT_MINUTES, 10);
  const stalled = await prisma.lease.findMany({
    where: {
      type: "POSTGRES_DYNAMIC", status: { in: ["REVOKING", "EXPIRING"] }, cleanupAlertedAt: null,
      cleanupRequestedAt: { lte: new Date(now.getTime() - minutes * 60_000) },
    },
    take: 100,
    include: { environment: { select: { name: true } }, databaseTarget: { select: { id: true, name: true } } },
  });
  let alerted = 0;
  for (const lease of stalled) {
    // Claim the alert first, so two API instances never both send it.
    const claimed = await prisma.lease.updateMany({ where: { id: lease.id, cleanupAlertedAt: null }, data: { cleanupAlertedAt: now } });
    if (!claimed.count) continue;
    const minutesPending = Math.round((now.getTime() - (lease.cleanupRequestedAt ?? now).getTime()) / 60_000);
    const details = {
      pgRoleName: lease.pgRoleName, holder: lease.issuedTo, environment: lease.environment.name,
      database: lease.databaseTarget?.name ?? null, reason: lease.revocationReason,
      requestedAt: lease.cleanupRequestedAt?.toISOString() ?? null, lastAttemptAt: lease.cleanupAttemptedAt?.toISOString() ?? null,
      minutesPending,
    };
    await recordAuditEvent({
      organizationId: lease.organizationId, projectId: lease.projectId, actor: "system:revocation-watch",
      action: "LEASE_REVOCATION_STALLED", targetId: lease.id, metadata: details,
    });
    dispatchProjectWebhooks(lease.projectId, "LEASE_REVOCATION_STALLED", { leaseId: lease.id, ...details }).catch(() => undefined);
    alerted++;
  }
  return alerted;
}

export async function listProjectLeases(
  principal: AuthenticatedPrincipal,
  projectId: string,
  pagination?: ListPagination,
  status?: Lease["status"]
) {
  assertServiceTokenScope(principal, projectId);

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  await assertOrgRole(principal, project.organizationId, "READER");

  const where = { projectId: project.id, status };
  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [leases, total] = await Promise.all([
    prisma.lease.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
      include: {
        environment: { select: { name: true } },
        databaseTarget: { select: { id: true, name: true } },
        receipt: { select: { id: true, createdAt: true } },
      },
    }),
    prisma.lease.count({ where }),
  ]);

  return {
    leases: leases.map(lease => ({ ...lease, verification: leaseVerification(lease) })),
    pagination: buildPagination(total, offset, limit),
    // Lets clients run countdowns on the server's clock instead of their own.
    serverTime: new Date().toISOString(),
  };
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Verified credential rotation for registered database targets.
// ALTER ROLE is transactional in PostgreSQL, so every failure path restores
// the previous password before the caller ever sees an error â€” and the test
// connection proves the new credential works BEFORE it is persisted.
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export async function rotateDatabaseTargetCredential(
  principal: AuthenticatedPrincipal,
  projectId: string,
  targetId: string
): Promise<{ rotated: boolean; newExpiresHint: string }> {
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(403, "Service tokens cannot rotate credentials", "FORBIDDEN");
  }

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "ADMIN");

  const target = await prisma.databaseTarget.findFirst({
    where: { id: targetId, projectId, isSandbox: false, disconnectRequestedAt: null },
  });
  if (!target) {
    throw new HttpError(404, "Database target not found", "NOT_FOUND");
  }

  if (target.connectorId) {
    throw new HttpError(409, "AegisLease never holds this database's admin password. Rotate it on the connector's host and update the connector's config.", "CONNECTOR_TARGET");
  }
  const currentUrl = await databaseTargetUrl(target, project.organizationId);

  const parsed = new URL(currentUrl);
  const adminUser = decodeURIComponent(parsed.username);
  if (!adminUser || !IDENTIFIER_REGEX.test(adminUser)) {
    throw new HttpError(400, "Target admin user is not a rotatable PostgreSQL role", "NOT_ROTATABLE");
  }

  const client = await targetClient(currentUrl, target.isSandbox);
  await client.connect();

  try {
    // 1. Prove the CURRENT credential still works before touching anything.
    await client.query("SELECT 1;");

    // 2. Mint the next password and apply it. ALTER ROLE is transactional, so
    //    a rollback restores the catalog; the current session stays authorized.
    const nextPassword = crypto.randomBytes(24).toString("base64url");
    await client.query(
      `ALTER ROLE ${quoteIdent(adminUser)} WITH PASSWORD ${quoteLiteral(nextPassword)};`
    );

    const candidateUrl = new URL(currentUrl);
    candidateUrl.password = nextPassword;
    const candidateUrlString = candidateUrl.toString();

    try {
      // 3. TEST: a brand-new connection must authenticate with the new password.
      const probe = await targetClient(candidateUrlString, target.isSandbox);
      await probe.connect();
      await probe.query("SELECT 1;");
      await probe.end().catch(() => undefined);

      // 4. COMMIT: persist the new URL (envelope-encrypted with the active KEK).
      const deploymentKek = keyring.getActiveKek();
      const envelope = encryptSecret(
        candidateUrlString,
        deploymentKek.hex,
        deploymentKek.version,
        "deployment"
      );
      await prisma.databaseTarget.update({
        where: { id: target.id, disconnectRequestedAt: null },
        data: { ...envelope },
      });
    } catch (probeErr) {
      // 5. ROLLBACK: the probe failed â€” restore the old password so the stored
      //    URL never goes stale.
      await client
        .query(
          `ALTER ROLE ${quoteIdent(adminUser)} WITH PASSWORD ${quoteLiteral(
            decodeURIComponent(parsed.password)
          )};`
        )
        .catch(() => undefined);
      throw new HttpError(
        502,
        "Rotation rolled back: the new credential failed verification. The stored admin URL is unchanged.",
        "ROTATION_ROLLED_BACK"
      );
    }

    await recordAuditEvent({
      organizationId: project.organizationId,
      projectId: project.id,
      actor: principal.email,
      action: "DB_TARGET_ROTATED",
      targetId: target.id,
      metadata: {
        targetName: target.name,
        adminUser,
        verified: true,
      },
    });

    dispatchProjectWebhooks(project.id, "DB_TARGET_ROTATED", {
      targetId: target.id,
      targetName: target.name,
      adminUser,
    }).catch(() => undefined);

    return { rotated: true, newExpiresHint: "stored credential replaced and verified" };
  } finally {
    await client.end().catch(() => undefined);
  }
}

// â”€â”€ Agent usage reporting (spend visibility for AI-agent proxy leases) â”€â”€â”€â”€â”€â”€

export async function disconnectDatabaseTarget(principal: AuthenticatedPrincipal, projectId: string, targetId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new HttpError(404, "Project not found", "NOT_FOUND");
  await assertOrgRole(principal, project.organizationId, "ADMIN");
  const audit = { organizationId: project.organizationId, projectId, actor: principal.email, targetId };
  const exists = await prisma.$transaction(async tx => {
    const started = await tx.databaseTarget.updateMany({
      where: { id: targetId, projectId, isSandbox: false, disconnectRequestedAt: null },
      data: { disconnectRequestedAt: new Date() },
    });
    if (started.count) await recordAuditEvent({ ...audit, action: "DB_TARGET_DISCONNECTING" }, tx);
    const target = await tx.databaseTarget.findFirst({ where: { id: targetId, projectId, isSandbox: false } });
    if (target) {
      // Commit every cleanup decision with the target fence. The reaper can resume even
      // if this request stops before reaching the first database connection.
      await tx.lease.updateMany({
        where: { databaseTargetId: targetId, type: "POSTGRES_DYNAMIC", status: { in: ["ACTIVE", "PROVISIONING"] } },
        data: { status: "REVOKING", revocationReason: "target_disconnect", cleanupActor: principal.email,
          cleanupRequestedAt: target.disconnectRequestedAt, cleanupTargetId: targetId },
      });
      return true;
    }
    const completed = await tx.auditLog.findFirst({ where: { projectId, targetId, action: "DB_TARGET_DISCONNECTED" } });
    if (!completed) throw new HttpError(404, "Customer database target not found", "NOT_FOUND");
    return false;
  });
  const disconnected = { targetId, status: "DISCONNECTED" };
  if (!exists) return disconnected;

  const leases = await prisma.lease.findMany({
    where: { databaseTargetId: targetId, type: "POSTGRES_DYNAMIC", status: { notIn: ["EXPIRED", "REVOKED"] } },
    select: { id: true },
  });
  try {
    for (const lease of leases) {
      await reapOrRevokeLease(lease.id, "REVOKED", principal.email, "target_disconnect");
    }
    const inventory = await inspectLeaseTarget(targetId);
    if (inventory.findings.length || inventory.unattributedRoleCount || inventory.hasUnattributedSession) {
      return { targetId, status: "PENDING", reason: "INVENTORY_REQUIRES_REVIEW" };
    }
  } catch {
    const completed = await prisma.auditLog.findFirst({ where: { projectId, targetId, action: "DB_TARGET_DISCONNECTED" } });
    if (completed) return disconnected;
    return { targetId, status: "PENDING", reason: "CLEANUP_UNVERIFIED" };
  }
  await prisma.$transaction(async tx => {
    // The foreign key becomes null on removal. Preserve the target identity for historical leases too.
    await tx.lease.updateMany({ where: { databaseTargetId: targetId, cleanupTargetId: null },
      data: { cleanupTargetId: targetId } });
    const removed = await tx.databaseTarget.deleteMany({
      where: { id: targetId, projectId, disconnectRequestedAt: { not: null } },
    });
    if (removed.count) {
      await recordAuditEvent({ ...audit, action: "DB_TARGET_DISCONNECTED" }, tx);
    } else {
      const completed = await tx.auditLog.findFirst({ where: { projectId, targetId, action: "DB_TARGET_DISCONNECTED" } });
      if (!completed) throw new HttpError(409, "Target removal could not be verified", "TARGET_REMOVAL_UNVERIFIED");
    }
  });
  return disconnected;
}

export async function getLeaseUsage(principal: AuthenticatedPrincipal, leaseId: string) {
  const lease = await prisma.lease.findUnique({ where: { id: leaseId } });
  if (!lease) {
    throw new HttpError(404, "Lease not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, lease.organizationId, "READER");

  if (lease.type !== "SCOPED_PROXY") {
    throw new HttpError(400, "Usage reporting is available for scoped proxy leases", "NOT_A_PROXY_LEASE");
  }

  const usage = await getScopedProxyUsage(leaseId);
  return {
    leaseId,
    issuedTo: lease.issuedTo,
    status: lease.status,
    expiresAt: lease.expiresAt,
    labels: lease.labels,
    // Usage becomes unavailable once Redis drops the retained proxy metadata.
    usedRequests: usage?.usedRequests ?? null,
    remainingRequests: usage?.remainingRequests ?? null,
    maxRequests: usage?.maxRequests ?? null,
    meter: usage?.meter ?? null,
    costPerRequestUsd: usage?.costPerRequestUsd ?? null,
    spendCapUsd: usage?.spendCapUsd ?? null,
    maxCostPerCallUsd: usage?.maxCostPerCallUsd ?? null,
    // Settled cost of finished calls, from the provider's token usage.
    spentUsd: usage?.spentUsd ?? null,
    denials: usage?.denials ?? null,
    secretEcho: usage?.secretEcho ?? false,
    // Held for calls still in flight.
    reservedUsd: usage?.reservedUsd ?? null,
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
    unmeteredCalls: usage?.unmeteredCalls ?? null,
  };
}

export async function getProjectAgentUsage(
  principal: AuthenticatedPrincipal,
  projectId: string
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "READER");

  const leases = await prisma.lease.findMany({
    where: { projectId, type: "SCOPED_PROXY", status: "ACTIVE" },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      issuedTo: true,
      labels: true,
      agentIdentityId: true,
      ttlSeconds: true,
      expiresAt: true,
      createdAt: true,
    },
  });

  const identities = await prisma.agentIdentity.findMany({
    where: { projectId },
    select: { id: true, name: true, description: true },
  });
  const identityById = new Map(identities.map((i) => [i.id, i]));

  const agents = new Map<
    string,
    {
      agentId: string | null;
      name: string;
      totalUsed: number;
      totalRemaining: number;
      totalSpentUsd: number;
      activeLeases: number;
      leases: Array<{
        leaseId: string;
        /** Token labels stay available when the live usage counters expire. */
        labels: string[];
        usedRequests: number | null;
        remainingRequests: number | null;
        maxRequests: number | null;
        /** Settled cost: provider token usage, or the fixed price per request. */
        spentUsd: number | null;
        denials: NonNullable<Awaited<ReturnType<typeof getScopedProxyUsage>>>["denials"] | null;
        secretEcho: boolean;
        reservedUsd: number | null;
        spendCapUsd: number | null;
        meter: "tokens" | "requests" | null;
        inputTokens: number | null;
        outputTokens: number | null;
        expiresAt: Date;
      }>;
    }
  >();

  const usages = await Promise.all(leases.map((lease) => getScopedProxyUsage(lease.id)));
  for (const [i, lease] of leases.entries()) {
    const usage = usages[i];
    const identity = lease.agentIdentityId
      ? identityById.get(lease.agentIdentityId)
      : undefined;
    const groupKey = lease.agentIdentityId ?? lease.issuedTo ?? "unknown";
    const displayName = identity?.name ?? lease.issuedTo ?? "unknown";
    const agent = agents.get(groupKey) ?? {
      agentId: lease.agentIdentityId ?? null,
      name: displayName,
      totalUsed: 0,
      totalRemaining: 0,
      totalSpentUsd: 0,
      activeLeases: 0,
      leases: [],
    };
    agent.leases.push({
      leaseId: lease.id,
      labels: lease.labels,
      usedRequests: usage?.usedRequests ?? null,
      remainingRequests: usage?.remainingRequests ?? null,
      maxRequests: usage?.maxRequests ?? null,
      spentUsd: usage?.spentUsd ?? null,
      denials: usage?.denials ?? null,
      secretEcho: usage?.secretEcho ?? false,
      reservedUsd: usage?.reservedUsd ?? null,
      spendCapUsd: usage?.spendCapUsd ?? null,
      meter: usage?.meter ?? null,
      inputTokens: usage?.inputTokens ?? null,
      outputTokens: usage?.outputTokens ?? null,
      expiresAt: lease.expiresAt,
    });
    if (usage) {
      agent.totalUsed += usage.usedRequests;
      agent.totalRemaining += usage.remainingRequests;
      agent.totalSpentUsd += usage.spentUsd;
    }
    agent.activeLeases += 1;
    agents.set(groupKey, agent);
  }

  return {
    agents: [...agents.values()].sort((a, b) => b.totalSpentUsd - a.totalSpentUsd || b.totalUsed - a.totalUsed),
    generatedAt: new Date().toISOString(),
  };
}
