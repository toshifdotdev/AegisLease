import { expect, it } from "vitest";
import { accessReviewPermissions } from "../src/modules/jit/review-policy";

it.each(["OWNER", "ADMIN"] as const)("allows another person's approval when the list is empty for %s", (role) => {
  expect(accessReviewPermissions(role, "reviewer", "requester", [])).toEqual({ canApprove: true, canDeny: true });
});

it("restricts approvals to named reviewers while preserving denial permission", () => {
  expect(accessReviewPermissions("OWNER", "owner", "requester", ["admin"])).toEqual({ canApprove: false, canDeny: true });
  expect(accessReviewPermissions("ADMIN", "admin", "requester", ["admin"])).toEqual({ canApprove: true, canDeny: true });
  expect(accessReviewPermissions("DEVELOPER", "former-admin", "requester", ["former-admin"])).toEqual({ canApprove: false, canDeny: false });
});

it("keeps owner self-approval on an empty list and forbids self-approval once approvers are named", () => {
  expect(accessReviewPermissions("OWNER", "owner", "owner", [])).toEqual({ canApprove: true, canDeny: true });
  expect(accessReviewPermissions("ADMIN", "admin", "admin", [])).toEqual({ canApprove: false, canDeny: false });
  expect(accessReviewPermissions("OWNER", "owner", "owner", ["owner"])).toEqual({ canApprove: false, canDeny: true });
  expect(accessReviewPermissions("ADMIN", "admin", "admin", ["admin"])).toEqual({ canApprove: false, canDeny: false });
});
