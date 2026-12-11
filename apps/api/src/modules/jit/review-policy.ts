import type { EnvironmentName, OrgRole } from "@aegislease/shared";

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
 * - No named approvers: any admin or owner approves someone else's request, and an
 *   owner may still approve their own (a one-owner workspace has nobody else).
 * - Named approvers: only a named admin or owner approves, and never their own request.
 * - Two-person review: the requester and the first reviewer cannot approve the next step.
 */
export function accessReviewPermissions(
  role: OrgRole,
  reviewerId: string,
  requesterId: string,
  approverIds: readonly string[],
  approval: { approvalsRequired: number; firstApprovedByUserId: string | null } = {
    approvalsRequired: 1, firstApprovedByUserId: null,
  },
) {
  const admin = role === "ADMIN" || role === "OWNER";
  const ownRequest = reviewerId === requesterId;
  const named = approverIds.length > 0;
  const canApproveOwnRequest = !named && approval.approvalsRequired === 1 && role === "OWNER";
  return {
    canApprove: admin && (!ownRequest || canApproveOwnRequest)
      && (!named || approverIds.includes(reviewerId)) && approval.firstApprovedByUserId !== reviewerId,
    canDeny: admin && (!ownRequest || role === "OWNER"),
  };
}
