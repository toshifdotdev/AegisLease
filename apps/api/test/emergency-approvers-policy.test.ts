import { expect, it } from "vitest";
import { accessApprovalProgress, accessReviewPermissions } from "../src/modules/jit/review-policy";

it.each(["OWNER", "ADMIN"] as const)("allows another person's approval when the list is empty for %s", (role) => {
  expect(accessReviewPermissions(role, "reviewer", "requester", [])).toEqual({ canApprove: true, canDeny: true });
});

it("restricts approvals to named reviewers while preserving denial permission", () => {
  expect(accessReviewPermissions("OWNER", "owner", "requester", ["admin"])).toEqual({ canApprove: false, canDeny: true });
  expect(accessReviewPermissions("ADMIN", "admin", "requester", ["admin"])).toEqual({ canApprove: true, canDeny: true });
  expect(accessReviewPermissions("DEVELOPER", "former-admin", "requester", ["former-admin"])).toEqual({ canApprove: false, canDeny: false });
});

it("lets an owner approve their own request only when nobody else can, and never once approvers are named", () => {
  const alone = { approvalsRequired: 1, firstApprovedByUserId: null, soleReviewer: true };
  expect(accessReviewPermissions("OWNER", "owner", "owner", [], alone)).toEqual({ canApprove: true, canDeny: true });
  expect(accessReviewPermissions("OWNER", "owner", "owner", [])).toEqual({ canApprove: false, canDeny: true });
  expect(accessReviewPermissions("ADMIN", "admin", "admin", [], alone)).toEqual({ canApprove: false, canDeny: false });
  expect(accessReviewPermissions("ADMIN", "admin", "admin", [])).toEqual({ canApprove: false, canDeny: false });
  expect(accessReviewPermissions("OWNER", "owner", "owner", ["owner"])).toEqual({ canApprove: false, canDeny: true });
  expect(accessReviewPermissions("ADMIN", "admin", "admin", ["admin"])).toEqual({ canApprove: false, canDeny: false });
});

it("requires diversity in a two-person review in addition to named eligibility", () => {
  const first = { approvalsRequired: 2, firstApprovedByUserId: null };
  const second = { approvalsRequired: 2, firstApprovedByUserId: "admin" };
  expect(accessReviewPermissions("OWNER", "owner", "owner", [], first).canApprove).toBe(false);
  expect(accessReviewPermissions("ADMIN", "admin", "requester", ["admin"], second).canApprove).toBe(false);
  expect(accessReviewPermissions("OWNER", "owner", "requester", ["admin"], second).canApprove).toBe(false);
  expect(accessReviewPermissions("OWNER", "owner", "requester", ["owner", "admin"], second).canApprove).toBe(true);
  expect(accessReviewPermissions("ADMIN", "admin", "requester", ["admin"], second).canDeny).toBe(true);
});

it("keeps a recorded two-person review in force and preserves completed single approvals", () => {
  const pending = { environmentName: "prod", status: "PENDING", firstApprovedAt: null } as const;
  expect(accessApprovalProgress(pending, false)).toEqual({ approvalsRequired: 1, approvalsReceived: 0 });
  expect(accessApprovalProgress(pending, true)).toEqual({ approvalsRequired: 2, approvalsReceived: 0 });
  expect(accessApprovalProgress({ ...pending, firstApprovedAt: new Date(0) }, false)).toEqual({ approvalsRequired: 2, approvalsReceived: 1 });
  expect(accessApprovalProgress({ ...pending, status: "APPROVED" }, true)).toEqual({ approvalsRequired: 1, approvalsReceived: 1 });
  for (const environmentName of ["dev", "staging"] as const) {
    expect(accessApprovalProgress({ ...pending, environmentName }, true)).toEqual({ approvalsRequired: 1, approvalsReceived: 0 });
  }
});
