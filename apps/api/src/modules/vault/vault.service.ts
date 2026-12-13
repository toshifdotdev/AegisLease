import { lockWorkspacePlan } from "../billing/plan-lock";
import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { withTransactionRetry } from "../../utils/transaction-retry";
import {
  PLAN_QUOTAS,
  type BulkImportSecretsInput,
  type CreateEnvBundleLeaseInput,
  type CreateSecretInput,
  type EnvironmentName,
  type RollbackSecretInput,
  type RotateMasterKekInput,
  type UpdateEnvironmentPolicyInput,
  type UpsertPersonalOverrideInput,
} from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { registerActiveLeaseInRedis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { parseListPagination, buildPagination, type ListPagination } from "../../utils/pagination";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  assertServiceTokenScope,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import {
  decryptSecret,
  encryptSecret,
  rotateEnvelopeKek,
  type SecretEnvelope,
} from "../crypto/envelope";
import { keyring } from "../crypto/keyring";
import { envelopeKekResolver, getOrgKek, resolveEnvelopeKek } from "../crypto/org-kek";
import { scheduleLeaseExpiryJob } from "../reaper/reaper.queue";
import { dispatchProjectWebhooks } from "../webhooks/webhook.service";
import {
  formatSecretsAsDotenv,
  parseDotenvContent,
  resolveSecretInterpolations,
} from "./dotenv-utils";

export async function listOrganizationProjects(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  pagination?: ListPagination
) {
  await assertOrgRole(principal, organizationId, "READER");

  const where = {
    organizationId,
    ...(principal.scopedProjectId ? { id: principal.scopedProjectId } : {}),
  };
  const targetScope = principal.scopedEnvironment
    ? { environmentName: principal.scopedEnvironment, isSandbox: false }
    : undefined;
  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [projects, total] = await Promise.all([
    prisma.project.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
      include: {
        environments: {
          where: principal.scopedEnvironment ? { name: principal.scopedEnvironment } : undefined,
          include: {
            _count: { select: { secrets: true, leases: true } },
          },
        },
        databaseTargets: {
          where: targetScope,
          select: {
            id: true,
            name: true,
            environmentName: true,
            disconnectRequestedAt: true,
            defaultSchema: true,
            maxLeaseTtlSeconds: true,
            isSandbox: true,
            createdAt: true,
            updatedAt: true,
            drillEnabled: true,
            drillIntervalHours: true,
            drillBlocksLeases: true,
            drillLastRunAt: true,
            drillLastOk: true,
            connectorId: true,
            connectorDatabase: true,
            roles: { select: { roleName: true, access: true, description: true }, orderBy: { roleName: "asc" } },
          },
          orderBy: { createdAt: "desc" },
        },
        _count: {
          select: {
            databaseTargets: targetScope ? { where: targetScope } : true,
            leases: principal.scopedEnvironment ? { where: { environment: { name: principal.scopedEnvironment } } } : true,
          },
        },
      },
    }),
    prisma.project.count({ where }),
  ]);

  return { projects, pagination: buildPagination(total, offset, limit) };
}

export async function updateEnvironmentPolicy(
  principal: AuthenticatedPrincipal,
  projectId: string,
  environmentName: EnvironmentName,
  input: UpdateEnvironmentPolicyInput
) {
  assertServiceTokenScope(principal, projectId, environmentName, {
    isMutation: true,
  });

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  await assertOrgRole(principal, project.organizationId, "ADMIN");

  const environment = await prisma.environment.findUnique({
    where: {
      projectId_name: {
        projectId: project.id,
        name: environmentName,
      },
    },
  });
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  return prisma.environment.update({
    where: { id: environment.id },
    data: { maxLeaseTtlSeconds: input.maxLeaseTtlSeconds },
  });
}

