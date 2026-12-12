import type { NextFunction, Request, Response } from "express";
import type { Prisma } from "@prisma/client";
import { consumePrincipalRateLimit } from "../../middlewares/rate-limiter";
import {
  hasMinimumOrgRole,
  type EnvironmentName,
  type OrgRole,
} from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { isApiTokenRevokedInRedis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { sha256Hex, verifyAccessToken } from "./crypto-auth";

export interface AuthenticatedPrincipal {
  userId: string;
  email: string;
  name: string;
  authType: "JWT" | "API_TOKEN" | "SERVICE_TOKEN";
  scopedOrgId?: string;
  scopedProjectId?: string;
  scopedEnvironment?: EnvironmentName;
  allowDynamicDb?: boolean;
  serviceTokenId?: string;
  /** For browser sessions: the refresh session the access token belongs to. */
  sessionId?: string;
}

declare global {
  namespace Express {
    interface Request {
      principal?: AuthenticatedPrincipal;
    }
  }
}

function extractRawToken(req: Request): string | null {
  const apiKeyHeader = req.headers["x-api-key"];
  if (typeof apiKeyHeader === "string" && apiKeyHeader.trim().length > 0) {
    return apiKeyHeader.trim();
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return authHeader.slice("Bearer ".length).trim();
  }

  return null;
}

/**
 * Per-principal (per token) sliding-window quota — the leaked-credential
 * defense. A stolen machine token is throttled regardless of source IP.
 */
async function enforcePrincipalQuota(
  req: Request,
  res: Response,
  principalKey: string,
  next: NextFunction
): Promise<void> {
  const verdict = await consumePrincipalRateLimit(principalKey);
  if (!verdict.allowed) {
    res.setHeader("Retry-After", String(verdict.retryAfterSeconds));
    res.status(429).json({
      error: "RATE_LIMITED",
      message: `Authenticated request quota exhausted for this token. Retry after ${verdict.retryAfterSeconds}s.`,
    });
    return;
  }
  next();
}

// Router declarations opt in only after checking project and environment scope.
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  return authenticate(req, res, next, false);
}

export function requireAuthOrServiceToken(req: Request, res: Response, next: NextFunction) {
  return authenticate(req, res, next, true);
}

async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
  allowServiceToken: boolean
): Promise<void> {
  try {
    const rawToken = extractRawToken(req);
    if (!rawToken) {
      throw new HttpError(401, "Missing authentication credentials", "UNAUTHORIZED");
    }

    // 1. Environment-Scoped Machine Service Token (agl_st_...)
    if (rawToken.startsWith("agl_st_")) {
      if (!allowServiceToken) {
        throw new HttpError(403, "This operation is outside CI token scope", "FORBIDDEN_SERVICE_TOKEN_SCOPE");
      }
      const tokenHash = sha256Hex(rawToken);
      if (await isApiTokenRevokedInRedis(tokenHash)) {
        throw new HttpError(401, "Service token has been revoked", "TOKEN_REVOKED");
      }

      const st = await prisma.serviceToken.findUnique({
        where: { tokenHash },
        include: { createdBy: { select: { deactivatedAt: true, memberships: { select: { organizationId: true, role: true } } } } },
      });
      // A token works only while its creator could still create it: a demoted
      // admin's production token stops, rather than outliving their role.
      const creatorRole = st?.createdBy.memberships.find((member) => member.organizationId === st.organizationId)?.role;

      if (!st || st.revokedAt !== null || st.expiresAt.getTime() <= Date.now() ||
          st.createdBy.deactivatedAt !== null || !creatorRole ||
          !hasMinimumOrgRole(creatorRole, st.environmentName === "prod" ? "ADMIN" : "DEVELOPER")) {
        throw new HttpError(
          401,
          "Invalid or expired CI/CD service token",
          "UNAUTHORIZED"
        );
      }

      prisma.serviceToken
        .update({
          where: { id: st.id },
          data: { lastUsedAt: new Date() },
        })
        .catch(() => undefined);

      req.principal = {
        userId: st.createdByUserId,
        email: `service:${st.name}`,
        name: st.name,
        authType: "SERVICE_TOKEN",
        scopedOrgId: st.organizationId,
        scopedProjectId: st.projectId,
        scopedEnvironment: st.environmentName,
        allowDynamicDb: st.allowDynamicDb,
        serviceTokenId: st.id,
      };
      await enforcePrincipalQuota(req, res, `st:${tokenHash}`, next);
      return;
    }

    // 2. Organization CLI Personal Access Token (agl_pat_...)
    if (rawToken.startsWith("agl_pat_")) {
      const tokenHash = sha256Hex(rawToken);
      if (await isApiTokenRevokedInRedis(tokenHash)) {
        throw new HttpError(401, "API token has been revoked", "TOKEN_REVOKED");
      }

      const apiToken = await prisma.apiToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });

      if (
        !apiToken ||
        apiToken.revokedAt !== null ||
        apiToken.expiresAt.getTime() <= Date.now()
      ) {
        throw new HttpError(
          401,
          "Invalid or expired CLI API token",
          "UNAUTHORIZED"
        );
      }

      if (apiToken.user.deactivatedAt !== null) {
        throw new HttpError(
          401,
          "This account has been deactivated by your organization",
          "ACCOUNT_DEACTIVATED"
        );
      }

      prisma.apiToken
        .update({
          where: { id: apiToken.id },
          data: { lastUsedAt: new Date() },
        })
        .catch(() => undefined);

      req.principal = {
        userId: apiToken.user.id,
        email: apiToken.user.email,
        name: apiToken.user.name,
        authType: "API_TOKEN",
        scopedOrgId: apiToken.organizationId,
      };
      await enforcePrincipalQuota(req, res, `pat:${tokenHash}`, next);
      return;
    }

    // 3. Standard User JWT
    const payload = verifyAccessToken(rawToken);
    const [jwtUser, session] = await Promise.all([
      prisma.user.findUnique({
        where: { id: payload.sub },
        select: { deactivatedAt: true },
      }),
      payload.sid
        ? prisma.refreshSession.findUnique({ where: { id: payload.sid }, select: { userId: true, revokedAt: true, revokedReason: true } })
        : Promise.resolve(null),
    ]);
    if (!jwtUser || jwtUser.deactivatedAt !== null) {
      throw new HttpError(
        401,
        "This account has been deactivated by your organization",
        "ACCOUNT_DEACTIVATED"
      );
    }
    // A signed-out session stops working now, not when its access token expires.
    // Rotation also marks the old session revoked, and its token stays valid until expiry.
    // Every issuer binds the token to a session, so a token without one can't be signed out.
    if (!payload.sid || !session || session.userId !== payload.sub || (session.revokedAt && session.revokedReason !== "rotation")) {
      throw new HttpError(401, "This session has been signed out", "SESSION_REVOKED");
    }
    req.principal = {
      userId: payload.sub,
      email: payload.email,
      name: payload.name,
      authType: "JWT",
      ...(payload.sid && { sessionId: payload.sid }),
    };
    await enforcePrincipalQuota(req, res, `jwt:${payload.sub}`, next);
  } catch (err) {
    next(err);
  }
}

