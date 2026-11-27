import crypto from "node:crypto";
import {
  PLAN_QUOTAS,
  type AddOrgMemberInput,
  type CreateApiTokenInput,
  type CreateOrganizationInput,
  type CreateServiceTokenInput,
  type LoginUserInput,
  type RegisterUserInput,
} from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { markApiTokenRevokedInRedis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import type { AuthenticatedPrincipal } from "./auth.middleware";
import { assertOrgRole } from "./auth.middleware";
import {
  generateCliApiToken,
  generateRefreshToken,
  generateServiceToken,
  hashPassword,
  sha256Hex,
  signAccessToken,
  verifyPassword,
} from "./crypto-auth";

const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function slugifyOrgName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${base || "org"}-${suffix}`;
}

async function issueAuthTokens(user: { id: string; email: string; name: string }) {
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    name: user.name,
  });
  const refresh = generateRefreshToken();

  await prisma.refreshSession.create({
    data: {
      userId: user.id,
      tokenHash: refresh.tokenHash,
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    },
  });

  return {
    accessToken,
    refreshToken: refresh.rawToken,
  };
}

export async function registerUser(input: RegisterUserInput) {
  const existing = await prisma.user.findUnique({
    where: { email: input.email },
  });
  if (existing) {
    throw new HttpError(409, "An account with this email already exists", "EMAIL_EXISTS");
  }

  const passwordHash = await hashPassword(input.password);
  const orgName = input.organizationName ?? `${input.name}'s Workspace`;
  const orgSlug = slugifyOrgName(orgName);

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: input.email,
        name: input.name,
        passwordHash,
      },
    });

    const organization = await tx.organization.create({
      data: {
        name: orgName,
        slug: orgSlug,
        planTier: "SPARK",
        members: {
          create: {
            userId: user.id,
            role: "OWNER",
          },
        },
      },
    });

    await recordAuditEvent(
      {
        organizationId: organization.id,
        actor: user.email,
        action: "ORG_CREATED",
        targetId: organization.id,
        metadata: { slug: organization.slug, planTier: organization.planTier },
      },
      tx
    );

    return { user, organization };
  });

  const tokens = await issueAuthTokens(created.user);

  return {
    user: {
      id: created.user.id,
      email: created.user.email,
      name: created.user.name,
    },
    organization: created.organization,
    ...tokens,
  };
}

export async function loginUser(input: LoginUserInput) {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    include: {
      memberships: {
        include: { organization: true },
      },
    },
  });

  if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
    throw new HttpError(401, "Invalid email or password", "INVALID_CREDENTIALS");
  }

  const tokens = await issueAuthTokens(user);

  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
    },
    organizations: user.memberships.map((m) => ({
      ...m.organization,
      role: m.role,
    })),
    ...tokens,
  };
}

export async function rotateRefreshToken(rawRefreshToken: string) {
  const tokenHash = sha256Hex(rawRefreshToken);
  const session = await prisma.refreshSession.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (
    !session ||
    session.revokedAt !== null ||
    session.expiresAt.getTime() <= Date.now()
  ) {
    throw new HttpError(401, "Invalid or expired refresh token", "UNAUTHORIZED");
  }

  await prisma.refreshSession.update({
    where: { id: session.id },
    data: { revokedAt: new Date() },
  });

  return issueAuthTokens(session.user);
}

export async function getCurrentUserProfile(principal: AuthenticatedPrincipal) {
  const user = await prisma.user.findUnique({
    where: { id: principal.userId },
    include: {
      memberships: {
        include: { organization: true },
      },
    },
  });

  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }

  return {
    id: user.id,
    email: principal.email,
    name: principal.name,
    authType: principal.authType,
    scopedOrgId: principal.scopedOrgId ?? null,
    scopedProjectId: principal.scopedProjectId ?? null,
    scopedEnvironment: principal.scopedEnvironment ?? null,
    organizations: user.memberships.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
      slug: m.organization.slug,
      planTier: m.organization.planTier,
      role: m.role,
      quotas: PLAN_QUOTAS[m.organization.planTier],
    })),
  };
}

export async function createOrganization(
  principal: AuthenticatedPrincipal,
  input: CreateOrganizationInput
) {
  if (principal.authType === "API_TOKEN") {
    throw new HttpError(
      403,
      "CLI API tokens cannot create new organizations",
      "FORBIDDEN"
    );
  }

  const slug = input.slug ?? slugifyOrgName(input.name);
  const exists = await prisma.organization.findUnique({ where: { slug } });
  if (exists) {
    throw new HttpError(409, "Organization slug is already taken", "SLUG_EXISTS");
  }

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: {
        name: input.name,
        slug,
        planTier: "SPARK",
        members: {
          create: {
            userId: principal.userId,
            role: "OWNER",
          },
        },
      },
    });

    await recordAuditEvent(
      {
        organizationId: org.id,
        actor: principal.email,
        action: "ORG_CREATED",
        targetId: org.id,
        metadata: { slug: org.slug, planTier: org.planTier },
      },
      tx
    );

    return org;
  });
}