export async function upsertSecret(
  principal: AuthenticatedPrincipal,
  input: CreateSecretInput
) {
  assertServiceTokenScope(principal, input.projectId, input.environment, {
    isMutation: true,
  });

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    include: { environments: true },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  const requiredRole = input.environment === "prod" ? "ADMIN" : "DEVELOPER";
  const { organization } = await assertOrgRole(
    principal,
    project.organizationId,
    requiredRole
  );

  const environment = project.environments.find(
    (e) => e.name === input.environment
  );
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  const orgKek = await getOrgKek(organization.id);
  const envelope = encryptSecret(input.value, orgKek.hex, orgKek.version, "org");

  // The plan lock also serializes saves of one key, so two can't pick the same version number.
  const result = await withTransactionRetry(() => prisma.$transaction(async (tx) => {
    const { tier, quota } = await lockWorkspacePlan(tx, organization.id);
    const existingSecret = await tx.secret.findUnique({
      where: {
        environmentId_key: {
          environmentId: environment.id,
          key: input.key,
        },
      },
      include: {
        versions: {
          orderBy: { version: "desc" },
          take: 1,
        },
      },
    });

    if (!existingSecret) {
      const totalProjectSecrets = await tx.secret.count({
        where: { environment: { projectId: project.id } },
      });

      if (totalProjectSecrets >= quota.maxSecretsPerProject) {
        throw new HttpError(
          403,
          `Secret limit reached for ${tier} tier (${quota.maxSecretsPerProject} secrets/project max)`,
          "PLAN_QUOTA_EXCEEDED"
        );
      }

      const s = await tx.secret.create({
        data: {
          environmentId: environment.id,
          key: input.key,
          folder: input.folder ?? null,
          tags: input.tags ?? [],
          currentVersion: 1,
          versions: {
            create: {
              version: 1,
              ...envelope,
              createdBy: principal.email,
            },
          },
        },
        select: {
          id: true,
          environmentId: true,
          key: true,
          folder: true,
          tags: true,
          currentVersion: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await recordAuditEvent(
        {
          organizationId: organization.id,
          projectId: project.id,
          actor: principal.email,
          action: "SECRET_CREATED",
          targetId: s.id,
          metadata: {
            key: s.key,
            environment: environment.name,
            version: 1,
            kekVersion: orgKek.version,
          },
        },
        tx
      );

      return s;
    }

    const maxExistingVersion =
      existingSecret.versions[0]?.version ?? existingSecret.currentVersion;
    const nextVersion = maxExistingVersion + 1;

    await tx.secretVersion.create({
      data: {
        secretId: existingSecret.id,
        version: nextVersion,
        ...envelope,
        createdBy: principal.email,
      },
    });

    const u = await tx.secret.update({
      where: { id: existingSecret.id },
      data: {
        currentVersion: nextVersion,
        folder: input.folder ?? null,
        tags: input.tags ?? [],
      },
      select: {
        id: true,
        environmentId: true,
        key: true,
        folder: true,
        tags: true,
        currentVersion: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    await recordAuditEvent(
      {
        organizationId: organization.id,
        projectId: project.id,
        actor: principal.email,
        action: "SECRET_ROTATED",
        targetId: u.id,
        metadata: {
          key: u.key,
          environment: environment.name,
          fromVersion: existingSecret.currentVersion,
          toVersion: nextVersion,
          operation: "update",
          kekVersion: orgKek.version,
        },
      },
      tx
    );

    return u;
  }));

  dispatchProjectWebhooks(project.id, result.currentVersion === 1 ? "SECRET_CREATED" : "SECRET_ROTATED", {
    key: result.key,
    environment: environment.name,
    version: result.currentVersion,
  }).catch(() => undefined);
  return result;
}

/**
 * Deletes a secret and all its historical versions permanently (audited).
 */
export async function deleteSecret(
  principal: AuthenticatedPrincipal,
  secretId: string
) {
  const secret = await prisma.secret.findUnique({
    where: { id: secretId },
    include: {
      environment: { include: { project: true } },
    },
  });
  if (!secret) {
    throw new HttpError(404, "Secret not found", "NOT_FOUND");
  }

  const project = secret.environment.project;
  assertServiceTokenScope(principal, project.id, secret.environment.name, {
    isMutation: true,
  });

  const requiredRole =
    secret.environment.name === "prod" ? "ADMIN" : "DEVELOPER";
  await assertOrgRole(principal, project.organizationId, requiredRole);

  await prisma.$transaction(async (tx) => {
    await tx.secret.delete({ where: { id: secret.id } });
    await recordAuditEvent(
      {
        organizationId: project.organizationId,
        projectId: project.id,
        actor: principal.email,
        action: "SECRET_DELETED",
        targetId: secret.id,
        metadata: {
          key: secret.key,
          environment: secret.environment.name,
        },
      },
      tx
    );
  });

  dispatchProjectWebhooks(project.id, "SECRET_DELETED", {
    key: secret.key,
    environment: secret.environment.name,
  }).catch(() => undefined);

  return { id: secret.id, key: secret.key, deleted: true };
}

/**
 * Parses a multi-line `.env` document and imports/updates all keys atomically.
 */
export async function bulkImportSecrets(
  principal: AuthenticatedPrincipal,
  input: BulkImportSecretsInput
) {
  assertServiceTokenScope(principal, input.projectId, input.environment, {
    isMutation: true,
  });

  const parsedPairs = parseDotenvContent(input.dotenvContent);
  const keys = Object.keys(parsedPairs);

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    include: { environments: true },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  const requiredRole = input.environment === "prod" ? "ADMIN" : "DEVELOPER";
  const { organization } = await assertOrgRole(
    principal,
    project.organizationId,
    requiredRole
  );

  const environment = project.environments.find(
    (e) => e.name === input.environment
  );
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  const orgKek = await getOrgKek(organization.id);
  // Encrypt before the transaction: it holds the workspace lock, so it should only write.
  const envelopes = new Map(keys.map((key) => [key, encryptSecret(parsedPairs[key]!, orgKek.hex, orgKek.version, "org")]));
  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  // A few bulk statements instead of two or three per key: a large .env no longer
  // runs hundreds of round trips while every other write in the workspace waits.
  await withTransactionRetry(() => prisma.$transaction(async (tx) => {
    createdCount = 0;
    updatedCount = 0;
    skippedCount = 0;
    const { tier, quota } = await lockWorkspacePlan(tx, organization.id);
    const existingSecrets = await tx.secret.findMany({
      where: { environmentId: environment.id, key: { in: keys } },
      include: {
        versions: { orderBy: { version: "desc" }, take: 1, select: { version: true } },
      },
    });
    const existingByKey = new Map(existingSecrets.map((s) => [s.key, s]));

    const newKeys = keys.filter((k) => !existingByKey.has(k));
    const currentTotalCount = await tx.secret.count({
      where: { environment: { projectId: project.id } },
    });

    if (newKeys.length > 0 && currentTotalCount + newKeys.length > quota.maxSecretsPerProject) {
      throw new HttpError(
        403,
        `Bulk import exceeds secret limit for ${tier} tier (${quota.maxSecretsPerProject} max)`,
        "PLAN_QUOTA_EXCEEDED"
      );
    }

    const created = newKeys.map((key) => ({ id: crypto.randomUUID(), key }));
    const updates = input.overwrite
      ? existingSecrets.map((s) => ({ id: s.id, key: s.key, version: (s.versions[0]?.version ?? s.currentVersion) + 1 }))
      : [];
    skippedCount = existingSecrets.length - updates.length;

    if (created.length) {
      await tx.secret.createMany({
        data: created.map(({ id, key }) => ({ id, environmentId: environment.id, key, currentVersion: 1 })),
      });
    }
    const versions = [
      ...created.map(({ id, key }) => ({ secretId: id, version: 1, ...envelopes.get(key)!, createdBy: principal.email })),
      ...updates.map(({ id, key, version }) => ({ secretId: id, version, ...envelopes.get(key)!, createdBy: principal.email })),
    ];
    if (versions.length) await tx.secretVersion.createMany({ data: versions });
    if (updates.length) {
      const rows = Prisma.join(updates.map((u) => Prisma.sql`(${u.id}, ${u.version}::int)`));
      await tx.$executeRaw`
        UPDATE "Secret" AS s SET "currentVersion" = v.version, "updatedAt" = now()
        FROM (VALUES ${rows}) AS v(id, version) WHERE s.id = v.id`;
    }
    createdCount = created.length;
    updatedCount = updates.length;

    await recordAuditEvent(
      {
        organizationId: organization.id,
        projectId: project.id,
        actor: principal.email,
        action: "SECRETS_BULK_IMPORTED",
        targetId: environment.id,
        metadata: {
          environment: environment.name,
          createdCount,
          updatedCount,
          skippedCount,
        },
      },
      tx
    );
  }));

  if (updatedCount > 0) {
    dispatchProjectWebhooks(project.id, "SECRET_ROTATED", {
      environment: environment.name,
      bulkUpdatedCount: updatedCount,
    }).catch(() => undefined);
  }

  return {
    environment: environment.name,
    totalParsed: keys.length,
    createdCount,
    updatedCount,
    skippedCount,
  };
}

/**
 * Every secret's current value in an environment. Reads only the current version of
 * each (not its whole history) and unwraps the workspace key once.
 */
async function decryptCurrentSecrets(environmentId: string, organizationId: string): Promise<Record<string, string>> {
  const rows = await prisma.$queryRaw<Array<{
    key: string; ciphertext: string; iv: string; authTag: string; encryptedDek: string;
    dekIv: string; dekAuthTag: string; kekVersion: number; keyType: string | null;
  }>>`
    SELECT s.key, v.ciphertext, v.iv, v."authTag", v."encryptedDek", v."dekIv", v."dekAuthTag", v."kekVersion", v."keyType"
    FROM "Secret" s JOIN "SecretVersion" v ON v."secretId" = s.id AND v.version = s."currentVersion"
    WHERE s."environmentId" = ${environmentId}
    ORDER BY s.key`;
  const kekFor = envelopeKekResolver(organizationId);
  const bundle: Record<string, string> = {};
  for (const row of rows) {
    bundle[row.key] = decryptSecret(
      {
        ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag,
        encryptedDek: row.encryptedDek, dekIv: row.dekIv, dekAuthTag: row.dekAuthTag, kekVersion: row.kekVersion,
      },
      await kekFor(row)
    );
  }
  return bundle;
}

/**
 * Exports all secrets in an environment as a resolved `.env` file or JSON map.
 */
export async function exportEnvironmentSecrets(
  principal: AuthenticatedPrincipal,
  projectId: string,
  environmentName: EnvironmentName,
  format: "dotenv" | "json" = "dotenv"
) {
  assertServiceTokenScope(principal, projectId, environmentName);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { environments: true },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  const requiredRole = principal.authType === "SERVICE_TOKEN" ? "READER" : environmentName === "prod" ? "ADMIN" : "DEVELOPER";
  await assertOrgRole(principal, project.organizationId, requiredRole);

  const environment = project.environments.find(
    (e) => e.name === environmentName
  );
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  const rawBundle = await decryptCurrentSecrets(environment.id, project.organizationId);

  const resolved = resolveSecretInterpolations(rawBundle);

  // An export decrypts the whole environment, so it goes into the audit chain like a reveal.
  await recordAuditEvent({
    organizationId: project.organizationId,
    projectId: project.id,
    actor: principal.email,
    action: "SECRETS_EXPORTED",
    targetId: environment.id,
    metadata: {
      environment: environmentName,
      format,
      secretCount: Object.keys(resolved).length,
    },
  });

  return {
    environment: environmentName,
    format,
    secretCount: Object.keys(resolved).length,
    secrets: resolved,
    dotenv: format === "dotenv" ? formatSecretsAsDotenv(resolved) : undefined,
  };
}

/**
 * Cross-Environment Secret Drift Matrix (`dev` vs `staging` vs `prod`)
 * Compares key presence & version counts without exposing secret plaintexts!
 */
export async function compareProjectEnvironments(
  principal: AuthenticatedPrincipal,
  projectId: string
) {
  assertServiceTokenScope(principal, projectId);
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      environments: {
        include: {
          secrets: {
            select: { key: true, currentVersion: true, updatedAt: true },
          },
        },
      },
    },
  });

  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "READER");

  const envMap: Record<
    EnvironmentName,
    Map<string, { version: number; updatedAt: Date }>
  > = {
    dev: new Map(),
    staging: new Map(),
    prod: new Map(),
  };

  const allKeys = new Set<string>();
  for (const env of project.environments) {
    for (const s of env.secrets) {
      allKeys.add(s.key);
      envMap[env.name].set(s.key, {
        version: s.currentVersion,
        updatedAt: s.updatedAt,
      });
    }
  }

  const sortedKeys = Array.from(allKeys).sort();
  const missingByEnvironment: Record<EnvironmentName, string[]> = {
    dev: [],
    staging: [],
    prod: [],
  };

  let inSyncCount = 0;
  const matrix = sortedKeys.map((key) => {
    const devInfo = envMap.dev.get(key) ?? null;
    const stagingInfo = envMap.staging.get(key) ?? null;
    const prodInfo = envMap.prod.get(key) ?? null;

    if (!devInfo) missingByEnvironment.dev.push(key);
    if (!stagingInfo) missingByEnvironment.staging.push(key);
    if (!prodInfo) missingByEnvironment.prod.push(key);

    const presentInAll = Boolean(devInfo && stagingInfo && prodInfo);
    if (presentInAll) inSyncCount++;

    const cell = (info: { version: number; updatedAt: Date } | null) =>
      info ? { exists: true, version: info.version, updatedAt: info.updatedAt } : { exists: false };
    return {
      key,
      presentInAll,
      dev: cell(devInfo),
      staging: cell(stagingInfo),
      prod: cell(prodInfo),
    };
  });

  return {
    projectId: project.id,
    totalUniqueKeys: sortedKeys.length,
    inSyncCount,
    driftCount: sortedKeys.length - inSyncCount,
    missingByEnvironment,
    matrix,
  };
}

/**
 * Personal Developer Secret Overrides (local dev sandboxing per user)
 */
export async function upsertPersonalSecretOverride(
  principal: AuthenticatedPrincipal,
  input: UpsertPersonalOverrideInput
) {
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(
      403,
      "Machine service tokens cannot set personal developer overrides",
      "FORBIDDEN"
    );
  }

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    include: { environments: true },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  const requiredRole = input.environment === "prod" ? "ADMIN" : "DEVELOPER";
  await assertOrgRole(principal, project.organizationId, requiredRole);
  const environment = project.environments.find(
    (e) => e.name === input.environment
  );
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  const activeKek = keyring.getActiveKek();
  const envelope = encryptSecret(input.value, activeKek.hex, activeKek.version);

  const override = await prisma.personalSecretOverride.upsert({
    where: {
      environmentId_userId_key: {
        environmentId: environment.id,
        userId: principal.userId,
        key: input.key,
      },
    },
    create: {
      environmentId: environment.id,
      userId: principal.userId,
      key: input.key,
      ...envelope,
    },
    update: {
      ...envelope,
    },
    select: {
      id: true,
      environmentId: true,
      key: true,
      kekVersion: true,
      updatedAt: true,
    },
  });

  await recordAuditEvent({
    organizationId: project.organizationId,
    projectId: project.id,
    actor: principal.email,
    action: "PERSONAL_OVERRIDE_SET",
    targetId: override.id,
    metadata: {
      key: override.key,
      environment: environment.name,
    },
  });

  return override;
}

export async function listPersonalSecretOverrides(
  principal: AuthenticatedPrincipal,
  projectId: string,
  environmentName: EnvironmentName
) {
  if (principal.authType === "SERVICE_TOKEN") return [];
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { environments: true },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "READER");

  const environment = project.environments.find(
    (e) => e.name === environmentName
  );
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  return prisma.personalSecretOverride.findMany({
    where: { environmentId: environment.id, userId: principal.userId },
    orderBy: { key: "asc" },
    select: {
      id: true,
      key: true,
      kekVersion: true,
      updatedAt: true,
    },
  });
}

