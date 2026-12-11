import type { OrgRole } from "@aegislease/shared";

export function accessReviewPermissions(
  role: OrgRole,
  reviewerId: string,
  requesterId: string,
  approverIds: readonly string[],
) {
  const admin = role === "ADMIN" || role === "OWNER";
  const ownRequest = reviewerId === requesterId;
  return {
    canApprove: admin && !ownRequest && (approverIds.length === 0 || approverIds.includes(reviewerId)),
    canDeny: admin && (!ownRequest || role === "OWNER"),
  };
}
