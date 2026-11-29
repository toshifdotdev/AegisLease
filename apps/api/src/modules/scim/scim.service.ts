import crypto from "node:crypto";
import { prisma } from "../../config/prisma";
import { markApiTokenRevokedInRedis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { sha256Hex } from "../auth/crypto-auth";
import { hashPassword } from "../auth/crypto-auth";

/**
 * SCIM 2.0 (RFC 7644) — user lifecycle automation for enterprise IdPs
 * (Okta, Entra ID, OneLogin). Joiner/mover/leaver: provisioning creates the
 * vault account, updates flow through PUT/PATCH, deactivation revokes every
 * session and PAT the user holds.
 *
 * Auth: per-organization bearer tokens (agl_scim_...) minted by an admin —
 * IdPs hold exactly one token per integration, revocable in O(1).
 */

export interface ScimPrincipal {
  organizationId: string;
  tokenId: string;
}

export async function createScimToken(
  principal: AuthenticatedPrincipal,
  organizationId: string
) {
  if (principal.authType !== "JWT") {
    throw new HttpError(
      403,
      "SCIM tokens are managed from the web session",
      "FORBIDDEN"
    );
  }
  await assertOrgRole(principal, organizationId, "ADMIN");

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
    rawToken, // shown once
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

  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "SCIM_TOKEN_REVOKED",
    targetId: token.id,
    metadata: { tokenPrefix: token.tokenPrefix },
  });

  return { revoked: true };
}

/** Bearer auth for /scim/v2 endpoints (agl_scim_... tokens). */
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
  const token = await prisma.scimToken.findUnique({
    where: { tokenHash: sha256Hex(raw) },
  });
  if (!token || token.revokedAt !== null) {
    throw new HttpError(401, "Invalid SCIM token", "UNAUTHORIZED");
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
    typeof resource.userName === "string" ? resource.userName.trim().toLowerCase() : "";
  if (!userName) {
    throw new HttpError(400, "SCIM user requires userName (email)", "SCIM_NO_USERNAME");
  }
  const name = (resource.name ?? {}) as Record<string, unknown>;
  return {
    userName,
    name: {
      givenName: typeof name.givenName === "string" ? name.givenName : undefined,
      familyName: typeof name.familyName === "string" ? name.familyName : undefined,
      formatted: typeof name.formatted === "string" ? name.formatted : undefined,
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
      data: { revokedAt: new Date() },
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

function toResource(user: {
  id: string;
  email: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
  deactivatedAt: Date | null;
}) {
  return scimUserResource(user);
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
    Resources: users.map((u) =>
      toResource({
        id: u.id,
        email: u.email,
        name: u.name,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
        deactivatedAt: u.deactivatedAt,
      })
    ),
  };
}

export async function scimGetUser(params: {
  principal: ScimPrincipal;
  userId: string;
}) {
  const user = await prisma.user.findFirst({
    where: {
      id: params.userId,
      memberships: { some: { organizationId: params.principal.organizationId } },
    },
  });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }
  return toResource(user);
}

export async function scimCreateUser(params: {
  principal: ScimPrincipal;
  resource: Record<string, unknown>;
  actor: string;
}) {
  const input = parseScimUser(params.resource);
  const existing = await prisma.user.findUnique({
    where: { email: input.userName },
  });

  if (existing) {
    // IdP re-provisioned a vault user into this org — link them instead.
    const alreadyMember = await prisma.orgMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: params.principal.organizationId,
          userId: existing.id,
        },
      },
    });
    if (alreadyMember) {
      throw new HttpError(409, "User already in this organization", "MEMBER_EXISTS");
    }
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
    return toResource(existing);
  }

  // SSO-style account: unusable random password — the IdP owns authentication.
  const passwordHash = await hashPassword(crypto.randomBytes(32).toString("hex"));

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: input.userName,
        name: buildName(input).slice(0, 80),
        passwordHash,
        emailVerified: true, // the IdP already verified this identity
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

  return toResource(created);
}