export async function deletePersonalSecretOverride(
  principal: AuthenticatedPrincipal,
  overrideId: string
) {
  const row = await prisma.personalSecretOverride.findUnique({
    where: { id: overrideId },
    include: { environment: { include: { project: true } } },
  });
  if (!row || row.userId !== principal.userId) {
    throw new HttpError(404, "Personal override not found", "NOT_FOUND");
  }
  const requiredRole = row.environment.name === "prod" ? "ADMIN" : "DEVELOPER";
  await assertOrgRole(principal, row.environment.project.organizationId, requiredRole);
  await prisma.personalSecretOverride.delete({ where: { id: row.id } });
  return { id: row.id, deleted: true };
}

export async function listEnvironmentSecretsMetadata(
  principal: AuthenticatedPrincipal,
  projectId: string,
  environmentName: EnvironmentName,
  pagination?: ListPagination,
  filters?: { search?: string; folder?: string; tag?: string }
) {
  assertServiceTokenScope(principal, projectId, environmentName);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { environments: true },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  await assertOrgRole(principal, project.organizationId, "READER");

  const environment = project.environments.find((e) => e.name === environmentName);
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  const search = filters?.search?.trim();
  const folder = filters?.folder?.trim();
  const tag = filters?.tag?.trim();

  const where = {
    environmentId: environment.id,
    ...(search ? { key: { contains: search, mode: "insensitive" as const } } : {}),
    ...(folder ? { folder } : {}),
    ...(tag ? { tags: { has: tag } } : {}),
  };
  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [secrets, total] = await Promise.all([
    prisma.secret.findMany({
      where,
      orderBy: { key: "asc" },
      skip: offset,
      take: limit,
      select: {
        id: true,
        key: true,
        folder: true,
        tags: true,
        currentVersion: true,
        createdAt: true,
        updatedAt: true,
        versions: {
          orderBy: { version: "desc" },
          select: {
            id: true,
            version: true,
            kekVersion: true,
            createdBy: true,
            createdAt: true,
          },
        },
      },
    }),
    prisma.secret.count({ where }),
  ]);

  return { secrets, pagination: buildPagination(total, offset, limit) };
}

