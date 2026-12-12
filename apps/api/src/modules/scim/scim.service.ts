import { requireIsolatedDirectoryTest } from "../auth/enterprise-directory";
import crypto from "node:crypto";
import { PLAN_QUOTAS } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import {
  isApiTokenRevokedInRedis,
  markApiTokenRevokedInRedis,
} from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { hashPassword, sha256Hex } from "../auth/crypto-auth";

export interface ScimPrincipal {
  organizationId: string;
  tokenId: string;
}

export async function createScimToken(
  principal: AuthenticatedPrincipal,
  organizationId: string
) {
  requireIsolatedDirectoryTest();
  if (principal.authType !== "JWT") {
    throw new HttpError(
      403,
      "SCIM tokens are managed from the web session",
      "FORBIDDEN"
    );
  }
  const { organization } = await assertOrgRole(principal, organizationId, "ADMIN");
  if (!PLAN_QUOTAS[organization.planTier].allowEnterpriseSso) {
    throw new HttpError(
      403,
      "Automated SCIM 2.0 provisioning requires the Citadel plan.",
      "PLAN_QUOTA_EXCEEDED"
    );
  }

  const rawToken = `agl_scim_${crypto.randomBytes(24).toString("hex")}`;
  const created = await prisma.scimToken.create({
    data: {
      organizationId,
      tokenPrefix: rawToken.slice(0, 16),
      tokenHash: sha256Hex(rawToken),
    },
  });

  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "SCIM_TOKEN_CREATED",
    targetId: created.id,
    metadata: { tokenPrefix: created.tokenPrefix },
  });

  return {
    id: created.id,
    tokenPrefix: created.tokenPrefix,
    rawToken,
    createdAt: created.createdAt,
  };
}

export async function listScimTokens(
  principal: AuthenticatedPrincipal,
  organizationId: string
) {
  await assertOrgRole(principal, organizationId, "ADMIN");
  const tokens = await prisma.scimToken.findMany({
    where: { organizationId, revokedAt: null },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      tokenPrefix: true,
      lastUsedAt: true,
      createdAt: true,
    },
  });
  return { tokens };
}

export async function revokeScimToken(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  tokenId: string
): Promise<{ revoked: boolean }> {
  await assertOrgRole(principal, organizationId, "ADMIN");

  const token = await prisma.scimToken.findFirst({
    where: { id: tokenId, organizationId, revokedAt: null },
  });
  if (!token) {
    throw new HttpError(404, "SCIM token not found", "NOT_FOUND");
  }

  await prisma.scimToken.update({
    where: { id: token.id },
    data: { revokedAt: new Date() },
  });
  await markApiTokenRevokedInRedis(token.tokenHash);

  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "SCIM_TOKEN_REVOKED",
    targetId: token.id,
    metadata: { tokenPrefix: token.tokenPrefix },
  });

  return { revoked: true };
}

export async function scimAuthenticate(
  authorizationHeader: string | undefined
): Promise<ScimPrincipal> {
  const raw =
    authorizationHeader && authorizationHeader.startsWith("Bearer ")
      ? authorizationHeader.slice("Bearer ".length).trim()
      : "";
  if (!raw.startsWith("agl_scim_")) {
    throw new HttpError(401, "Missing SCIM bearer token", "UNAUTHORIZED");
  }
  const tokenHash = sha256Hex(raw);
  if (await isApiTokenRevokedInRedis(tokenHash)) {
    throw new HttpError(401, "SCIM token has been revoked", "TOKEN_REVOKED");
  }
  const token = await prisma.scimToken.findUnique({
    where: { tokenHash },
    include: { organization: { select: { planTier: true } } },
  });
  if (!token || token.revokedAt !== null) {
    throw new HttpError(401, "Invalid SCIM token", "UNAUTHORIZED");
  }
  if (!PLAN_QUOTAS[token.organization.planTier].allowEnterpriseSso) {
    throw new HttpError(403, "SCIM provisioning requires Citadel.", "PLAN_QUOTA_EXCEEDED");
  }
  void prisma.scimToken
    .update({ where: { id: token.id }, data: { lastUsedAt: new Date() } })
    .catch(() => undefined);
  return { organizationId: token.organizationId, tokenId: token.id };
}

