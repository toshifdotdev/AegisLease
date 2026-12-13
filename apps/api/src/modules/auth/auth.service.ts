import { lockWorkspacePlan } from "../billing/plan-lock";
import { endMemberAccess, liveDatabaseLeaseIds, revokeMemberCredentials } from "../orgs/member-access";
import { createExternalSession, takeTwoFactorTicket } from "./oidc.service";
import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  PLAN_QUOTAS,
  type AcceptOrgInviteInput,
  type AddOrgMemberInput,
  type ConfirmTwoFactorInput,
  type CreateApiTokenInput,
  type CreateOrgInviteInput,
  type CreateOrganizationInput,
  type CreateServiceTokenInput,
  type DisableTwoFactorInput,
  type LoginUserInput,
  type RegisterUserInput,
  type ResetPasswordInput,
  type SecretEnvelope,
  type UpdateOrgMemberRoleInput,
  FREE_WORKSPACES_PER_OWNER,
} from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { markApiTokenRevokedInRedis, redis } from "../../config/redis";
import { env } from "../../config/env";
import { parseListPagination, buildPagination, type ListPagination } from "../../utils/pagination";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import { avatarVersionOf } from "../media/avatars.service";
import { readMediaStorageConfig } from "../media/storage";
import { logoVersionOf } from "../orgs/orgs.service";
import {
  isEmailDeliveryConfigured,
  sendEmailVerificationEmail,
  sendOrgInviteEmail,
  sendPasswordResetEmail,
} from "../email/email.service";
import { decryptSecret, encryptSecret } from "../crypto/envelope";
import { keyring } from "../crypto/keyring";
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
import {
  buildOtpauthUrl,
  generateTotpSecret,
  verifyTotpCode,
} from "./totp";
import { assertPasswordNotBreached } from "./password-breach";
import { ORG_ROLE_WEIGHT, type OrgRole } from "@aegislease/shared";

const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const VERIFY_EMAIL_TTL_SECONDS = 24 * 60 * 60;
const PASSWORD_RESET_TTL_SECONDS = 15 * 60;
const PASSWORD_RESET_REQUEST_WINDOW_SECONDS = 60 * 60;
const PASSWORD_RESET_MAX_REQUESTS_PER_HOUR = 5;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RECOVERY_CODE_COUNT = 8;

// Same shape and cost as a real hash; no password matches it.
const UNKNOWN_ACCOUNT_HASH = `${"0".repeat(32)}:${"0".repeat(128)}`;
const TOTP_USED_PREFIX = "aegis:totp-used:";
const VERIFY_EMAIL_PREFIX = "aegis:verify-email:";
const PASSWORD_RESET_PREFIX = "aegis:pwreset:";
const PASSWORD_RESET_REQUEST_PREFIX = "aegis:pwreset:req:";
const ACCOUNT_LOCKOUT_PREFIX = "aegis:acctlock:";

export interface SessionDeviceMeta {
  userAgent?: string | null;
  ipAddress?: string | null;
}

async function issueAuthTokens(
  user: { id: string; email: string; name: string },
  device?: SessionDeviceMeta
) {
  const refresh = generateRefreshToken();
  const session = await prisma.refreshSession.create({
    data: {
      userId: user.id,
      tokenHash: refresh.tokenHash,
      userAgent: device?.userAgent ?? null,
      ipAddress: device?.ipAddress ?? null,
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    },
    select: { id: true },
  });
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    name: user.name,
    sid: session.id,
  });

  return {
    accessToken,
    refreshToken: refresh.rawToken,
  };
}

function slugifyOrgName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${base || "org"}-${suffix}`;
}

export async function registerUser(
  input: RegisterUserInput,
  device?: SessionDeviceMeta
) {
  const existing = await prisma.user.findUnique({
    where: { email: input.email },
  });
  if (existing) {
    throw new HttpError(409, "An account with this email already exists", "EMAIL_EXISTS");
  }

  const invite = input.inviteToken
    ? await prisma.orgInvite.findUnique({ where: { tokenHash: sha256Hex(input.inviteToken) } })
    : null;
  if (input.inviteToken) {
    if (
      !invite ||
      invite.acceptedAt ||
      invite.revokedAt ||
      invite.expiresAt.getTime() <= Date.now()
    ) {
      throw new HttpError(400, "This invite is invalid, expired, or already used", "INVALID_INVITE");
    }
    if (invite.email !== input.email) {
      throw new HttpError(
        400,
        "This invite was issued for a different email address",
        "INVITE_EMAIL_MISMATCH"
      );
    }
  }

  await assertPasswordNotBreached(input.password);
  const passwordHash = await hashPassword(input.password);
  const orgName = input.organizationName ?? `${input.name}'s Workspace`;
  const orgSlug = slugifyOrgName(orgName);
  const emailDeliverable = isEmailDeliveryConfigured();

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: input.email,
        name: input.name,
        passwordHash,
        // With no mail provider configured (local dev / CI) accounts are
        // verified immediately; with Resend configured, login is gated until
        // the verification link is clicked.
        emailVerified: !emailDeliverable,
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

    if (invite) {
      await tx.orgMember.create({
        data: {
          organizationId: invite.organizationId,
          userId: user.id,
          role: invite.role,
        },
      });
      await tx.orgInvite.update({
        where: { id: invite.id },
        data: { acceptedAt: new Date() },
      });
      await recordAuditEvent(
        {
          organizationId: invite.organizationId,
          actor: user.email,
          action: "MEMBER_ADDED",
          targetId: user.id,
          metadata: { memberEmail: user.email, role: invite.role, viaInvite: true },
        },
        tx
      );
    }

    return { user, organization };
  });

  const tokens = await issueAuthTokens(created.user, device);

  if (emailDeliverable) {
    const verifyUrl = await createEmailVerificationToken(created.user.id);
    sendEmailVerificationEmail(created.user.email, created.user.name, verifyUrl);
  }

  return {
    user: {
      id: created.user.id,
      email: created.user.email,
      name: created.user.name,
      emailVerified: created.user.emailVerified,
    },
    organization: created.organization,
    ...tokens,
  };
}

const SSO_TWO_FACTOR_MAX_ATTEMPTS = 5;

/**
 * Finishes a Google, GitHub, Microsoft, OIDC or SAML sign-in for an account with
 * two-factor authentication. The ticket proves the identity provider step; the code
 * proves the second factor. A ticket allows five wrong codes, then it's discarded.
 */