export async function revealSecretValue(
  principal: AuthenticatedPrincipal,
  secretId: string,
  requestedVersion?: number
) {
  const secret = await prisma.secret.findUnique({
    where: { id: secretId },
    include: {
      environment: {
        include: { project: true },
      },
    },
  });

  if (!secret) {
    throw new HttpError(404, "Secret not found", "NOT_FOUND");
  }

  assertServiceTokenScope(
    principal,
    secret.environment.project.id,
    secret.environment.name
  );

  const requiredRole =
    principal.authType === "SERVICE_TOKEN"
      ? "READER"
      : secret.environment.name === "prod"
      ? "ADMIN"
      : "DEVELOPER";
  await assertOrgRole(
    principal,
    secret.environment.project.organizationId,
    requiredRole
  );

  const versionToLoad = requestedVersion ?? secret.currentVersion;
  const secretVersion = await prisma.secretVersion.findUnique({
    where: {
      secretId_version: {
        secretId: secret.id,
        version: versionToLoad,
      },
    },
  });

  if (!secretVersion) {
    throw new HttpError(
      404,
      `Secret version v${versionToLoad} not found`,
      "VERSION_NOT_FOUND"
    );
  }

  const kekHex = await resolveEnvelopeKek(
    secretVersion,
    secret.environment.project.organizationId
  );
  const plaintext = decryptSecret(
    {
      ciphertext: secretVersion.ciphertext,
      iv: secretVersion.iv,
      authTag: secretVersion.authTag,
      encryptedDek: secretVersion.encryptedDek,
      dekIv: secretVersion.dekIv,
      dekAuthTag: secretVersion.dekAuthTag,
      kekVersion: secretVersion.kekVersion,
    },
    kekHex
  );

  // Every plaintext reveal is written into the tamper-evident audit chain.
  await recordAuditEvent({
    organizationId: secret.environment.project.organizationId,
    projectId: secret.environment.project.id,
    actor: principal.email,
    action: "SECRET_REVEALED",
    targetId: secret.id,
    metadata: {
      key: secret.key,
      environment: secret.environment.name,
      version: secretVersion.version,
    },
  });

  return {
    id: secret.id,
    key: secret.key,
    environment: secret.environment.name,
    version: secretVersion.version,
    currentVersion: secret.currentVersion,
    kekVersion: secretVersion.kekVersion,
    value: plaintext,
  };
}

