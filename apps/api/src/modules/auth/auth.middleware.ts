import type { NextFunction, Request, Response } from "express";
import { hasMinimumOrgRole, type OrgRole } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { isApiTokenRevokedInRedis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { sha256Hex, verifyAccessToken } from "./crypto-auth";

export interface AuthenticatedPrincipal {
  userId: string;
  email: string;
  name: string;
  authType: "JWT" | "API_TOKEN";
  scopedOrgId?: string;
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

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawToken = extractRawToken(req);
    if (!rawToken) {
      throw new HttpError(401, "Missing authentication credentials", "UNAUTHORIZED");
    }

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
      next();
      return;
    }

    const payload = verifyAccessToken(rawToken);
    req.principal = {
      userId: payload.sub,
      email: payload.email,
      name: payload.name,
      authType: "JWT",
    };
    next();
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

export async function assertOrgRole(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  minimumRole: OrgRole
) {
  if (principal.scopedOrgId && principal.scopedOrgId !== organizationId) {
    throw new HttpError(
      403,
      "API token is scoped to a different organization",
      "FORBIDDEN_ORG_SCOPE"
    );
  }

  const membership = await prisma.orgMember.findUnique({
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
