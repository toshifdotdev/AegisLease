import type { DatabaseTarget, Prisma } from "@prisma/client";
import type { EnvironmentName } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";

export function assertDatabaseTargetEnvironment(
  target: Pick<DatabaseTarget, "environmentName" | "disconnectRequestedAt">,
  environment: EnvironmentName,
) {
  if (target.disconnectRequestedAt) {
    throw new HttpError(409, "PostgreSQL target is disconnecting", "TARGET_UNAVAILABLE");
  }
  if (target.environmentName === null) {
    throw new HttpError(409, "An admin must assign this PostgreSQL target to an environment", "DB_TARGET_UNASSIGNED");
  }
  if (target.environmentName !== environment) {
    throw new HttpError(403, "The PostgreSQL target belongs to a different environment", "DB_TARGET_ENVIRONMENT_MISMATCH");
  }
}

export async function findDatabaseTargetForEnvironment(projectId: string, environment: EnvironmentName, targetId?: string) {
  const target = await prisma.databaseTarget.findFirst({
    where: {
      projectId,
      isSandbox: false,
      ...(targetId ? { id: targetId } : { environmentName: environment, disconnectRequestedAt: null }),
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (!target) {
    throw new HttpError(400, "No matching PostgreSQL target is available in this environment", "NO_DB_TARGET");
  }
  assertDatabaseTargetEnvironment(target, environment);
  return target;
}

// Share the same target row lock with assignment and disconnect before granting access.
export async function lockBoundDatabaseTarget(
  tx: Prisma.TransactionClient,
  targetId: string,
  projectId: string,
  environmentId: string,
  isSandbox: boolean,
) {
  const targets = await tx.$queryRaw<{ id: string }[]>`
    SELECT target.id FROM "DatabaseTarget" AS target
    JOIN "Environment" AS env ON env."projectId" = target."projectId" AND env.name = target."environmentName"
    WHERE target.id = ${targetId} AND target."projectId" = ${projectId} AND env.id = ${environmentId}
      AND target."isSandbox" = ${isSandbox} AND target."disconnectRequestedAt" IS NULL
    FOR SHARE OF target`;
  if (!targets.length) {
    throw new HttpError(409, "PostgreSQL target is unavailable in this environment", "TARGET_UNAVAILABLE");
  }
}