export async function rollbackSecretVersion(
  principal: AuthenticatedPrincipal,
  secretId: string,
  input: RollbackSecretInput
) {
  const secret = await prisma.secret.findUnique({
    where: { id: secretId },
    include: {
      environment: {
        include: { project: true },
      },
    },
  });

  if (!secret) {
    throw new HttpError(404, "Secret not found", "NOT_FOUND");
  }

  const project = secret.environment.project;
  assertServiceTokenScope(principal, project.id, secret.environment.name, {
    isMutation: true,
  });

  const requiredRole =
    secret.environment.name === "prod" ? "ADMIN" : "DEVELOPER";
  await assertOrgRole(principal, project.organizationId, requiredRole);

  const targetRow = await prisma.secretVersion.findUnique({
    where: {
      secretId_version: {
        secretId: secret.id,
        version: input.targetVersion,
      },
    },
  });

  if (!targetRow) {
    throw new HttpError(
      404,
      `Target version v${input.targetVersion} does not exist`,
      "VERSION_NOT_FOUND"
    );
  }

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.secret.update({
      where: { id: secret.id },
      data: { currentVersion: input.targetVersion },
      select: {
        id: true,
        key: true,
        currentVersion: true,
        updatedAt: true,
      },
    });

    await recordAuditEvent(
      {
        organizationId: project.organizationId,
        projectId: project.id,
        actor: principal.email,
        action: "SECRET_ROTATED",
        targetId: secret.id,
        metadata: {
          key: secret.key,
          environment: secret.environment.name,
          fromVersion: secret.currentVersion,
          toVersion: input.targetVersion,
          operation: "rollback",
        },
      },
      tx
    );

    return u;
  });

  dispatchProjectWebhooks(project.id, "SECRET_ROTATED", {
    key: updated.key,
    environment: secret.environment.name,
    version: input.targetVersion,
    operation: "rollback",
  }).catch(() => undefined);

  return updated;
}