function scimUserResource(user: {
  id: string;
  email: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
  deactivatedAt: Date | null;
}) {
  return {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
    id: user.id,
    userName: user.email,
    name: { formatted: user.name },
    emails: [{ value: user.email, primary: true }],
    active: user.deactivatedAt === null,
    meta: {
      resourceType: "User",
      created: user.createdAt.toISOString(),
      lastModified: user.updatedAt.toISOString(),
    },
  };
}

interface ScimUserInput {
  userName: string;
  name?: { givenName?: string; familyName?: string; formatted?: string };
  active?: boolean;
}

function parseScimUser(resource: Record<string, unknown>): ScimUserInput {
  const userName =
    typeof resource.userName === "string"
      ? resource.userName.trim().toLowerCase()
      : "";
  if (!userName) {
    throw new HttpError(
      400,
      "SCIM user requires userName (email)",
      "SCIM_NO_USERNAME"
    );
  }
  const name = (resource.name ?? {}) as Record<string, unknown>;
  return {
    userName,
    name: {
      givenName:
        typeof name.givenName === "string" ? name.givenName : undefined,
      familyName:
        typeof name.familyName === "string" ? name.familyName : undefined,
      formatted:
        typeof name.formatted === "string" ? name.formatted : undefined,
    },
    active: resource.active === undefined ? true : resource.active === true,
  };
}

function buildName(input: ScimUserInput): string {
  if (input.name?.formatted) return input.name.formatted;
  const parts = [input.name?.givenName, input.name?.familyName].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : input.userName;
}

async function deactivateUser(
  organizationId: string,
  userId: string,
  actor: string
): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { email: true },
  });
  const orgTokens = await prisma.apiToken.findMany({
    where: { organizationId, userId, revokedAt: null },
    select: { id: true, tokenHash: true },
  });

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { deactivatedAt: new Date() },
    });
    await tx.refreshSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: "scim_deactivated" },
    });
    await tx.apiToken.updateMany({
      where: { id: { in: orgTokens.map((t) => t.id) }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await recordAuditEvent(
      {
        organizationId,
        actor,
        action: "SCIM_USER_DEACTIVATED",
        targetId: userId,
        metadata: {
          email: user.email,
          revokedSessions: "all",
          revokedApiTokens: orgTokens.length,
        },
      },
      tx
    );
  });

  for (const token of orgTokens) {
    await markApiTokenRevokedInRedis(token.tokenHash);
  }
}

export async function scimListUsers(params: {
  principal: ScimPrincipal;
  filter?: string;
  startIndex: number;
  count: number;
}) {
  const where = {
    memberships: {
      some: { organizationId: params.principal.organizationId },
    },
    ...(params.filter ? { email: params.filter.toLowerCase() } : {}),
  };

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: { createdAt: "asc" },
      skip: params.startIndex,
      take: params.count,
    }),
    prisma.user.count({ where }),
  ]);

  return {
    schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
    totalResults: total,
    startIndex: params.startIndex + 1,
    itemsPerPage: users.length,
    Resources: users.map((u) => scimUserResource(u)),
  };
}

export async function scimGetUser(params: {
  principal: ScimPrincipal;
  userId: string;
}) {
  const user = await prisma.user.findFirst({
    where: {
      id: params.userId,
      memberships: {
        some: { organizationId: params.principal.organizationId },
      },
    },
  });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }
  return scimUserResource(user);
}