export async function completeSsoTwoFactor(input: { ticket: string; totpCode?: string; recoveryCode?: string }) {
  const userId = await takeTwoFactorTicket(input.ticket, false);
  if (!userId) throw new HttpError(401, "This sign-in expired. Sign in again.", "TWO_FACTOR_TICKET_INVALID");
  const attemptsKey = `aegis:sso-2fa:attempts:${sha256Hex(input.ticket)}`;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.deactivatedAt || !user.twoFactorEnabled) {
    await takeTwoFactorTicket(input.ticket, true);
    throw new HttpError(401, "This sign-in expired. Sign in again.", "TWO_FACTOR_TICKET_INVALID");
  }

  let ok = false;
  if (input.totpCode) {
    ok = verifyTotpCode(await decryptUserTwoFactorSecret(user), input.totpCode) && await claimTotpCode(user.id, input.totpCode);
  } else if (input.recoveryCode) {
    const hashes = JSON.parse(user.twoFactorRecoveryCodes ?? "[]") as string[];
    const index = hashes.indexOf(sha256Hex(normalizeRecoveryCode(input.recoveryCode)));
    if (index !== -1) {
      hashes.splice(index, 1);
      const burned = await prisma.user.updateMany({
        where: { id: user.id, twoFactorRecoveryCodes: user.twoFactorRecoveryCodes },
        data: { twoFactorRecoveryCodes: JSON.stringify(hashes) },
      });
      ok = burned.count === 1;
    }
  }
  if (!ok) {
    const attempts = await redis.incr(attemptsKey);
    if (attempts === 1) await redis.expire(attemptsKey, 300);
    if (attempts >= SSO_TWO_FACTOR_MAX_ATTEMPTS) {
      await takeTwoFactorTicket(input.ticket, true);
      throw new HttpError(401, "Too many wrong codes. Sign in again.", "TWO_FACTOR_TICKET_INVALID");
    }
    throw new HttpError(401, "That code didn't match", "TWO_FACTOR_INVALID");
  }
  // Only the request that removes the ticket opens a session.
  if (!(await takeTwoFactorTicket(input.ticket, true))) {
    throw new HttpError(401, "This sign-in expired. Sign in again.", "TWO_FACTOR_TICKET_INVALID");
  }
  await redis.del(attemptsKey);
  return createExternalSession(user);
}

/**
 * An authenticator code works once. A code seen over someone's shoulder, or
 * captured by a phishing page, can't be replayed while it's still current.
 * The key outlives the code's acceptance window (now ± one 30 s step).
 */
async function claimTotpCode(userId: string, code: string): Promise<boolean> {
  return (await redis.set(`${TOTP_USED_PREFIX}${userId}:${code.trim()}`, "1", "EX", 120, "NX")) === "OK";
}

async function assertAccountNotLocked(emailHash: string): Promise<void> {
  const lockKey = `${ACCOUNT_LOCKOUT_PREFIX}${emailHash}`;
  const failCount = await redis.get(lockKey);
  if (failCount && Number(failCount) >= env.AEGIS_ACCOUNT_LOCKOUT_MAX_ATTEMPTS) {
    const ttl = await redis.ttl(lockKey);
    throw new HttpError(
      423,
      `Account temporarily locked after ${env.AEGIS_ACCOUNT_LOCKOUT_MAX_ATTEMPTS} failed login attempts. Try again in ${Math.max(
        1,
        Math.ceil(ttl / 60)
      )} minute(s).`,
      "ACCOUNT_LOCKED"
    );
  }
}

async function recordFailedLoginAttempt(emailHash: string): Promise<void> {
  const lockKey = `${ACCOUNT_LOCKOUT_PREFIX}${emailHash}`;
  const attempts = await redis.incr(lockKey);
  if (attempts === 1) {
    await redis.expire(lockKey, env.AEGIS_ACCOUNT_LOCKOUT_WINDOW_SECONDS);
  }
}

export async function loginUser(
  input: LoginUserInput,
  device?: SessionDeviceMeta
) {
  const emailHash = sha256Hex(input.email);
  await assertAccountNotLocked(emailHash);

  const user = await prisma.user.findUnique({
    where: { email: input.email },
    include: {
      memberships: {
        include: { organization: true },
      },
    },
  });

  // Count failures for unknown emails too, and check the password before saying an
  // account is deactivated, so neither the lockout nor that message reveals who has an account.
  // An unknown email still pays for one scrypt, so response time doesn't reveal it either.
  const passwordOk = await verifyPassword(input.password, user?.passwordHash ?? UNKNOWN_ACCOUNT_HASH);
  if (!user || !passwordOk) {
    await recordFailedLoginAttempt(emailHash);
    throw new HttpError(401, "Invalid email or password", "INVALID_CREDENTIALS");
  }

  if (user.deactivatedAt !== null) {
    throw new HttpError(
      403,
      "This account has been deactivated by your organization. Contact your administrator.",
      "ACCOUNT_DEACTIVATED"
    );
  }

  if (!user.emailVerified) {
    // Older accounts can predate verification emails and have no signed-in session.
    const canSend = await redis.set(`aegis:login-verification:${user.id}`, "1", "EX", 300, "NX");
    if (canSend) {
      const verifyUrl = await createEmailVerificationToken(user.id);
      sendEmailVerificationEmail(user.email, user.name, verifyUrl);
    }
    throw new HttpError(
      403,
      "Check your email for a verification link before signing in. If it hasn't arrived, try signing in again in five minutes.",
      "EMAIL_NOT_VERIFIED"
    );
  }

  if (user.twoFactorEnabled) {
    if (input.totpCode) {
      const secretBase32 = await decryptUserTwoFactorSecret(user);
      if (!verifyTotpCode(secretBase32, input.totpCode) || !(await claimTotpCode(user.id, input.totpCode))) {
        await recordFailedLoginAttempt(emailHash);
        throw new HttpError(401, "Invalid two-factor code", "TWO_FACTOR_INVALID");
      }
    } else if (input.recoveryCode) {
      const normalized = normalizeRecoveryCode(input.recoveryCode);
      const hashes = JSON.parse(user.twoFactorRecoveryCodes ?? "[]") as string[];
      const codeHash = sha256Hex(normalized);
      const index = hashes.indexOf(codeHash);
      if (index === -1) {
        await recordFailedLoginAttempt(emailHash);
        throw new HttpError(401, "Invalid two-factor recovery code", "TWO_FACTOR_INVALID");
      }
      // Single-use: burn the recovery code on success. The write only lands if the
      // list is unchanged, so two sign-ins racing with one code can't both succeed.
      hashes.splice(index, 1);
      const burned = await prisma.user.updateMany({
        where: { id: user.id, twoFactorRecoveryCodes: user.twoFactorRecoveryCodes },
        data: { twoFactorRecoveryCodes: JSON.stringify(hashes) },
      });
      if (burned.count !== 1) {
        throw new HttpError(401, "Invalid two-factor recovery code", "TWO_FACTOR_INVALID");
      }
    } else {
      throw new HttpError(
        401,
        "Two-factor authentication is enabled for this account. Provide a 6-digit authenticator code.",
        "TWO_FACTOR_REQUIRED"
      );
    }
  }

  await redis.del(ACCOUNT_LOCKOUT_PREFIX + emailHash);

  const tokens = await issueAuthTokens(user, device);

  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      emailVerified: user.emailVerified,
      twoFactorEnabled: user.twoFactorEnabled,
    },
    organizations: user.memberships.map((m) => ({
      ...m.organization,
      role: m.role,
    })),
    ...tokens,
  };
}