export async function issueStaticEnvBundleLease(
  principal: AuthenticatedPrincipal,
  input: CreateEnvBundleLeaseInput
) {
  assertServiceTokenScope(principal, input.projectId, input.environment);

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    include: { environments: true },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  const requiredRole =
    principal.authType === "SERVICE_TOKEN"
      ? "READER"
      : input.environment === "prod"
      ? "ADMIN"
      : "DEVELOPER";
  const { organization } = await assertOrgRole(
    principal,
    project.organizationId,
    requiredRole
  );

  const environment = project.environments.find(
    (e) => e.name === input.environment
  );
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  const planQuota = PLAN_QUOTAS[organization.planTier];
  const effectiveTtlSeconds = Math.min(
    input.ttlSeconds,
    environment.maxLeaseTtlSeconds,
    planQuota.maxLeaseTtlSeconds
  );
  const cappedByPolicy = effectiveTtlSeconds < input.ttlSeconds;
  const expiresAt = new Date(Date.now() + effectiveTtlSeconds * 1000);

  const rawBundle = await decryptCurrentSecrets(environment.id, project.organizationId);

  // Merge Personal Developer Overrides when applicable
  let appliedOverridesCount = 0;
  if (
    principal.authType !== "SERVICE_TOKEN" &&
    input.includePersonalOverrides !== false
  ) {
    const overrides = await prisma.personalSecretOverride.findMany({
      where: { environmentId: environment.id, userId: principal.userId },
    });
    for (const ov of overrides) {
      rawBundle[ov.key] = decryptSecret(
        {
          ciphertext: ov.ciphertext,
          iv: ov.iv,
          authTag: ov.authTag,
          encryptedDek: ov.encryptedDek,
          dekIv: ov.dekIv,
          dekAuthTag: ov.dekAuthTag,
          kekVersion: ov.kekVersion,
        },
        keyring.getKekForVersion(ov.kekVersion)
      );
      appliedOverridesCount++;
    }
  }

  const finalBundle =
    input.interpolate !== false
      ? resolveSecretInterpolations(rawBundle)
      : rawBundle;

  const lease = await prisma.lease.create({
    data: {
      organizationId: organization.id,
      projectId: project.id,
      environmentId: environment.id,
      createdByUserId: principal.userId,
      issuedByServiceTokenId: principal.serviceTokenId,
      type: "STATIC_ENV_BUNDLE",
      scope: "READ_ONLY",
      status: "ACTIVE",
      issuedTo: input.issuedTo ?? principal.email,
      ttlSeconds: effectiveTtlSeconds,
      heartbeatIntervalSeconds: input.heartbeatIntervalSeconds ?? null,
      lastHeartbeatAt: input.heartbeatIntervalSeconds ? new Date() : null,
      expiresAt,
    },
  });

  // Timing only: without the job (Redis unreachable), the reconcile sweep ends the bundle on time.
  await registerActiveLeaseInRedis(lease.id, effectiveTtlSeconds).catch(() => undefined);
  await scheduleLeaseExpiryJob(lease.id, effectiveTtlSeconds * 1000).catch(() => undefined);

  await recordAuditEvent({
    organizationId: organization.id,
    projectId: project.id,
    actor: principal.email,
    action: "LEASE_ISSUED",
    targetId: lease.id,
    metadata: {
      leaseType: "STATIC_ENV_BUNDLE",
      environment: environment.name,
      secretCount: Object.keys(finalBundle).length,
      appliedOverridesCount,
      ttlSeconds: effectiveTtlSeconds,
      cappedByPolicy,
    },
  });

  return {
    lease,
    secrets: finalBundle,
    appliedOverridesCount,
    ttlSeconds: effectiveTtlSeconds,
    cappedByPolicy,
    expiresAt: expiresAt.toISOString(),
  };
}

