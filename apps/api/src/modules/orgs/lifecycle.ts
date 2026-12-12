import type { DisableTwoFactorInput } from "@aegislease/shared";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { markLeasesRevokedInRedisBulk } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import { assertOrgRole, type AuthenticatedPrincipal } from "../auth/auth.middleware";
import { reauthenticate, requireJwtPrincipal } from "../auth/auth.service";
import { deleteMediaObject, readMediaStorageConfig } from "../media/storage";

type Tx = Prisma.TransactionClient;

// A parent FOR UPDATE conflicts with the FK key-share lock on new children.
// Count only after acquiring it, so a concurrent issue cannot slip past deletion.
async function deletionBlockers(tx: Tx, scope: { projectId: string } | { organizationId: string }) {
  const leases = await tx.lease.groupBy({
    by: ["type"], where: { ...scope, status: { notIn: ["EXPIRED", "REVOKED"] } }, _count: true,
  });
  const databases = await tx.databaseTarget.count({
    where: { isSandbox: false, ...("projectId" in scope ? scope : { project: scope }) },
  });
  return [
    ...leases.map(({ type, _count }) => ({ kind: type, count: _count })),
    { kind: "databases", count: databases },
  ].filter(b => b.count);
}

export async function changeProject(principal: AuthenticatedPrincipal, projectId: string, name?: string) {
  try {
    return await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
      const project = await tx.project.findUnique({ where: { id: projectId } });
      if (!project) throw new HttpError(404, "Project not found", "NOT_FOUND");
      const { organizationId } = project;
      await assertOrgRole(principal, organizationId, "ADMIN", tx);
      const context = { organizationId, projectId, actor: principal.email, targetId: projectId };
      if (name !== undefined) {
        const updated = await tx.project.update({ where: { id: projectId }, data: { name }, select: { id: true, name: true } });
        await recordAuditEvent({ ...context, action: "PROJECT_RENAMED", metadata: { name, previousName: project.name } }, tx);
        return updated;
      }
      const blockers = await deletionBlockers(tx, { projectId });
      const pending = await tx.accessRequest.count({ where: { projectId, status: "PENDING" } });
      if (pending) blockers.push({ kind: "requests", count: pending });
      if (blockers.length) throw new HttpError(409, "Resolve these items before deleting the project.", "PROJECT_BLOCKED", blockers);

      await recordAuditEvent({ ...context, action: "PROJECT_DELETED", metadata: { name: project.name } }, tx);
      await tx.project.delete({ where: { id: projectId } });
      return { deleted: true };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new HttpError(409, "This workspace already has a project with that name.", "PROJECT_NAME_TAKEN");
    }
    throw error;
  }
}

async function lockWorkspace(tx: Tx, organizationId: string) {
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
}

async function otherOwner(tx: Tx, organizationId: string, userId: string) {
  return tx.orgMember.findFirst({
    where: { organizationId, role: "OWNER", userId: { not: userId }, user: { deactivatedAt: null } },
    select: { id: true },
  });
}

// Browser sessions span workspaces. Membership gates each request and the live
// audit stream. Invalidate workspace credentials even if the user later rejoins.
async function revokeCredentials(tx: Tx, userId: string, organizationId?: string) {
  const revokedAt = new Date();
  const personal = await tx.apiToken.updateMany({ where: { userId, organizationId, revokedAt: null }, data: { revokedAt } });
  const service = await tx.serviceToken.updateMany({ where: { createdByUserId: userId, organizationId, revokedAt: null }, data: { revokedAt } });
  const proxies = await tx.lease.findMany({
    where: { organizationId, createdByUserId: userId, type: "SCOPED_PROXY", status: "ACTIVE" },
    select: { id: true, expiresAt: true },
  });
  if (proxies.length) {
    const ids = proxies.map(p => p.id);
    const ttl = proxies.reduce((max, p) => Math.max(max, Math.ceil((p.expiresAt.getTime() - Date.now()) / 1000)), 86400);
    await markLeasesRevokedInRedisBulk(ids, ttl);
    await tx.lease.updateMany({
      where: { id: { in: ids }, status: "ACTIVE" },
      data: { status: "REVOKED", revokedAt, revocationReason: organizationId ? "member_left" : "account_deleted" },
    });
  }
  return { personal: personal.count, service: service.count, proxies: proxies.length };
}

export async function leaveWorkspace(principal: AuthenticatedPrincipal, organizationId: string) {
  requireJwtPrincipal(principal);
  const { userId } = principal;
  return prisma.$transaction(async tx => {
    await lockWorkspace(tx, organizationId);
    const { membership } = await assertOrgRole(principal, organizationId, "READER", tx);
    if (membership.role === "OWNER" && !await otherOwner(tx, organizationId, userId)) {
      throw new HttpError(409, "You are the last owner. Transfer ownership or delete this workspace before leaving.", "LAST_OWNER");
    }
    const revoked = await revokeCredentials(tx, userId, organizationId);
    await tx.orgMember.delete({ where: { id: membership.id } });
    await recordAuditEvent({
      organizationId, actor: principal.email, action: "MEMBER_LEFT", targetId: userId,
      metadata: { role: membership.role, revoked },
    }, tx);
    return { left: true };
  });
}

async function removeImage(key: string | null) {
  const cfg = readMediaStorageConfig();
  if (cfg && key) await deleteMediaObject(cfg, key);
}

export async function deleteWorkspace(principal: AuthenticatedPrincipal, organizationId: string, input: DisableTwoFactorInput) {
  requireJwtPrincipal(principal);
  await assertOrgRole(principal, organizationId, "OWNER");
  const logoKey = await prisma.$transaction(async tx => {
    await reauthenticate(tx, principal, input);
    await lockWorkspace(tx, organizationId);
    const { organization } = await assertOrgRole(principal, organizationId, "OWNER", tx);
    // Targets reference projects, so lock those parents too before counting.
    await tx.$queryRaw`SELECT id FROM "Project" WHERE "organizationId" = ${organizationId} ORDER BY id FOR UPDATE`;
    const blockers = await deletionBlockers(tx, { organizationId });
    const connectors = await tx.databaseConnector.count({ where: { organizationId, revokedAt: null } });
    if (connectors) blockers.push({ kind: "connectors", count: connectors });
    if ((organization.planTier !== "SPARK" || organization.dodoSubscriptionId) &&
        ["active", "past_due"].includes(organization.subscriptionStatus)) {
      blockers.push({ kind: "subscription", count: 1 });
    }
    if (blockers.length) throw new HttpError(409, "Resolve these items across all projects before deleting the workspace.", "WORKSPACE_BLOCKED", blockers);

    await tx.organization.update({ where: { id: organizationId }, data: { orgKekEnvelope: null } });
    await tx.organization.delete({ where: { id: organizationId } });
    await recordAuditEvent({ actor: principal.email, action: "ORG_DELETED", targetId: organizationId }, tx);
    return organization.logoKey;
  });
  await removeImage(logoKey);
  return { deleted: true };
}