export async function rotateRefreshToken(
  rawRefreshToken: string,
  device?: SessionDeviceMeta
) {
  const tokenHash = sha256Hex(rawRefreshToken);
  const session = await prisma.refreshSession.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (
    !session ||
    session.expiresAt.getTime() <= Date.now()
  ) {
    throw new HttpError(401, "Invalid or expired refresh token", "UNAUTHORIZED");
  }

  if (session.revokedAt !== null && session.revokedReason !== "rotation") {
    // Manually revoked / member-removed / password-reset: plain rejection.
    throw new HttpError(401, "Invalid or expired refresh token", "UNAUTHORIZED");
  }

  if (session.revokedAt !== null) {
    // REFRESH-TOKEN REUSE DETECTION: this token was already rotated once and
    // is being presented again — the classic signal of a stolen refresh token
    // (the legitimate client replaced it on first use). Kill the whole
    // session family so the attacker is locked out along with any copy.
    const revoked = await prisma.refreshSession.updateMany({
      where: { userId: session.userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: "token-reuse-detected" },
    });

    await recordAuditEvent({
      organizationId: null,
      actor: session.user.email,
      action: "REFRESH_TOKEN_REUSE",
      targetId: session.id,
      metadata: {
        email: session.user.email,
        sessionsRevoked: revoked.count,
      },
    });

    throw new HttpError(
      401,
      "This session was already rotated. All sessions have been signed out as a security precaution — please log in again.",
      "REFRESH_TOKEN_REUSE"
    );
  }

  if (session.user.deactivatedAt !== null) {
    throw new HttpError(401, "Invalid or expired refresh token", "UNAUTHORIZED");
  }

  // Only one presentation of a refresh token can rotate it. Without the revokedAt
  // condition, two requests racing with the same token would both get a session,
  // so a stolen copy could be used alongside the real one without tripping reuse detection.
  const rotated = await prisma.refreshSession.updateMany({
    where: { id: session.id, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: "rotation", lastUsedAt: new Date() },
  });
  if (rotated.count !== 1) {
    throw new HttpError(401, "This session was just refreshed elsewhere. Sign in again if this keeps happening.", "UNAUTHORIZED");
  }

  return issueAuthTokens(session.user, device);
}