export async function addOrganizationMember(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  input: AddOrgMemberInput
) {
  const { organization } = await assertOrgRole(principal, organizationId, "ADMIN");
  const quota = PLAN_QUOTAS[organization.planTier];

  const seatCount = await prisma.orgMember.count({ where: { organizationId } });
  if (seatCount >= quota.maxSeats) {
    throw new HttpError(
      403,
      `Seat limit reached for ${organization.planTier} tier (${quota.maxSeats} seats max). Upgrade plan to invite more teammates.`,
      "PLAN_QUOTA_EXCEEDED"
    );
  }

  const targetUser = await prisma.user.findUnique({
    where: { email: input.email },
  });
  if (!targetUser) {
    throw new HttpError(
      404,
      "Target user must register an AegisLease account first",
      "USER_NOT_FOUND"
    );
  }

  const existingMember = await prisma.orgMember.findUnique({
    where: {
      organizationId_userId: {
        organizationId,
        userId: targetUser.id,
      },
    },
  });
  if (existingMember) {
    throw new HttpError(409, "User is already in this organization", "MEMBER_EXISTS");
  }

  return prisma.$transaction(async (tx) => {
    const member = await tx.orgMember.create({
      data: {
        organizationId,
        userId: targetUser.id,
        role: input.role,
      },
      include: {
        user: { select: { id: true, email: true, name: true } },
      },
    });

    await recordAuditEvent(
      {
        organizationId,
        actor: principal.email,
        action: "MEMBER_ADDED",
        targetId: targetUser.id,
        metadata: { memberEmail: targetUser.email, role: input.role },
      },
      tx
    );

    return member;
  });
}

export async function createCliApiToken(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  input: CreateApiTokenInput
) {
  await assertOrgRole(principal, organizationId, "READER");
  const generated = generateCliApiToken();
  const expiresAt = new Date(
    Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000
  );

  const apiToken = await prisma.apiToken.create({
    data: {
      organizationId,
      userId: principal.userId,
      name: input.name,
      tokenPrefix: generated.tokenPrefix,
      tokenHash: generated.tokenHash,
      expiresAt,
    },
  });

  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "API_TOKEN_CREATED",
    targetId: apiToken.id,
    metadata: { name: input.name, tokenPrefix: generated.tokenPrefix },
  });

  return {
    id: apiToken.id,
    name: apiToken.name,
    tokenPrefix: apiToken.tokenPrefix,
    rawToken: generated.rawToken, // Shown once at creation time!
    expiresAt: apiToken.expiresAt,
  };
}

export async function revokeCliApiToken(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  tokenId: string
) {
  await assertOrgRole(principal, organizationId, "READER");

  const token = await prisma.apiToken.findFirst({
    where: { id: tokenId, organizationId },
  });
  if (!token) {
    throw new HttpError(404, "API token not found", "NOT_FOUND");
  }

  if (token.userId !== principal.userId) {
    await assertOrgRole(principal, organizationId, "ADMIN");
  }

  await prisma.apiToken.update({
    where: { id: token.id },
    data: { revokedAt: new Date() },
  });
  await markApiTokenRevokedInRedis(token.tokenHash);

  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "API_TOKEN_REVOKED",
    targetId: token.id,
    metadata: { tokenPrefix: token.tokenPrefix },
  });

  return { id: token.id, revoked: true };
}

export async function createEnvironmentServiceToken(
  principal: AuthenticatedPrincipal,
  input: CreateServiceTokenInput
) {
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(
      403,
      "Service tokens cannot mint nested service tokens",
      "FORBIDDEN"
    );
  }

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  const requiredRole = input.environment === "prod" ? "ADMIN" : "DEVELOPER";
  await assertOrgRole(principal, project.organizationId, requiredRole);

  const generated = generateServiceToken();
  const expiresAt = new Date(
    Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000
  );

  const st = await prisma.serviceToken.create({
    data: {
      organizationId: project.organizationId,
      projectId: project.id,
      environmentName: input.environment,
      createdByUserId: principal.userId,
      name: input.name,
      tokenPrefix: generated.tokenPrefix,
      tokenHash: generated.tokenHash,
      allowDynamicDb: input.allowDynamicDb,
      expiresAt,
    },
  });

  await recordAuditEvent({
    organizationId: project.organizationId,
    projectId: project.id,
    actor: principal.email,
    action: "SERVICE_TOKEN_CREATED",
    targetId: st.id,
    metadata: {
      name: st.name,
      environment: st.environmentName,
      allowDynamicDb: st.allowDynamicDb,
      tokenPrefix: st.tokenPrefix,
    },
  });

  return {
    id: st.id,
    projectId: st.projectId,
    environment: st.environmentName,
    name: st.name,
    tokenPrefix: st.tokenPrefix,
    allowDynamicDb: st.allowDynamicDb,
    rawToken: generated.rawToken,
    expiresAt: st.expiresAt,
  };
}

export async function listProjectServiceTokens(
  principal: AuthenticatedPrincipal,
  projectId: string
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "READER");

  return prisma.serviceToken.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      environmentName: true,
      tokenPrefix: true,
      allowDynamicDb: true,
      lastUsedAt: true,
      expiresAt: true,
      revokedAt: true,
      createdAt: true,
    },
  });
}

export async function revokeProjectServiceToken(
  principal: AuthenticatedPrincipal,
  projectId: string,
  tokenId: string
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "ADMIN");

  const token = await prisma.serviceToken.findFirst({
    where: { id: tokenId, projectId },
  });
  if (!token) {
    throw new HttpError(404, "Service token not found", "NOT_FOUND");
  }

  await prisma.serviceToken.update({
    where: { id: token.id },
    data: { revokedAt: new Date() },
  });
  await markApiTokenRevokedInRedis(token.tokenHash);

  await recordAuditEvent({
    organizationId: project.organizationId,
    projectId: project.id,
    actor: principal.email,
    action: "SERVICE_TOKEN_REVOKED",
    targetId: token.id,
    metadata: { tokenPrefix: token.tokenPrefix, environment: token.environmentName },
  });

  return { id: token.id, revoked: true };
}
