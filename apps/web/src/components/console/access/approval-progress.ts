import type { AccessApprovalProgress } from "@/components/dashboard/types";

export function approvalProgressLabel(request: AccessApprovalProgress) {
  if (request.approvalsRequired !== 2) return null;
  const received = request.approvalsReceived ?? 0;
  const first = request.firstApprovedBy?.name;
  return `${received} of 2 approvals${first ? ` · First by ${first}` : ""}`;
}