export async function scimCreateUser(params: {
  principal: ScimPrincipal;
  resource: Record<string, unknown>;
  actor: string;
}) {
  requireIsolatedDirectoryTest();
  const input = parseScimUser(params.resource);
  const existing = await prisma.user.findUnique({
    where: { email: input.userName },
  });

  const assertSeatAvailable = async () => {
    const [organization, seatCount] = await Promise.all([
      prisma.organization.findUnique({
        where: { id: params.principal.organizationId },
        select: { planTier: true },
      }),
      prisma.orgMember.count({
        where: { organizationId: params.principal.organizationId },
      }),
    ]);
    if (!organization) {
      throw new HttpError(404, "Organization not found", "NOT_FOUND");
    }
    const quota = PLAN_QUOTAS[organization.planTier];
    if (seatCount >= quota.maxSeats) {
      throw new HttpError(
        403,
        `Seat limit reached for ${organization.planTier} tier (${quota.maxSeats} seats max)`,
        "PLAN_QUOTA_EXCEEDED"
      );
    }
  };

  if (existing) {
    const alreadyMember = await prisma.orgMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: params.principal.organizationId,
          userId: existing.id,
        },
      },
    });
    if (alreadyMember) {
      throw new HttpError(
        409,
        "User already in this organization",
        "MEMBER_EXISTS"
      );
    }
    await assertSeatAvailable();
    await prisma.orgMember.create({
      data: {
        organizationId: params.principal.organizationId,
        userId: existing.id,
        role: "DEVELOPER",
      },
    });
    await recordAuditEvent({
      organizationId: params.principal.organizationId,
      actor: params.actor,
      action: "SCIM_USER_PROVISIONED",
      targetId: existing.id,
      metadata: { email: existing.email, linkedExisting: true },
    });
    return scimUserResource(existing);
  }

  await assertSeatAvailable();

  const passwordHash = await hashPassword(
    crypto.randomBytes(32).toString("hex")
  );

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: input.userName,
        name: buildName(input).slice(0, 80),
        passwordHash,
        emailVerified: true,
        deactivatedAt: input.active ? null : new Date(),
      },
    });
    await tx.orgMember.create({
      data: {
        organizationId: params.principal.organizationId,
        userId: user.id,
        role: "DEVELOPER",
      },
    });
    await recordAuditEvent(
      {
        organizationId: params.principal.organizationId,
        actor: params.actor,
        action: "SCIM_USER_PROVISIONED",
        targetId: user.id,
        metadata: { email: user.email, name: user.name },
      },
      tx
    );
    return user;
  });

  return scimUserResource(created);
}

export async function scimUpdateUser(params: {
  principal: ScimPrincipal;
  userId: string;
  resource: Record<string, unknown>;
  actor: string;
}) {
  requireIsolatedDirectoryTest();
  const input = parseScimUser(params.resource);
  const user = await loadOrgUser(
    params.principal.organizationId,
    params.userId
  );

  const shouldDeactivate = !input.active && user.deactivatedAt === null;
  const shouldReactivate = input.active && user.deactivatedAt !== null;

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        name: buildName(input).slice(0, 80),
        ...(shouldReactivate ? { deactivatedAt: null } : {}),
      },
    });
    await recordAuditEvent(
      {
        organizationId: params.principal.organizationId,
        actor: params.actor,
        action: "SCIM_USER_UPDATED",
        targetId: user.id,
        metadata: { email: user.email, active: input.active },
      },
      tx
    );
  });

  if (shouldDeactivate) {
    await deactivateUser(params.principal.organizationId, user.id, params.actor);
  }

  const refreshed = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
  });
  return scimUserResource(refreshed);
}

async function loadOrgUser(organizationId: string, userId: string) {
  const user = await prisma.user.findFirst({
    where: {
      id: userId,
      memberships: { some: { organizationId } },
    },
  });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }
  return user;
}

async function setActivationState(params: {
  organizationId: string;
  userId: string;
  actor: string;
  active: boolean;
}) {
  const user = await loadOrgUser(params.organizationId, params.userId);
  if (!params.active && user.deactivatedAt === null) {
    await deactivateUser(params.organizationId, user.id, params.actor);
  } else if (params.active && user.deactivatedAt !== null) {
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { deactivatedAt: null },
      });
      await recordAuditEvent(
        {
          organizationId: params.organizationId,
          actor: params.actor,
          action: "SCIM_USER_UPDATED",
          targetId: user.id,
          metadata: { email: user.email, reactivated: true },
        },
        tx
      );
    });
  }
}

function normalizeScimPath(rawPath: string): string {
  // Strip optional SCIM core schema URN prefix e.g. `urn:ietf:params:scim:schemas:core:2.0:User:name.givenName`
  return rawPath
    .trim()
    .replace(/^urn:ietf:params:scim:schemas:[^:]+:[^:]+:[^:]+:/i, "")
    .toLowerCase();
}

