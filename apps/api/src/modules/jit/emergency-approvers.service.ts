import type { Prisma } from "@prisma/client";
import type { UpdateEmergencyApproversInput } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import { assertOrgRole, type AuthenticatedPrincipal } from "../auth/auth.middleware";
import { assertPlanFeature } from "../billing/plan-lock";

const eligibleMembers = (organizationId: string) => ({
  organizationId,
  role: { in: ["OWNER", "ADMIN"] },
  user: { deactivatedAt: null },
}) satisfies Prisma.OrgMemberWhereInput;

// Admins can see the list. Only owners change it: an admin who could edit it
// could add themselves and approve, which would make the list meaningless.
const EDIT_ROLE = "OWNER";

async function authorizeSettings(principal: AuthenticatedPrincipal, projectId: string, minimumRole: "ADMIN" | typeof EDIT_ROLE) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new HttpError(404, "Project not found", "NOT_FOUND");
  const { membership } = await assertOrgRole(principal, project.organizationId, minimumRole);
  return { project, membership };
}

export async function getEmergencyApprovers(principal: AuthenticatedPrincipal, projectId: string) {
  const { project, membership } = await authorizeSettings(principal, projectId, "ADMIN");
  const candidates = await prisma.orgMember.findMany({
    where: eligibleMembers(project.organizationId),
    select: { role: true, user: { select: { id: true, name: true, email: true } } },
    orderBy: { user: { email: "asc" } },
  });
  return { approverIds: project.emergencyApproverIds, prodRequiresTwoApprovals: project.prodRequiresTwoApprovals, candidates, canEdit: membership.role === EDIT_ROLE };
}

export async function updateEmergencyApprovers(principal: AuthenticatedPrincipal, projectId: string, input: UpdateEmergencyApproversInput) {
  const { project } = await authorizeSettings(principal, projectId, EDIT_ROLE);
  return prisma.$transaction(async (tx) => {
    // Approvals take a shared lock on this row for the entire decision.
    const [policy] = await tx.$queryRaw<Array<{ emergencyApproverIds: string[]; prodRequiresTwoApprovals: boolean }>>`
      SELECT "emergencyApproverIds", "prodRequiresTwoApprovals" FROM "Project" WHERE id = ${projectId} FOR NO KEY UPDATE
    `;
    if (!policy) throw new HttpError(404, "Project not found", "NOT_FOUND");
    const { organization } = await assertOrgRole(principal, project.organizationId, EDIT_ROLE, tx);
    const previous = [...policy.emergencyApproverIds].sort();
    const next = input.approverIds === undefined ? previous : [...input.approverIds].sort();
    const listChanged = previous.length !== next.length || previous.some((id, i) => id !== next[i]);
    const prodRequiresTwoApprovals = input.prodRequiresTwoApprovals ?? policy.prodRequiresTwoApprovals;
    const thresholdChanged = prodRequiresTwoApprovals !== policy.prodRequiresTwoApprovals;
    // Clearing a policy stays possible on any plan. A saved policy keeps applying after a downgrade.
    if ((listChanged && next.length > 0) || (thresholdChanged && prodRequiresTwoApprovals)) {
      assertPlanFeature(organization.planTier, "allowApprovalPolicies", "Approval policies");
    }
    if (listChanged) {
      const eligible = await tx.orgMember.count({ where: { ...eligibleMembers(project.organizationId), userId: { in: next } } });
      if (eligible !== next.length) {
        throw new HttpError(400, "Select active workspace admins or owners", "INVALID_EMERGENCY_APPROVER");
      }
    }
    if (prodRequiresTwoApprovals && (listChanged || thresholdChanged)) {
      // With fewer than two possible reviewers, no production request could ever be approved.
      const pool = next.length > 0 ? next.length : await tx.orgMember.count({ where: eligibleMembers(project.organizationId) });
      if (pool < 2) {
        throw new HttpError(400, "Two approvals need at least two possible approvers. Name two or more people, or leave the list empty in a workspace with two or more admins or owners.", "TOO_FEW_EMERGENCY_APPROVERS");
      }
    }
    if (listChanged || thresholdChanged) {
      await tx.project.update({ where: { id: projectId }, data: { emergencyApproverIds: next, prodRequiresTwoApprovals } });
    }
    if (listChanged) {
      await recordAuditEvent({
        organizationId: project.organizationId,
        projectId,
        targetId: projectId,
        actor: principal.email,
        action: "EMERGENCY_APPROVERS_UPDATED",
        metadata: { previousApproverIds: previous, approverIds: next },
      }, tx);
    }
    if (thresholdChanged) {
      await recordAuditEvent({
        organizationId: project.organizationId,
        projectId,
        targetId: projectId,
        actor: principal.email,
        action: "PROD_APPROVAL_POLICY_UPDATED",
        metadata: { prodRequiresTwoApprovals },
      }, tx);
    }
    return { approverIds: next, prodRequiresTwoApprovals };
  }, { timeout: 45_000 });
}
