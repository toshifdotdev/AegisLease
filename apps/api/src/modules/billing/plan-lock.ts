import type { Prisma } from "@prisma/client";
import { lowestPlanWith, PLAN_QUOTAS, type PlanQuota, type PlanTier } from "@aegislease/shared";
import { HttpError } from "../../utils/http-error";

type FeatureFlag = { [K in keyof PlanQuota]: PlanQuota[K] extends boolean ? K : never }[keyof PlanQuota];

const PLAN_NAME: Record<PlanTier, string> = { SPARK: "Spark", WARD: "Ward", SHIELD: "Shield", CITADEL: "Citadel" };

// All count-and-create paths take the same workspace lock as a concurrent plan change.
export async function lockWorkspacePlan(tx: Prisma.TransactionClient, organizationId: string) {
  const [organization] = await tx.$queryRaw<{ planTier: keyof typeof PLAN_QUOTAS }[]>
    `SELECT "planTier" FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
  if (!organization) {
    throw new HttpError(404, "Organization not found", "NOT_FOUND");
  }
  return { tier: organization.planTier, quota: PLAN_QUOTAS[organization.planTier] };
}

/** Refuses a feature the workspace's plan doesn't include, naming the plan that does. */
export function assertPlanFeature(tier: PlanTier, flag: FeatureFlag, feature: string) {
  if (PLAN_QUOTAS[tier][flag]) return;
  const needed = PLAN_NAME[lowestPlanWith((quota) => quota[flag])];
  throw new HttpError(403, `${feature} need the ${needed} plan or higher.`, "PLAN_QUOTA_EXCEEDED");
}
