import type { OrgRole } from "@aegislease/shared";

/**
 * Who may decide a break-glass request.
 * - No named approvers: any admin or owner approves someone else's request, and an
 *   owner may still approve their own (a one-owner workspace has nobody else).
 * - Named approvers: only a named admin or owner approves, and never their own request.
 */
export function accessReviewPermissions(
  role: OrgRole,
  reviewerId: string,
  requesterId: string,
  approverIds: readonly string[],
) {
  const admin = role === "ADMIN" || role === "OWNER";
  const ownRequest = reviewerId === requesterId;
  const named = approverIds.length > 0;
  return {
    canApprove: admin && (named ? !ownRequest && approverIds.includes(reviewerId) : !ownRequest || role === "OWNER"),
    canDeny: admin && (!ownRequest || role === "OWNER"),
  };
}
