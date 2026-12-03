import type { Prisma } from "@prisma/client";
import { PLAN_QUOTAS } from "@aegislease/shared";
import { HttpError } from "../../utils/http-error";

// All count-and-create paths take the same workspace lock as a concurrent plan change.
export async function lockWorkspacePlan(tx: Prisma.TransactionClient, organizationId: string) {
  const [organization] = await tx.$queryRaw<{ planTier: keyof typeof PLAN_QUOTAS }[]>
    `SELECT "planTier" FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
  if (!organization) {
    throw new HttpError(404, "Organization not found", "NOT_FOUND");
  }
  return { tier: organization.planTier, quota: PLAN_QUOTAS[organization.planTier] };
}