export async function scimUpdateUser(params: {
  principal: ScimPrincipal;
  userId: string;
  resource: Record<string, unknown>;
  actor: string;
}) {
  const input = parseScimUser(params.resource);
  const user = await prisma.user.findFirst({
    where: {
      id: params.userId,
      memberships: { some: { organizationId: params.principal.organizationId } },
    },
  });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }

  const shouldDeactivate = !input.active && user.deactivatedAt === null;
  const shouldReactivate = input.active && user.deactivatedAt !== null;

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.user.update({
      where: { id: user.id },
      data: {
        name: buildName(input).slice(0, 80),
        ...(shouldDeactivate ? { deactivatedAt: new Date() } : {}),
        ...(shouldReactivate ? { deactivatedAt: null } : {}),
      },
    });
    await recordAuditEvent(
      {
        organizationId: params.principal.organizationId,
        actor: params.actor,
        action: "SCIM_USER_UPDATED",
        targetId: user.id,
        metadata: { email: user.email, active: input.active, name: u.name },
      },
      tx
    );
    return u;
  });

  if (shouldDeactivate) {
    await deactivateUser(params.principal.organizationId, user.id, params.actor);
  }

  return toResource(updated);
}

export async function scimPatchUser(params: {
  principal: ScimPrincipal;
  userId: string;
  operations: Array<{ op: string; path?: string; value?: unknown }>;
  actor: string;
}) {
  const user = await prisma.user.findFirst({
    where: {
      id: params.userId,
      memberships: { some: { organizationId: params.principal.organizationId } },
    },
  });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }

  for (const op of params.operations) {
    const path = (op.path ?? "").toLowerCase();
    if (op.op !== "replace") {
      throw new HttpError(
        400,
        `Unsupported SCIM patch op: ${op.op}`,
        "SCIM_PATCH_UNSUPPORTED"
      );
    }

    if (path === "active" && typeof op.value === "boolean") {
      if (op.value === false && user.deactivatedAt === null) {
        await deactivateUser(
          params.principal.organizationId,
          user.id,
          params.actor
        );
      } else if (op.value === true && user.deactivatedAt !== null) {
        await prisma.user.update({
          where: { id: user.id },
          data: { deactivatedAt: null },
        });
        await recordAuditEvent({
          organizationId: params.principal.organizationId,
          actor: params.actor,
          action: "SCIM_USER_UPDATED",
          targetId: user.id,
          metadata: { email: user.email, reactivated: true },
        });
      }
    } else if (path === "name.givenname" || path === "name.familyname") {
      const nameChange = String(op.value ?? "").slice(0, 40);
      const parts = user.name.split(" ");
      const next =
        path === "name.givenname"
          ? [nameChange, parts.slice(1).join(" ")].filter(Boolean)
          : [parts[0] ?? "", nameChange].filter(Boolean);
      await prisma.user.update({
        where: { id: user.id },
        data: { name: next.join(" ").slice(0, 80) },
      });
    } else if (!op.path) {
      await scimUpdateUser({
        principal: params.principal,
        userId: user.id,
        resource: (op.value as Record<string, unknown>) ?? {},
        actor: params.actor,
      });
    }
    // refresh the local copy for subsequent operations
    const refreshed = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    user.name = refreshed.name;
    user.deactivatedAt = refreshed.deactivatedAt;
  }

  const refreshed = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
  });
  return toResource(refreshed);
}

export async function scimDeactivateViaDelete(params: {
  principal: ScimPrincipal;
  userId: string;
  actor: string;
}) {
  // RFC 7644 DELETE is optional; mainstream IdPs use active=false — treat
  // DELETE as deactivation so we never lose audit history through FK cascades.
  const user = await prisma.user.findFirst({
    where: {
      id: params.userId,
      memberships: { some: { organizationId: params.principal.organizationId } },
    },
  });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }
  if (user.deactivatedAt === null) {
    await deactivateUser(params.principal.organizationId, user.id, params.actor);
  }
  return toResource(user);
}
