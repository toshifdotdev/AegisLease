import type { Prisma } from "@prisma/client";
import type { EnvironmentName, OrgRole } from "@aegislease/shared";

/**
 * True when nobody but `userId` could review a request: the workspace has no other
 * active owner or admin. Only then may an owner approve their own request.
 */
export async function isSoleReviewer(db: Pick<Prisma.TransactionClient, "orgMember">, organizationId: string, userId: string) {
  const others = await db.orgMember.count({ where: {
    organizationId, userId: { not: userId }, role: { in: ["OWNER", "ADMIN"] }, user: { deactivatedAt: null },
  } });
  return others === 0;
}

export function accessApprovalProgress(
  request: { environmentName: EnvironmentName; status: string; firstApprovedAt: Date | null },
  prodRequiresTwoApprovals: boolean,
) {
  // A recorded first vote keeps the two-person requirement attached to the request.
  const hasFirstApproval = request.firstApprovedAt !== null;
  const approvalsRequired = request.environmentName === "prod"
    && (hasFirstApproval || (request.status === "PENDING" && prodRequiresTwoApprovals)) ? 2 : 1;
  return {
    approvalsRequired,
    approvalsReceived: request.status === "APPROVED" ? approvalsRequired : Number(hasFirstApproval),
  };
}

/**
 * Who may decide a break-glass request.
 * - No named approvers: any admin or owner approves someone else's request. An owner
 *   approves their own only when nobody else could (`soleReviewer`: no other active
 *   admin or owner in the workspace), and the approval is audited as self-approved.
 * - Named approvers: only a named admin or owner approves, and never their own request.
 * - Two-person review: the requester and the first reviewer cannot approve the next step.
 */
export function accessReviewPermissions(
  role: OrgRole,
  reviewerId: string,
  requesterId: string,
  approverIds: readonly string[],
  approval: { approvalsRequired: number; firstApprovedByUserId: string | null; soleReviewer?: boolean } = {
    approvalsRequired: 1, firstApprovedByUserId: null,
  },
) {
  const admin = role === "ADMIN" || role === "OWNER";
  const ownRequest = reviewerId === requesterId;
  const named = approverIds.length > 0;
  const canApproveOwnRequest = !named && approval.approvalsRequired === 1 && role === "OWNER" && approval.soleReviewer === true;
  return {
    canApprove: admin && (!ownRequest || canApproveOwnRequest)
      && (!named || approverIds.includes(reviewerId)) && approval.firstApprovedByUserId !== reviewerId,
    canDeny: admin && (!ownRequest || role === "OWNER"),
  };
}
