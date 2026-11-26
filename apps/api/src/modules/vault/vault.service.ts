import {
  PLAN_QUOTAS,
  type CreateEnvBundleLeaseInput,
  type CreateSecretInput,
  type EnvironmentName,
  type RollbackSecretInput,
  type RotateMasterKekInput,
  type UpdateEnvironmentPolicyInput,
} from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { registerActiveLeaseInRedis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import {
  decryptSecret,
  encryptSecret,
  rotateEnvelopeKek,
} from "../crypto/envelope";
import { keyring } from "../crypto/keyring";
import { scheduleLeaseExpiryJob } from "../reaper/reaper.queue";

export async function listOrganizationProjects(
  principal: AuthenticatedPrincipal,
  organizationId: string
) {
  await assertOrgRole(principal, organizationId, "READER");

  return prisma.project.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    include: {
      environments: {
        include: {
          _count: { select: { secrets: true, leases: true } },
        },
      },
      _count: {
        select: { databaseTargets: true, leases: true },
      },
    },
  });
}

export async function updateEnvironmentPolicy(
  principal: AuthenticatedPrincipal,
  projectId: string,
  environmentName: EnvironmentName,
  input: UpdateEnvironmentPolicyInput
) {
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

  const activeKek = keyring.getActiveKek();
  const envelope = encryptSecret(input.value, activeKek.hex, activeKek.version);

  const existingSecret = await prisma.secret.findUnique({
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
    const quota = PLAN_QUOTAS[organization.planTier];
    const totalProjectSecrets = await prisma.secret.count({
      where: { environment: { projectId: project.id } },
    });

    if (totalProjectSecrets >= quota.maxSecretsPerProject) {
      throw new HttpError(
        403,
        `Secret limit reached for ${organization.planTier} tier (${quota.maxSecretsPerProject} secrets/project max)`,
        "PLAN_QUOTA_EXCEEDED"
      );
    }

    return prisma.$transaction(async (tx) => {
      const created = await tx.secret.create({
        data: {
          environmentId: environment.id,
          key: input.key,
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
          targetId: created.id,
          metadata: {
            key: created.key,
            environment: environment.name,
            version: 1,
            kekVersion: activeKek.version,
          },
        },
        tx
      );

      return created;
    });
  }

  const maxExistingVersion =
    existingSecret.versions[0]?.version ?? existingSecret.currentVersion;
  const nextVersion = maxExistingVersion + 1;

  return prisma.$transaction(async (tx) => {
    await tx.secretVersion.create({
      data: {
        secretId: existingSecret.id,
        version: nextVersion,
        ...envelope,
        createdBy: principal.email,
      },
    });

    const updated = await tx.secret.update({
      where: { id: existingSecret.id },
      data: { currentVersion: nextVersion },
      select: {
        id: true,
        environmentId: true,
        key: true,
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
        targetId: updated.id,
        metadata: {
          key: updated.key,
          environment: environment.name,
          fromVersion: existingSecret.currentVersion,
          toVersion: nextVersion,
          operation: "update",
          kekVersion: activeKek.version,
        },
      },
      tx
    );

    return updated;
  });
}

export async function listEnvironmentSecretsMetadata(
  principal: AuthenticatedPrincipal,
  projectId: string,
  environmentName: EnvironmentName
) {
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

  return prisma.secret.findMany({
    where: { environmentId: environment.id },
    orderBy: { key: "asc" },
    select: {
      id: true,
      key: true,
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
  });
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

  const requiredRole =
    secret.environment.name === "prod" ? "ADMIN" : "DEVELOPER";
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

  const kekHex = keyring.getKekForVersion(secretVersion.kekVersion);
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

  const requiredRole =
    secret.environment.name === "prod" ? "ADMIN" : "DEVELOPER";
  const project = secret.environment.project;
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

  return prisma.$transaction(async (tx) => {
    const updated = await tx.secret.update({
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

    return updated;
  });
}

export async function issueStaticEnvBundleLease(
  principal: AuthenticatedPrincipal,
  input: CreateEnvBundleLeaseInput
) {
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

  const planQuota = PLAN_QUOTAS[organization.planTier];
  const effectiveTtlSeconds = Math.min(
    input.ttlSeconds,
    environment.maxLeaseTtlSeconds,
    planQuota.maxLeaseTtlSeconds
  );
  const cappedByPolicy = effectiveTtlSeconds < input.ttlSeconds;
  const expiresAt = new Date(Date.now() + effectiveTtlSeconds * 1000);

  const secrets = await prisma.secret.findMany({
    where: { environmentId: environment.id },
    include: { versions: true },
  });

  const bundle: Record<string, string> = {};
  for (const s of secrets) {
    const activeVer = s.versions.find((v) => v.version === s.currentVersion);
    if (!activeVer) continue;
    bundle[s.key] = decryptSecret(
      {
        ciphertext: activeVer.ciphertext,
        iv: activeVer.iv,
        authTag: activeVer.authTag,
        encryptedDek: activeVer.encryptedDek,
        dekIv: activeVer.dekIv,
        dekAuthTag: activeVer.dekAuthTag,
        kekVersion: activeVer.kekVersion,
      },
      keyring.getKekForVersion(activeVer.kekVersion)
    );
  }

  const lease = await prisma.lease.create({
    data: {
      organizationId: organization.id,
      projectId: project.id,
      environmentId: environment.id,
      createdByUserId: principal.userId,
      type: "STATIC_ENV_BUNDLE",
      scope: "READ_ONLY",
      status: "ACTIVE",
      issuedTo: input.issuedTo ?? principal.email,
      ttlSeconds: effectiveTtlSeconds,
      expiresAt,
    },
  });

  await registerActiveLeaseInRedis(lease.id, effectiveTtlSeconds);
  await scheduleLeaseExpiryJob(lease.id, effectiveTtlSeconds * 1000);

  await recordAuditEvent({
    organizationId: organization.id,
    projectId: project.id,
    actor: principal.email,
    action: "LEASE_ISSUED",
    targetId: lease.id,
    metadata: {
      leaseType: "STATIC_ENV_BUNDLE",
      environment: environment.name,
      secretCount: Object.keys(bundle).length,
      ttlSeconds: effectiveTtlSeconds,
      cappedByPolicy,
    },
  });

  return {
    lease,
    secrets: bundle,
    ttlSeconds: effectiveTtlSeconds,
    cappedByPolicy,
    expiresAt: expiresAt.toISOString(),
  };
}

/**
 * Re-wraps every per-secret DEK and database-target DEK in an organization
 * under a brand-new Master KEK version without ever decrypting secret ciphertexts.
 */
export async function rotateOrganizationMasterKek(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  input: RotateMasterKekInput
) {
  const { organization } = await assertOrgRole(principal, organizationId, "OWNER");
  const quota = PLAN_QUOTAS[organization.planTier];

  if (!quota.allowKekRotation) {
    throw new HttpError(
      403,
      `Master KEK rotation requires SHIELD or CITADEL tier (current: ${organization.planTier})`,
      "PLAN_QUOTA_EXCEEDED"
    );
  }

  const { previousVersion, newVersion, newKekHex } =
    keyring.registerNextKekVersion(input.newMasterKekHex);

  const secretVersions = await prisma.secretVersion.findMany({
    where: {
      secret: {
        environment: {
          project: { organizationId },
        },
      },
      kekVersion: { lt: newVersion },
    },
  });

  const dbTargets = await prisma.databaseTarget.findMany({
    where: {
      project: { organizationId },
      kekVersion: { lt: newVersion },
    },
  });

  await prisma.$transaction(async (tx) => {
    for (const sv of secretVersions) {
      const oldKekHex = keyring.getKekForVersion(sv.kekVersion);
      const rewrapped = rotateEnvelopeKek(
        {
          ciphertext: sv.ciphertext,
          iv: sv.iv,
          authTag: sv.authTag,
          encryptedDek: sv.encryptedDek,
          dekIv: sv.dekIv,
          dekAuthTag: sv.dekAuthTag,
          kekVersion: sv.kekVersion,
        },
        oldKekHex,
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

    for (const dt of dbTargets) {
      const oldKekHex = keyring.getKekForVersion(dt.kekVersion);
      const rewrapped = rotateEnvelopeKek(
        {
          ciphertext: dt.ciphertext,
          iv: dt.iv,
          authTag: dt.authTag,
          encryptedDek: dt.encryptedDek,
          dekIv: dt.dekIv,
          dekAuthTag: dt.dekAuthTag,
          kekVersion: dt.kekVersion,
        },
        oldKekHex,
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
    rotatedDatabaseTargets: dbTargets.length,
  };
}