export async function getCurrentUserProfile(principal: AuthenticatedPrincipal) {
  const user = await prisma.user.findUnique({
    where: { id: principal.userId },
    include: {
      memberships: {
        where: principal.scopedOrgId ? { organizationId: principal.scopedOrgId } : undefined,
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
    emailVerified: user.emailVerified,
    twoFactorEnabled: user.twoFactorEnabled,
    avatarVersion: avatarVersionOf(user),
    imageUploadsEnabled: readMediaStorageConfig() !== null,
    // How many unused recovery codes are left, so people can make new ones before running out.
    recoveryCodesLeft: user.twoFactorEnabled ? (JSON.parse(user.twoFactorRecoveryCodes ?? "[]") as string[]).length : null,
    scopedOrgId: principal.scopedOrgId ?? null,
    scopedProjectId: principal.scopedProjectId ?? null,
    scopedEnvironment: principal.scopedEnvironment ?? null,
    organizations: user.memberships.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
      slug: m.organization.slug,
      planTier: m.organization.planTier,
      role: principal.authType === "SERVICE_TOKEN" ? "READER" : m.role,
      quotas: PLAN_QUOTAS[m.organization.planTier],
      logoVersion: logoVersionOf(m.organization),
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
    // Plans are per workspace, so the free plan's limits would multiply with
    // every new free workspace. Each person owns at most one; the user row lock
    // stops two simultaneous requests from both passing the count.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${principal.userId} FOR UPDATE`;
    const free = await tx.orgMember.findMany({
      where: { userId: principal.userId, role: "OWNER", organization: { planTier: "SPARK" } },
      select: { organization: { select: { name: true } } },
      take: FREE_WORKSPACES_PER_OWNER,
    });
    if (free.length >= FREE_WORKSPACES_PER_OWNER) {
      throw new HttpError(
        403,
        `You already own a free workspace (${free[0]!.organization.name}). Upgrade it to a paid plan, or delete it, to create another.`,
        "PLAN_QUOTA_EXCEEDED"
      );
    }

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

async function assertSeatAvailable(tx: Prisma.TransactionClient, organizationId: string) {
  const { tier, quota } = await lockWorkspacePlan(tx, organizationId);
  const seats = await tx.orgMember.count({ where: { organizationId } });
  if (seats >= quota.maxSeats) {
    throw new HttpError(403, `Seat limit reached for ${tier} (${quota.maxSeats} seats).`, "PLAN_QUOTA_EXCEEDED");
  }
}

export async function addOrganizationMember(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  input: AddOrgMemberInput
) {
  requireJwtPrincipal(principal);
  // Adding an existing account without its owner agreeing would let any admin pull
  // people into a workspace and probe which emails have accounts. People join by
  // accepting an emailed invite; this shortcut remains only for test fixtures.
  if (process.env.NODE_ENV !== "test") {
    throw new HttpError(403, "Invite people by email instead. They join when they accept the invite.", "DIRECT_ADD_DISABLED");
  }
  const { membership } = await assertOrgRole(principal, organizationId, "ADMIN");
  if (input.role === "OWNER" && membership.role !== "OWNER") {
    throw new HttpError(403, "Only an OWNER can grant OWNER access", "INSUFFICIENT_ROLE");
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
    await assertSeatAvailable(tx, organizationId);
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
  // A token can't mint more tokens, or revoking a leaked one would leave its offspring alive.
  requireJwtPrincipal(principal);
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

export async function listCliApiTokens(
  principal: AuthenticatedPrincipal,
  organizationId: string
) {
  const { membership } = await assertOrgRole(principal, organizationId, "READER");
  const isAdmin = membership.role === "OWNER" || membership.role === "ADMIN";

  const tokens = await prisma.apiToken.findMany({
    where: {
      organizationId,
      revokedAt: null,
      ...(isAdmin ? {} : { userId: principal.userId }),
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      tokenPrefix: true,
      lastUsedAt: true,
      expiresAt: true,
      createdAt: true,
      user: { select: { id: true, email: true, name: true } },
    },
  });

  return { tokens };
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
  if (token.revokedAt) {
    throw new HttpError(409, "This token is already revoked", "ALREADY_REVOKED");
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
    metadata: { name: token.name, tokenPrefix: token.tokenPrefix },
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
  requireJwtPrincipal(principal);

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
  projectId: string,
  pagination?: ListPagination
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "READER");

  const where = { projectId };
  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [serviceTokens, total] = await Promise.all([
    prisma.serviceToken.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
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
        createdBy: { select: { id: true, email: true, name: true } },
      },
    }),
    prisma.serviceToken.count({ where }),
  ]);

  return { serviceTokens, pagination: buildPagination(total, offset, limit) };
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
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(403, "Service tokens cannot revoke service tokens", "FORBIDDEN");
  }
  // Anyone who could create the token can revoke it: admins, or the member who
  // created it while they still have the role creating it needed.
  const { membership } = await assertOrgRole(principal, project.organizationId, "READER");

  const token = await prisma.serviceToken.findFirst({
    where: { id: tokenId, projectId },
  });
  if (!token) {
    throw new HttpError(404, "Service token not found", "NOT_FOUND");
  }
  const isAdmin = membership.role === "OWNER" || membership.role === "ADMIN";
  const ownDev = token.createdByUserId === principal.userId && token.environmentName !== "prod" && membership.role === "DEVELOPER";
  if (!isAdmin && !ownDev) {
    throw new HttpError(403, "Only admins, or the developer who created a non-production token, can revoke it", "INSUFFICIENT_ROLE");
  }
  if (token.revokedAt) {
    throw new HttpError(409, "This service token is already revoked", "ALREADY_REVOKED");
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
    metadata: { name: token.name, tokenPrefix: token.tokenPrefix, environment: token.environmentName },
  });

  return { id: token.id, revoked: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Account & access integrity: email verification, password reset, 2FA,
// session management, member lifecycle, and email invites.
// ─────────────────────────────────────────────────────────────────────────────

export function requireJwtPrincipal(principal: AuthenticatedPrincipal): void {
  if (principal.authType !== "JWT") {
    throw new HttpError(
      403,
      "This action requires an interactive browser session, not a machine token",
      "FORBIDDEN"
    );
  }
}

// Exported for integration tests and future admin tooling.
export async function createEmailVerificationToken(userId: string): Promise<string> {
  const rawToken = `agl_vf_${crypto.randomBytes(24).toString("hex")}`;
  await redis.set(
    `${VERIFY_EMAIL_PREFIX}${sha256Hex(rawToken)}`,
    userId,
    "EX",
    VERIFY_EMAIL_TTL_SECONDS
  );
  return `${env.APP_BASE_URL}/verify-email?token=${rawToken}`;
}

export async function resendVerificationEmail(
  principal: AuthenticatedPrincipal
): Promise<{ sent: boolean }> {
  requireJwtPrincipal(principal);
  const user = await prisma.user.findUnique({ where: { id: principal.userId } });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }
  if (user.emailVerified) {
    return { sent: false };
  }
  const verifyUrl = await createEmailVerificationToken(user.id);
  sendEmailVerificationEmail(user.email, user.name, verifyUrl);
  return { sent: true };
}

export async function verifyEmailToken(rawToken: string): Promise<{ verified: boolean }> {
  const tokenHash = sha256Hex(rawToken);
  const userId = await redis.get(`${VERIFY_EMAIL_PREFIX}${tokenHash}`);
  if (!userId) {
    throw new HttpError(
      400,
      "This verification link is invalid, expired, or already used",
      "VERIFICATION_TOKEN_INVALID"
    );
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }

  await prisma.user.update({ where: { id: user.id }, data: { emailVerified: true } });
  await redis.del(`${VERIFY_EMAIL_PREFIX}${tokenHash}`);

  await recordAuditEvent({
    organizationId: null,
    actor: user.email,
    action: "EMAIL_VERIFIED",
    targetId: user.id,
    metadata: { email: user.email },
  });

  return { verified: true };
}

export async function requestPasswordReset(email: string): Promise<{ accepted: boolean }> {
  const emailHash = sha256Hex(email);
  const reqKey = `${PASSWORD_RESET_REQUEST_PREFIX}${emailHash}`;
  const requests = await redis.incr(reqKey);
  if (requests === 1) {
    await redis.expire(reqKey, PASSWORD_RESET_REQUEST_WINDOW_SECONDS);
  }
  if (requests > PASSWORD_RESET_MAX_REQUESTS_PER_HOUR) {
    throw new HttpError(
      429,
      "Too many password reset requests for this address. Try again later.",
      "TOO_MANY_RESET_REQUESTS"
    );
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (user) {
    const rawToken = `agl_pr_${crypto.randomBytes(24).toString("hex")}`;
    await redis.set(
      `${PASSWORD_RESET_PREFIX}${sha256Hex(rawToken)}`,
      user.id,
      "EX",
      PASSWORD_RESET_TTL_SECONDS
    );
    sendPasswordResetEmail(user.email, `${env.APP_BASE_URL}/reset-password?token=${rawToken}`);
  }

  // Always the same response whether or not the account exists, so the
  // endpoint cannot be used to enumerate registered emails.
  return { accepted: true };
}

export async function resetPassword(
  input: ResetPasswordInput
): Promise<{ reset: boolean }> {
  const tokenHash = sha256Hex(input.token);
  const userId = await redis.get(`${PASSWORD_RESET_PREFIX}${tokenHash}`);
  if (!userId) {
    throw new HttpError(
      400,
      "This reset link is invalid, expired, or already used",
      "RESET_TOKEN_INVALID"
    );
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }

  await assertPasswordNotBreached(input.password);
  const passwordHash = await hashPassword(input.password);

  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
    // A password change invalidates every active session everywhere.
    prisma.refreshSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: "password-reset" },
    }),
  ]);

  await redis.del(`${PASSWORD_RESET_PREFIX}${tokenHash}`);
  await redis.del(`${ACCOUNT_LOCKOUT_PREFIX}${sha256Hex(user.email)}`);

  await recordAuditEvent({
    organizationId: null,
    actor: user.email,
    action: "PASSWORD_RESET",
    targetId: user.id,
    metadata: { email: user.email, sessionsRevoked: "all" },
  });

  return { reset: true };
}

