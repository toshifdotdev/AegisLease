import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import { assertOrgRole, type AuthenticatedPrincipal } from "../auth/auth.middleware";

const eligibleMembers = (organizationId: string) => ({
  organizationId,
  role: { in: ["OWNER", "ADMIN"] },
  user: { deactivatedAt: null },
}) satisfies Prisma.OrgMemberWhereInput;

async function authorizeSettings(principal: AuthenticatedPrincipal, projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new HttpError(404, "Project not found", "NOT_FOUND");
  await assertOrgRole(principal, project.organizationId, "ADMIN");
  return project;
}

export async function getEmergencyApprovers(principal: AuthenticatedPrincipal, projectId: string) {
  const project = await authorizeSettings(principal, projectId);
  const candidates = await prisma.orgMember.findMany({
    where: eligibleMembers(project.organizationId),
    select: { role: true, user: { select: { id: true, name: true, email: true } } },
    orderBy: { user: { email: "asc" } },
  });
  return { approverIds: project.emergencyApproverIds, candidates };
}

export async function updateEmergencyApprovers(principal: AuthenticatedPrincipal, projectId: string, approverIds: string[]) {
  const project = await authorizeSettings(principal, projectId);
  const next = [...approverIds].sort();
  return prisma.$transaction(async (tx) => {
    // Approvals take a shared lock on this row for the entire decision.
    const [policy] = await tx.$queryRaw<Array<{ emergencyApproverIds: string[] }>>`
      SELECT "emergencyApproverIds" FROM "Project" WHERE id = ${projectId} FOR NO KEY UPDATE
    `;
    if (!policy) throw new HttpError(404, "Project not found", "NOT_FOUND");
    await assertOrgRole(principal, project.organizationId, "ADMIN", tx);
    const eligible = await tx.orgMember.count({
      where: { ...eligibleMembers(project.organizationId), userId: { in: next } },
    });
    if (eligible !== next.length) {
      throw new HttpError(400, "Select active workspace admins or owners", "INVALID_EMERGENCY_APPROVER");
    }
    const previous = [...policy.emergencyApproverIds].sort();
    if (previous.length !== next.length || previous.some((id, i) => id !== next[i])) {
      await tx.project.update({ where: { id: projectId }, data: { emergencyApproverIds: next } });
      await recordAuditEvent({
        organizationId: project.organizationId,
        projectId,
        targetId: projectId,
        actor: principal.email,
        action: "EMERGENCY_APPROVERS_UPDATED",
        metadata: { previousApproverIds: previous, approverIds: next },
      }, tx);
    }
    return { approverIds: next };
  }, { timeout: 45_000 });
}