async function applySingleScimAttributePatch(params: {
  principal: ScimPrincipal;
  userId: string;
  actor: string;
  attrPath: string;
  value: unknown;
}) {
  const normalizedPath = normalizeScimPath(params.attrPath);

  if (normalizedPath === "active") {
    const boolVal =
      typeof params.value === "boolean"
        ? params.value
        : params.value === "true"
        ? true
        : params.value === "false"
        ? false
        : null;
    if (boolVal === null) {
      throw new HttpError(
        400,
        "SCIM patch: 'active' must be a boolean",
        "SCIM_MALFORMED"
      );
    }
    await setActivationState({
      organizationId: params.principal.organizationId,
      userId: params.userId,
      actor: params.actor,
      active: boolVal,
    });
    return;
  }

  const namePaths: Record<string, "formatted" | "given" | "family"> = {
    "name.formatted": "formatted",
    displayname: "formatted",
    "name.givenname": "given",
    givenname: "given",
    "name.familyname": "family",
    familyname: "family",
  };

  if (
    normalizedPath === "name" &&
    params.value &&
    typeof params.value === "object"
  ) {
    const nameObj = params.value as Record<string, unknown>;
    if (typeof nameObj.formatted === "string") {
      await applySingleScimAttributePatch({
        ...params,
        attrPath: "name.formatted",
        value: nameObj.formatted,
      });
    } else {
      if (typeof nameObj.givenName === "string") {
        await applySingleScimAttributePatch({
          ...params,
          attrPath: "name.givenName",
          value: nameObj.givenName,
        });
      }
      if (typeof nameObj.familyName === "string") {
        await applySingleScimAttributePatch({
          ...params,
          attrPath: "name.familyName",
          value: nameObj.familyName,
        });
      }
    }
    return;
  }

  const namePart = namePaths[normalizedPath];
  if (namePart && (typeof params.value === "string" || params.value === null)) {
    const user = await loadOrgUser(
      params.principal.organizationId,
      params.userId
    );
    const parts = user.name.split(" ");
    let nextName: string;
    if (namePart === "formatted" || params.value === null) {
      nextName = (params.value ?? user.email).slice(0, 80);
    } else {
      const given =
        namePart === "given" ? String(params.value) : (parts[0] ?? "");
      const family =
        namePart === "family"
          ? String(params.value)
          : parts.slice(1).join(" ");
      nextName = [given, family].filter(Boolean).join(" ").slice(0, 80);
    }
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { name: nextName } });
      await recordAuditEvent(
        {
          organizationId: params.principal.organizationId,
          actor: params.actor,
          action: "SCIM_USER_UPDATED",
          targetId: user.id,
          metadata: { email: user.email, name: nextName },
        },
        tx
      );
    });
  }
}

/**
 * SCIM PATCH (RFC 7644 §3.5.2). Supports both Okta path-targeted operations
 * (`{ op: "replace", path: "active", value: false }`) and Microsoft Entra ID
 * partial-object operations (`{ op: "Replace", value: { active: false, "name.givenName": "Ada" } }`).
 */
export async function scimPatchUser(params: {
  principal: ScimPrincipal;
  userId: string;
  operations: Array<{ op: string; path?: string; value?: unknown }>;
  actor: string;
}) {
  requireIsolatedDirectoryTest();
  await loadOrgUser(params.principal.organizationId, params.userId);

  for (const operation of params.operations) {
    const opName = String(operation.op ?? "").toLowerCase();
    if (opName !== "replace" && opName !== "add") {
      continue;
    }

    const rawPath = String(operation.path ?? "").trim();
    if (!rawPath) {
      if (operation.value && typeof operation.value === "object") {
        const valueObj = operation.value as Record<string, unknown>;
        for (const [entryKey, entryVal] of Object.entries(valueObj)) {
          await applySingleScimAttributePatch({
            principal: params.principal,
            userId: params.userId,
            actor: params.actor,
            attrPath: entryKey,
            value: entryVal,
          });
        }
      }
      continue;
    }

    await applySingleScimAttributePatch({
      principal: params.principal,
      userId: params.userId,
      actor: params.actor,
      attrPath: rawPath,
      value: operation.value,
    });
  }

  const finalUser = await prisma.user.findUniqueOrThrow({
    where: { id: params.userId },
  });
  return scimUserResource(finalUser);
}

export async function scimDeactivateViaDelete(params: {
  principal: ScimPrincipal;
  userId: string;
  actor: string;
}) {
  requireIsolatedDirectoryTest();
  const user = await loadOrgUser(
    params.principal.organizationId,
    params.userId
  );
  if (user.deactivatedAt === null) {
    await deactivateUser(params.principal.organizationId, user.id, params.actor);
  }
  const refreshed = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
  });
  return scimUserResource(refreshed);
}