export function getRequiredPrincipal(req: Request): AuthenticatedPrincipal {
  if (!req.principal) {
    throw new HttpError(401, "Authentication required", "UNAUTHORIZED");
  }
  return req.principal;
}

/**
 * Enforces strict project + environment + read-only boundaries when a request
 * is authenticated via a CI/CD Machine Service Token (`agl_st_...`).
 */
export function assertServiceTokenScope(
  principal: AuthenticatedPrincipal,
  targetProjectId: string,
  targetEnvironment?: EnvironmentName,
  options?: { isMutation?: boolean; requiresDynamicDb?: boolean }
): void {
  if (principal.authType !== "SERVICE_TOKEN") return;

  if (options?.isMutation) {
    throw new HttpError(
      403,
      "Read-only CI/CD service tokens cannot mutate vault resources",
      "FORBIDDEN_SERVICE_TOKEN_SCOPE"
    );
  }

  if (principal.scopedProjectId !== targetProjectId) {
    throw new HttpError(
      403,
      "Service token is locked to a different project",
      "FORBIDDEN_SERVICE_TOKEN_SCOPE"
    );
  }

  if (targetEnvironment && principal.scopedEnvironment !== targetEnvironment) {
    throw new HttpError(
      403,
      "Service token does not grant access to this environment",
      "FORBIDDEN_SERVICE_TOKEN_SCOPE"
    );
  }

  if (options?.requiresDynamicDb && !principal.allowDynamicDb) {
    throw new HttpError(
      403,
      "This service token is not authorized to provision dynamic database roles",
      "FORBIDDEN_SERVICE_TOKEN_SCOPE"
    );
  }
}

export async function assertOrgRole(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  minimumRole: OrgRole,
  db: Pick<Prisma.TransactionClient, "orgMember" | "organization"> = prisma
) {
  if ((principal.authType !== "JWT" || principal.scopedOrgId) && principal.scopedOrgId !== organizationId) {
    throw new HttpError(
      403,
      "Token is scoped to a different organization",
      "FORBIDDEN_ORG_SCOPE"
    );
  }

  // Machine Service Tokens operate with read-only machine privileges on their locked env
  if (principal.authType === "SERVICE_TOKEN") {
    if (principal.scopedOrgId !== organizationId || !hasMinimumOrgRole("READER", minimumRole)) {
      throw new HttpError(403, "This operation exceeds the service token's authority", "FORBIDDEN_SERVICE_TOKEN_SCOPE");
    }
    const organization = await db.organization.findUnique({
      where: { id: organizationId },
    });
    if (!organization) {
      throw new HttpError(404, "Organization not found", "NOT_FOUND");
    }
    return {
      membership: {
        id: "service-token",
        organizationId,
        userId: principal.userId,
        role: "READER" as OrgRole,
        createdAt: new Date(),
      },
      organization,
    };
  }

  const membership = await db.orgMember.findUnique({
    where: {
      organizationId_userId: {
        organizationId,
        userId: principal.userId,
      },
    },
    include: {
      organization: true,
    },
  });

  if (!membership) {
    throw new HttpError(
      403,
      "You are not a member of this organization",
      "FORBIDDEN"
    );
  }

  if (!hasMinimumOrgRole(membership.role, minimumRole)) {
    throw new HttpError(
      403,
      `Insufficient permissions: requires ${minimumRole} role (current: ${membership.role})`,
      "INSUFFICIENT_ROLE"
    );
  }

  return {
    membership,
    organization: membership.organization,
  };
}