// ── Two-factor authentication (RFC 6238 TOTP, zero dependencies) ────────────

async function decryptUserTwoFactorSecret(user: {
  twoFactorSecret: string | null;
}): Promise<string> {
  if (!user.twoFactorSecret) {
    throw new HttpError(401, "Two-factor authentication is not configured", "TWO_FACTOR_REQUIRED");
  }
  const envelope = JSON.parse(user.twoFactorSecret) as SecretEnvelope;
  const kekHex = keyring.getKekForVersion(envelope.kekVersion);
  return decryptSecret(envelope, kekHex);
}

function normalizeRecoveryCode(raw: string): string {
  return raw.trim().toLowerCase();
}

export async function enrollTwoFactor(principal: AuthenticatedPrincipal) {
  requireJwtPrincipal(principal);

  const user = await prisma.user.findUnique({ where: { id: principal.userId } });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }
  if (user.twoFactorEnabled) {
    throw new HttpError(409, "Two-factor authentication is already enabled", "TWO_FACTOR_ALREADY_ENABLED");
  }

  const secretBase32 = generateTotpSecret();
  const activeKek = keyring.getActiveKek();
  const envelope = encryptSecret(secretBase32, activeKek.hex, activeKek.version);

  await prisma.user.update({
    where: { id: user.id },
    data: { twoFactorSecret: JSON.stringify(envelope), twoFactorEnabled: false },
  });

  return {
    secret: secretBase32,
    otpauthUrl: buildOtpauthUrl(user.email, secretBase32),
  };
}

export async function confirmTwoFactor(
  principal: AuthenticatedPrincipal,
  input: ConfirmTwoFactorInput
): Promise<{ enabled: boolean; recoveryCodes: string[] }> {
  requireJwtPrincipal(principal);

  const user = await prisma.user.findUnique({ where: { id: principal.userId } });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }
  if (user.twoFactorEnabled) {
    throw new HttpError(409, "Two-factor authentication is already enabled", "TWO_FACTOR_ALREADY_ENABLED");
  }
  if (!user.twoFactorSecret) {
    throw new HttpError(400, "Start enrollment first via POST /api/auth/2fa/enroll", "TWO_FACTOR_NOT_PENDING");
  }

  const secretBase32 = await decryptUserTwoFactorSecret(user);
  if (!verifyTotpCode(secretBase32, input.code)) {
    throw new HttpError(400, "That code did not match. Make sure your clock is accurate and try the next code.", "TWO_FACTOR_INVALID");
  }

  const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
    `aegl_rc_${crypto.randomBytes(6).toString("hex")}`
  );
  const recoveryHashes = recoveryCodes.map((code) => sha256Hex(normalizeRecoveryCode(code)));

  await prisma.user.update({
    where: { id: user.id },
    data: {
      twoFactorEnabled: true,
      twoFactorRecoveryCodes: JSON.stringify(recoveryHashes),
    },
  });

  await recordAuditEvent({
    organizationId: null,
    actor: principal.email,
    action: "TWO_FACTOR_ENABLED",
    targetId: user.id,
    metadata: { email: user.email },
  });

  return { enabled: true, recoveryCodes };
}

/** Use the same password or second factor as disabling 2FA. A recovery
 * code is consumed atomically only if the destructive operation commits. */
