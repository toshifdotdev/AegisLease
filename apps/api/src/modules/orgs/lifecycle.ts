import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import { assertOrgRole, type AuthenticatedPrincipal } from "../auth/auth.middleware";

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