/**
 * Re-wraps every per-secret DEK, personal override DEK, webhook signing DEK,
 * and database-target DEK in an organization under a brand-new Master KEK
 * version without ever decrypting secret ciphertexts.
 */
export async function rotateOrganizationMasterKek(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  input: RotateMasterKekInput
) {
  // Key rotation, possibly to a caller-chosen key, is an owner action in a browser
  // session, never something a leaked CLI or CI token can trigger.
  if (principal.authType !== "JWT") {
    throw new HttpError(403, "Rotate the workspace key from the console", "FORBIDDEN");
  }

  const { organization } = await assertOrgRole(principal, organizationId, "OWNER");
  const quota = PLAN_QUOTAS[organization.planTier];

  if (!quota.allowKekRotation) {
    throw new HttpError(
      403,
      `Master KEK rotation requires SHIELD or CITADEL tier (current: ${organization.planTier})`,
      "PLAN_QUOTA_EXCEEDED"
    );
  }

  // Per-tenant KEK rotation: this rotates THIS organization's own tenant KEK
  // and re-wraps every DEK of its org-scoped data. Legacy rows (keyType
  // deployment) are untouched — they continue resolving via the keyring.
  const previousOrgKek = await getOrgKek(organizationId);
  const previousVersion = previousOrgKek.version;
  const newVersion = previousVersion + 1;
  const newKekHex = input.newMasterKekHex ?? crypto.randomBytes(32).toString("hex");

  const secretVersions = await prisma.secretVersion.findMany({
    where: {
      secret: { environment: { project: { organizationId } } },
      keyType: "org",
    },
  });

  const webhooks = await prisma.projectWebhook.findMany({
    where: { organizationId, keyType: "org" },
  });

  const dbTargets = await prisma.databaseTarget.findMany({
    where: { project: { organizationId }, keyType: "org" },
  });

  await prisma.$transaction(async (tx) => {
    for (const sv of secretVersions) {
      const rewrapped = rotateEnvelopeKek(
        sv as unknown as SecretEnvelope,
        previousOrgKek.hex,
        newKekHex,
        newVersion
      );
      await tx.secretVersion.update({
        where: { id: sv.id },
        data: {
          encryptedDek: rewrapped.encryptedDek,
          dekIv: rewrapped.dekIv,
          dekAuthTag: rewrapped.dekAuthTag,
          kekVersion: rewrapped.kekVersion,
        },
      });
    }

    for (const wh of webhooks) {
      const rewrapped = rotateEnvelopeKek(
        wh as unknown as SecretEnvelope,
        previousOrgKek.hex,
        newKekHex,
        newVersion
      );
      await tx.projectWebhook.update({
        where: { id: wh.id },
        data: {
          encryptedDek: rewrapped.encryptedDek,
          dekIv: rewrapped.dekIv,
          dekAuthTag: rewrapped.dekAuthTag,
          kekVersion: rewrapped.kekVersion,
        },
      });
    }

    for (const dt of dbTargets) {
      const rewrapped = rotateEnvelopeKek(
        dt as unknown as SecretEnvelope,
        previousOrgKek.hex,
        newKekHex,
        newVersion
      );
      await tx.databaseTarget.update({
        where: { id: dt.id },
        data: {
          encryptedDek: rewrapped.encryptedDek,
          dekIv: rewrapped.dekIv,
          dekAuthTag: rewrapped.dekAuthTag,
          kekVersion: rewrapped.kekVersion,
        },
      });
    }

    // Wrap the new tenant KEK with the DEPLOYMENT Master KEK (keyType
    // "deployment") — changing the deployment key later re-wraps these via
    // the keyring archive, never touching tenant DEKs.
    const deploymentKek = keyring.getActiveKek();
    const orgKekEnvelope = encryptSecret(
      newKekHex,
      deploymentKek.hex,
      deploymentKek.version,
      "deployment"
    );
    await tx.organization.update({
      where: { id: organizationId },
      data: {
        orgKekEnvelope: JSON.stringify(orgKekEnvelope),
        dataKekVersion: newVersion,
      },
    });

    await recordAuditEvent(
      {
        organizationId,
        actor: principal.email,
        action: "KEK_ROTATED",
        targetId: organizationId,
        metadata: {
          previousKekVersion: previousVersion,
          newKekVersion: newVersion,
          rotatedSecretVersions: secretVersions.length,
          rotatedPersonalOverrides: 0,
          rotatedWebhooks: webhooks.length,
          rotatedDatabaseTargets: dbTargets.length,
        },
      },
      tx
    );
  });

  return {
    organizationId,
    previousKekVersion: previousVersion,
    newKekVersion: newVersion,
    rotatedSecretVersions: secretVersions.length,
    rotatedPersonalOverrides: 0,
    rotatedWebhooks: webhooks.length,
    rotatedDatabaseTargets: dbTargets.length,
  };
}