export async function reauthenticate(tx: Prisma.TransactionClient, principal: AuthenticatedPrincipal, input: DisableTwoFactorInput) {
  requireJwtPrincipal(principal);
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${principal.userId} FOR UPDATE`;
  const user = await tx.user.findUnique({ where: { id: principal.userId } });
  if (!user || user.deactivatedAt) throw new HttpError(403, "Account unavailable", "FORBIDDEN");
  if (input.code) {
    if (!user.twoFactorEnabled || !await matchesSecondFactor(user, input.code)) {
      throw new HttpError(403, "Enter a current authenticator code or an unused recovery code.", "TWO_FACTOR_INVALID");
    }
    if (!/^\d{6}$/.test(input.code)) {
      const used = sha256Hex(normalizeRecoveryCode(input.code));
      const hashes: string[] = JSON.parse(user.twoFactorRecoveryCodes ?? "[]");
      await tx.user.update({ where: { id: user.id }, data: { twoFactorRecoveryCodes: JSON.stringify(hashes.filter(h => h !== used)) } });
    }
  } else if (!input.password || !await verifyPassword(input.password, user.passwordHash)) {
    throw new HttpError(403, "Password confirmation failed.", "INVALID_CREDENTIALS");
  }
  return user;
}

export async function disableTwoFactor(
  principal: AuthenticatedPrincipal,
  input: DisableTwoFactorInput
): Promise<{ enabled: boolean }> {
  requireJwtPrincipal(principal);

  const user = await prisma.user.findUnique({ where: { id: principal.userId } });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }
  if (!user.twoFactorEnabled) {
    throw new HttpError(409, "Two-factor authentication is not enabled", "TWO_FACTOR_NOT_ENABLED");
  }

  if (input.code) {
    if (!(await matchesSecondFactor(user, input.code))) {
      throw new HttpError(401, "That code didn't match", "TWO_FACTOR_INVALID");
    }
  } else {
    const passwordValid = await verifyPassword(input.password!, user.passwordHash);
    if (!passwordValid) {
      throw new HttpError(401, "Password confirmation failed", "INVALID_CREDENTIALS");
    }
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { twoFactorEnabled: false, twoFactorSecret: null, twoFactorRecoveryCodes: null },
  });

  await recordAuditEvent({
    organizationId: null,
    actor: principal.email,
    action: "TWO_FACTOR_DISABLED",
    targetId: user.id,
    metadata: { email: user.email },
  });

  return { enabled: false };
}

/** A current authenticator code, or an unused recovery code (which is not used up here). */
async function matchesSecondFactor(user: Parameters<typeof decryptUserTwoFactorSecret>[0] & { twoFactorRecoveryCodes: string | null }, code: string) {
  if (/^\d{6}$/.test(code.trim())) return verifyTotpCode(await decryptUserTwoFactorSecret(user), code.trim());
  const hashes = JSON.parse(user.twoFactorRecoveryCodes ?? "[]") as string[];
  return hashes.includes(sha256Hex(normalizeRecoveryCode(code)));
}

const newRecoveryCodes = () => {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => `aegl_rc_${crypto.randomBytes(6).toString("hex")}`);
  return { codes, hashes: codes.map((c) => sha256Hex(normalizeRecoveryCode(c))) };
};

/** Replaces every recovery code. Needs a current authenticator code. */
export async function regenerateRecoveryCodes(
  principal: AuthenticatedPrincipal,
  input: ConfirmTwoFactorInput
): Promise<{ recoveryCodes: string[] }> {
  requireJwtPrincipal(principal);
  const user = await prisma.user.findUnique({ where: { id: principal.userId } });
  if (!user) {
    throw new HttpError(404, "User not found", "NOT_FOUND");
  }
  if (!user.twoFactorEnabled) {
    throw new HttpError(409, "Two-factor authentication is not enabled", "TWO_FACTOR_NOT_ENABLED");
  }
  if (!verifyTotpCode(await decryptUserTwoFactorSecret(user), input.code)) {
    throw new HttpError(400, "That code didn't match. Use the code your authenticator app shows now.", "TWO_FACTOR_INVALID");
  }
  const { codes, hashes } = newRecoveryCodes();
  await prisma.user.update({ where: { id: user.id }, data: { twoFactorRecoveryCodes: JSON.stringify(hashes) } });
  await recordAuditEvent({
    organizationId: null,
    actor: principal.email,
    action: "TWO_FACTOR_RECOVERY_CODES_RESET",
    targetId: user.id,
    metadata: { email: user.email, count: codes.length },
  });
  return { recoveryCodes: codes };
}

// ── Session management ───────────────────────────────────────────────────────

export async function listMySessions(principal: AuthenticatedPrincipal) {
  requireJwtPrincipal(principal);

  const sessions = await prisma.refreshSession.findMany({
    where: { userId: principal.userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      userAgent: true,
      ipAddress: true,
      lastUsedAt: true,
      createdAt: true,
      expiresAt: true,
    },
  });
  return { sessions: sessions.map((s) => ({ ...s, current: s.id === principal.sessionId })) };
}

export async function revokeMySession(
  principal: AuthenticatedPrincipal,
  sessionId: string
): Promise<{ revoked: boolean }> {
  requireJwtPrincipal(principal);

  const session = await prisma.refreshSession.findFirst({
    where: { id: sessionId, userId: principal.userId },
  });
  if (!session) {
    throw new HttpError(404, "Session not found", "NOT_FOUND");
  }

  await prisma.refreshSession.update({
    where: { id: session.id },
    data: { revokedAt: new Date(), revokedReason: "manual" },
  });

  await recordAuditEvent({
    organizationId: null,
    actor: principal.email,
    action: "SESSION_REVOKED",
    targetId: session.id,
    metadata: { email: principal.email, sessionId: session.id },
  });

  return { revoked: true };
}

/** Access tokens last 15 minutes, so sessions rotated within that window can still have one in use. */
const ACCESS_TOKEN_LIFETIME_MS = 15 * 60 * 1000;

export async function revokeAllMySessions(
  principal: AuthenticatedPrincipal,
  options: { exceptCurrent?: boolean } = {}
): Promise<{ revokedCount: number }> {
  requireJwtPrincipal(principal);
  const keep = options.exceptCurrent && principal.sessionId ? principal.sessionId : undefined;
  const now = new Date();

  // Active sessions, plus recently rotated ones whose last access token may
  // still be live; marking them manual makes the middleware refuse it now.
  // Only the active ones are counted: they are the sessions the person saw listed.
  const [result] = await prisma.$transaction([
    prisma.refreshSession.updateMany({
      where: { userId: principal.userId, ...(keep && { id: { not: keep } }), revokedAt: null },
      data: { revokedAt: now, revokedReason: "manual" },
    }),
    prisma.refreshSession.updateMany({
      where: {
        userId: principal.userId, ...(keep && { id: { not: keep } }),
        revokedReason: "rotation", revokedAt: { gt: new Date(now.getTime() - ACCESS_TOKEN_LIFETIME_MS) },
      },
      data: { revokedReason: "manual" },
    }),
  ]);

  await recordAuditEvent({
    organizationId: null,
    actor: principal.email,
    action: "SESSION_REVOKED",
    targetId: principal.userId,
    metadata: { email: principal.email, revokedCount: result.count, scope: keep ? "others" : "all" },
  });

  return { revokedCount: result.count };
}

// ── Organization member lifecycle ────────────────────────────────────────────

export async function listOrgMembers(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  pagination?: ListPagination
) {
  await assertOrgRole(principal, organizationId, "READER");

  const where = { organizationId };
  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [members, total] = await Promise.all([
    prisma.orgMember.findMany({
      where,
      orderBy: { createdAt: "asc" },
      skip: offset,
      take: limit,
      include: {
        user: { select: { id: true, email: true, name: true, emailVerified: true, avatarKey: true, avatarUpdatedAt: true } },
      },
    }),
    prisma.orgMember.count({ where }),
  ]);

  return {
    pagination: buildPagination(total, offset, limit),
    members: members.map((m) => ({
      id: m.id,
      userId: m.user.id,
      email: m.user.email,
      name: m.user.name,
      emailVerified: m.user.emailVerified,
      avatarVersion: avatarVersionOf(m.user),
      role: m.role,
      createdAt: m.createdAt,
    })),
  };
}

async function assertTargetWeightBelowActor(
  actorRole: OrgRole,
  targetRole: OrgRole,
  actionLabel: string
): Promise<void> {
  if (ORG_ROLE_WEIGHT[targetRole] >= ORG_ROLE_WEIGHT[actorRole]) {
    throw new HttpError(
      403,
      `You cannot ${actionLabel} a member with an equal or higher role (${targetRole})`,
      "INSUFFICIENT_ROLE"
    );
  }
}

async function assertNotLastOwner(
  tx: { orgMember: { count(args: { where: { organizationId: string; role: OrgRole } }): Promise<number> } },
  organizationId: string
): Promise<void> {
  const ownerCount = await tx.orgMember.count({
    where: { organizationId, role: "OWNER" },
  });
  if (ownerCount <= 1) {
    throw new HttpError(
      409,
      "Cannot remove or demote the last OWNER of this organization",
      "LAST_OWNER"
    );
  }
}

export async function removeOrgMember(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  targetUserId: string
): Promise<{ removed: boolean }> {
  requireJwtPrincipal(principal);
  const { membership: actorMembership } = await assertOrgRole(principal, organizationId, "ADMIN");

  const target = await prisma.orgMember.findUnique({
    where: { organizationId_userId: { organizationId, userId: targetUserId } },
    include: { user: { select: { id: true, email: true } } },
  });
  if (!target) {
    throw new HttpError(404, "Member not found in this organization", "NOT_FOUND");
  }
  if (target.userId === principal.userId) {
    throw new HttpError(400, "You cannot remove yourself from the organization", "CANNOT_REMOVE_SELF");
  }
  await assertTargetWeightBelowActor(actorMembership.role, target.role, "remove");

  const ended = await prisma.$transaction(async (tx) => {
    if (target.role === "OWNER") {
      await assertNotLastOwner(tx, organizationId);
    }
    // Everything the person could still use here ends with the membership:
    // CLI and service tokens, AI proxy tokens and database logins.
    const { counts, tokenHashes, proxyLeaseIds } = await revokeMemberCredentials(tx, target.userId, organizationId, "member_removed");
    const leaseIds = await liveDatabaseLeaseIds(tx, target.userId, organizationId);
    await tx.orgMember.delete({ where: { id: target.id } });
    await recordAuditEvent(
      {
        organizationId,
        actor: principal.email,
        action: "MEMBER_REMOVED",
        targetId: target.userId,
        metadata: {
          memberEmail: target.user.email,
          role: target.role,
          revokedApiTokens: counts.personal,
          revoked: { ...counts, databaseLeases: leaseIds.length },
        },
      },
      tx
    );
    return { leaseIds, tokenHashes, proxyLeaseIds };
  });

  await endMemberAccess(ended, principal.email, "member_removed");
  return { removed: true };
}

export async function updateOrgMemberRole(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  targetUserId: string,
  input: UpdateOrgMemberRoleInput
) {
  requireJwtPrincipal(principal);
  const { membership: actorMembership } = await assertOrgRole(principal, organizationId, "ADMIN");

  const target = await prisma.orgMember.findUnique({
    where: { organizationId_userId: { organizationId, userId: targetUserId } },
    include: { user: { select: { id: true, email: true } } },
  });
  if (!target) {
    throw new HttpError(404, "Member not found in this organization", "NOT_FOUND");
  }
  if (target.userId === principal.userId) {
    throw new HttpError(400, "You cannot change your own role", "CANNOT_CHANGE_OWN_ROLE");
  }
  await assertTargetWeightBelowActor(actorMembership.role, target.role, "change the role of");

  if (target.role === "OWNER" || input.role === "OWNER") {
    if (actorMembership.role !== "OWNER") {
      throw new HttpError(403, "Only an OWNER can grant or change OWNER roles", "INSUFFICIENT_ROLE");
    }
  }
  if (target.role === "OWNER" && input.role !== "OWNER") {
    await assertNotLastOwner(prisma, organizationId);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const member = await tx.orgMember.update({
      where: { id: target.id },
      data: { role: input.role },
      include: { user: { select: { id: true, email: true, name: true } } },
    });
    await recordAuditEvent(
      {
        organizationId,
        actor: principal.email,
        action: "MEMBER_ROLE_CHANGED",
        targetId: target.userId,
        metadata: { memberEmail: target.user.email, previousRole: target.role, newRole: input.role },
      },
      tx
    );
    return member;
  });

  return {
    id: updated.id,
    userId: updated.user.id,
    email: updated.user.email,
    name: updated.user.name,
    role: updated.role,
  };
}

// ── Email invites ────────────────────────────────────────────────────────────

function buildInviteUrl(rawToken: string): string {
  return `${env.APP_BASE_URL}/register?invite=${rawToken}`;
}

async function createOrgInviteRecord(params: {
  organizationId: string;
  email: string;
  role: OrgRole;
  invitedByUserId: string;
  inviterName: string;
  inviterEmail: string;
  orgName: string;
}) {
  const rawToken = `agl_inv_${crypto.randomBytes(24).toString("hex")}`;

  const invite = await prisma.orgInvite.create({
    data: {
      organizationId: params.organizationId,
      email: params.email,
      role: params.role,
      tokenHash: sha256Hex(rawToken),
      invitedByUserId: params.invitedByUserId,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    },
  });

  const inviteUrl = buildInviteUrl(rawToken);
  sendOrgInviteEmail(params.email, params.orgName, params.inviterName, params.role, inviteUrl);

  await recordAuditEvent({
    organizationId: params.organizationId,
    actor: params.inviterEmail,
    action: "MEMBER_INVITED",
    targetId: invite.id,
    metadata: { inviteEmail: params.email, role: params.role },
  });

  return { invite, inviteUrl };
}

export async function createOrgInvite(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  input: CreateOrgInviteInput
) {
  requireJwtPrincipal(principal);
  const { membership: actorMembership, organization } = await assertOrgRole(
    principal,
    organizationId,
    "ADMIN"
  );

  if (input.role === "OWNER" && actorMembership.role !== "OWNER") {
    throw new HttpError(403, "Only an OWNER can invite someone as OWNER", "INSUFFICIENT_ROLE");
  }

  const quota = PLAN_QUOTAS[organization.planTier];
  const [memberCount, pendingInviteCount] = await Promise.all([
    prisma.orgMember.count({ where: { organizationId } }),
    prisma.orgInvite.count({
      where: { organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    }),
  ]);
  if (memberCount + pendingInviteCount >= quota.maxSeats) {
    throw new HttpError(
      403,
      `Seat limit reached for ${organization.planTier} tier (${quota.maxSeats} seats max). Upgrade plan to invite more teammates.`,
      "PLAN_QUOTA_EXCEEDED"
    );
  }

  const existingMember = await prisma.orgMember.findFirst({
    where: { organizationId, user: { email: input.email } },
  });
  if (existingMember) {
    throw new HttpError(409, "This user is already in the organization", "MEMBER_EXISTS");
  }

  // Re-issuing for the same email replaces any stale pending invite.
  await prisma.orgInvite.updateMany({
    where: { organizationId, email: input.email, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  const { invite, inviteUrl } = await createOrgInviteRecord({
    organizationId,
    email: input.email,
    role: input.role,
    invitedByUserId: principal.userId,
    inviterName: principal.name,
    inviterEmail: principal.email,
    orgName: organization.name,
  });

  return {
    id: invite.id,
    email: invite.email,
    role: invite.role,
    expiresAt: invite.expiresAt,
    inviteUrl,
    // In dev mode (no mail provider) the raw link is returned so flows can be
    // completed locally and in CI without a real inbox.
    devInviteUrl: isEmailDeliveryConfigured() ? undefined : inviteUrl,
  };
}

export async function listOrgInvites(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  pagination?: ListPagination
) {
  await assertOrgRole(principal, organizationId, "ADMIN");

  const where = {
    organizationId,
    acceptedAt: null,
    revokedAt: null,
    expiresAt: { gt: new Date() },
  };
  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [invites, total] = await Promise.all([
    prisma.orgInvite.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
      select: {
        id: true,
        email: true,
        role: true,
        invitedByUserId: true,
        expiresAt: true,
        createdAt: true,
      },
    }),
    prisma.orgInvite.count({ where }),
  ]);
  return { invites, pagination: buildPagination(total, offset, limit) };
}

export async function resendOrgInvite(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  inviteId: string
) {
  const { organization } = await assertOrgRole(principal, organizationId, "ADMIN");

  const invite = await prisma.orgInvite.findFirst({
    where: { id: inviteId, organizationId, acceptedAt: null, revokedAt: null },
  });
  if (!invite) {
    throw new HttpError(404, "Pending invite not found", "NOT_FOUND");
  }
  if (invite.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(410, "This invite has expired — create a new one", "INVITE_EXPIRED");
  }

  const rawToken = `agl_inv_${crypto.randomBytes(24).toString("hex")}`;
  const updated = await prisma.orgInvite.update({
    where: { id: invite.id },
    data: {
      tokenHash: sha256Hex(rawToken),
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    },
  });

  const inviteUrl = buildInviteUrl(rawToken);
  sendOrgInviteEmail(invite.email, organization.name, principal.name, invite.role, inviteUrl);

  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "MEMBER_INVITED",
    targetId: invite.id,
    metadata: { inviteEmail: invite.email, role: invite.role, resent: true },
  });

  return {
    id: updated.id,
    email: updated.email,
    role: updated.role,
    expiresAt: updated.expiresAt,
    devInviteUrl: isEmailDeliveryConfigured() ? undefined : inviteUrl,
  };
}

export async function revokeOrgInvite(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  inviteId: string
): Promise<{ revoked: boolean }> {
  await assertOrgRole(principal, organizationId, "ADMIN");

  const invite = await prisma.orgInvite.findFirst({
    where: { id: inviteId, organizationId, acceptedAt: null, revokedAt: null },
  });
  if (!invite) {
    throw new HttpError(404, "Pending invite not found", "NOT_FOUND");
  }

  await prisma.orgInvite.update({
    where: { id: invite.id },
    data: { revokedAt: new Date() },
  });

  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "MEMBER_INVITE_REVOKED",
    targetId: invite.id,
    metadata: { inviteEmail: invite.email, role: invite.role },
  });

  return { revoked: true };
}

export async function acceptOrgInvite(
  principal: AuthenticatedPrincipal,
  input: AcceptOrgInviteInput
) {
  requireJwtPrincipal(principal);

  const invite = await prisma.orgInvite.findUnique({
    where: { tokenHash: sha256Hex(input.token) },
    include: { organization: { select: { id: true, name: true, slug: true } } },
  });
  if (!invite || invite.acceptedAt || invite.revokedAt || invite.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(400, "This invite is invalid, expired, or already used", "INVALID_INVITE");
  }
  if (invite.email !== principal.email) {
    throw new HttpError(400, "This invite was issued for a different email address", "INVITE_EMAIL_MISMATCH");
  }

  const existingMember = await prisma.orgMember.findUnique({
    where: { organizationId_userId: { organizationId: invite.organizationId, userId: principal.userId } },
  });
  if (existingMember) {
    throw new HttpError(409, "You are already in this organization", "MEMBER_EXISTS");
  }

  const member = await prisma.$transaction(async (tx) => {
    await assertSeatAvailable(tx, invite.organizationId);
    const now = new Date();
    const claimed = await tx.orgInvite.updateMany({
      where: { id: invite.id, tokenHash: sha256Hex(input.token), acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
      data: { acceptedAt: now },
    });
    if (claimed.count !== 1) {
      throw new HttpError(400, "This invite is invalid, expired, or already used", "INVALID_INVITE");
    }
    const created = await tx.orgMember.create({
      data: {
        organizationId: invite.organizationId,
        userId: principal.userId,
        role: invite.role,
      },
    });
    await recordAuditEvent(
      {
        organizationId: invite.organizationId,
        actor: principal.email,
        action: "MEMBER_ADDED",
        targetId: principal.userId,
        metadata: { memberEmail: principal.email, role: invite.role, viaInvite: true },
      },
      tx
    );
    return created;
  });

  return {
    organization: invite.organization,
    role: member.role,
  };
}

