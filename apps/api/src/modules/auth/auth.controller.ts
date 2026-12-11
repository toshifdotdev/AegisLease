import type { Request, Response } from "express";
import {
  AcceptOrgInviteSchema,
  AddOrgMemberSchema,
  ConfirmTwoFactorSchema,
  CreateApiTokenSchema,
  CreateOrgInviteSchema,
  CreateOrganizationSchema,
  CreateServiceTokenSchema,
  DisableTwoFactorSchema,
  ForgotPasswordSchema,
  LoginUserSchema,
  RegisterUserSchema,
  ResetPasswordSchema,
  UpdateOrgMemberRoleSchema,
} from "@aegislease/shared";
import { z } from "zod";
import { parseListPagination, buildPagination } from "../../utils/pagination";
import { getRequiredPrincipal } from "./auth.middleware";
import { env } from "../../config/env";
import * as authService from "./auth.service";
import * as oidcService from "./oidc.service";
import * as oauthService from "./oauth.service";
import type { SessionDeviceMeta } from "./auth.service";

function sessionDeviceMeta(req: Request): SessionDeviceMeta {
  return {
    userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
    ipAddress: req.ip ?? null,
  };
}

export async function handleRegisterUser(req: Request, res: Response) {
  const input = RegisterUserSchema.parse(req.body);
  const result = await authService.registerUser(input, sessionDeviceMeta(req));
  res.status(201).json(result);
}

export async function handleLoginUser(req: Request, res: Response) {
  const input = LoginUserSchema.parse(req.body);
  const result = await authService.loginUser(input, sessionDeviceMeta(req));
  res.json(result);
}

export async function handleRefreshToken(req: Request, res: Response) {
  const { refreshToken } = z
    .object({ refreshToken: z.string().min(10) })
    .parse(req.body);
  const tokens = await authService.rotateRefreshToken(
    refreshToken,
    sessionDeviceMeta(req)
  );
  res.json(tokens);
}

export async function handleVerifyEmail(req: Request, res: Response) {
  const { token } = z
    .object({ token: z.string().trim().min(10).max(200) })
    .parse(req.query);
  const result = await authService.verifyEmailToken(token);
  res.json(result);
}

export async function handleForgotPassword(req: Request, res: Response) {
  const input = ForgotPasswordSchema.parse(req.body);
  const result = await authService.requestPasswordReset(input.email);
  res.json(result);
}

export async function handleResetPassword(req: Request, res: Response) {
  const input = ResetPasswordSchema.parse(req.body);
  const result = await authService.resetPassword(input);
  res.json(result);
}

export async function handleResendVerification(req: Request, res: Response) {
  const result = await authService.resendVerificationEmail(getRequiredPrincipal(req));
  res.json(result);
}

export async function handleListSessions(req: Request, res: Response) {
  const result = await authService.listMySessions(getRequiredPrincipal(req));
  res.json(result);
}

export async function handleRevokeSession(req: Request, res: Response) {
  const sessionId = z.string().uuid().parse(req.params.sessionId);
  const result = await authService.revokeMySession(getRequiredPrincipal(req), sessionId);
  res.json(result);
}

export async function handleRevokeAllSessions(req: Request, res: Response) {
  const { exceptCurrent } = z.object({ exceptCurrent: z.boolean().optional() }).parse(req.body ?? {});
  const result = await authService.revokeAllMySessions(getRequiredPrincipal(req), { exceptCurrent });
  res.json(result);
}

export async function handleRegenerateRecoveryCodes(req: Request, res: Response) {
  const input = ConfirmTwoFactorSchema.parse(req.body);
  res.json(await authService.regenerateRecoveryCodes(getRequiredPrincipal(req), input));
}

export async function handleEnrollTwoFactor(req: Request, res: Response) {
  const result = await authService.enrollTwoFactor(getRequiredPrincipal(req));
  res.status(201).json(result);
}

export async function handleConfirmTwoFactor(req: Request, res: Response) {
  const input = ConfirmTwoFactorSchema.parse(req.body);
  const result = await authService.confirmTwoFactor(getRequiredPrincipal(req), input);
  res.json(result);
}

export async function handleDisableTwoFactor(req: Request, res: Response) {
  const input = DisableTwoFactorSchema.parse(req.body);
  const result = await authService.disableTwoFactor(getRequiredPrincipal(req), input);
  res.json(result);
}

export async function handleListOrgMembers(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const result = await authService.listOrgMembers(
    getRequiredPrincipal(req),
    orgId,
    parseListPagination(req.query)
  );
  res.json(result);
}

export async function handleRemoveOrgMember(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const userId = z.string().uuid().parse(req.params.userId);
  const result = await authService.removeOrgMember(getRequiredPrincipal(req), orgId, userId);
  res.json(result);
}

export async function handleUpdateOrgMemberRole(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const userId = z.string().uuid().parse(req.params.userId);
  const input = UpdateOrgMemberRoleSchema.parse(req.body);
  const result = await authService.updateOrgMemberRole(
    getRequiredPrincipal(req),
    orgId,
    userId,
    input
  );
  res.json(result);
}

export async function handleCreateOrgInvite(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const input = CreateOrgInviteSchema.parse(req.body);
  const result = await authService.createOrgInvite(getRequiredPrincipal(req), orgId, input);
  res.status(201).json(result);
}

export async function handleListOrgInvites(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const result = await authService.listOrgInvites(
    getRequiredPrincipal(req),
    orgId,
    parseListPagination(req.query)
  );
  res.json(result);
}

export async function handleResendOrgInvite(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const inviteId = z.string().uuid().parse(req.params.inviteId);
  const result = await authService.resendOrgInvite(getRequiredPrincipal(req), orgId, inviteId);
  res.json(result);
}

export async function handleRevokeOrgInvite(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const inviteId = z.string().uuid().parse(req.params.inviteId);
  const result = await authService.revokeOrgInvite(getRequiredPrincipal(req), orgId, inviteId);
  res.json(result);
}

export async function handleAcceptOrgInvite(req: Request, res: Response) {
  const input = AcceptOrgInviteSchema.parse(req.body);
  const result = await authService.acceptOrgInvite(getRequiredPrincipal(req), input);
  res.json(result);
}

export async function handleGetCurrentUser(req: Request, res: Response) {
  const profile = await authService.getCurrentUserProfile(
    getRequiredPrincipal(req)
  );
  res.json(profile);
}

export async function handleCreateOrganization(req: Request, res: Response) {
  const input = CreateOrganizationSchema.parse(req.body);
  const org = await authService.createOrganization(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(org);
}

export async function handleAddOrganizationMember(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const input = AddOrgMemberSchema.parse(req.body);
  const member = await authService.addOrganizationMember(
    getRequiredPrincipal(req),
    orgId,
    input
  );
  res.status(201).json(member);
}

export async function handleCreateCliApiToken(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const input = CreateApiTokenSchema.parse(req.body);
  const token = await authService.createCliApiToken(
    getRequiredPrincipal(req),
    orgId,
    input
  );
  res.status(201).json(token);
}

export async function handleListCliApiTokens(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const result = await authService.listCliApiTokens(
    getRequiredPrincipal(req),
    orgId
  );
  res.json(result);
}

export async function handleRevokeCliApiToken(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const tokenId = z.string().uuid().parse(req.params.tokenId);
  const result = await authService.revokeCliApiToken(
    getRequiredPrincipal(req),
    orgId,
    tokenId
  );
  res.json(result);
}

export async function handleCreateServiceToken(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const input = CreateServiceTokenSchema.parse({
    ...req.body,
    projectId,
  });
  const created = await authService.createEnvironmentServiceToken(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(created);
}

export async function handleListServiceTokens(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const result = await authService.listProjectServiceTokens(
    getRequiredPrincipal(req),
    projectId,
    parseListPagination(req.query)
  );
  res.json(result);
}

export async function handleRevokeServiceToken(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const tokenId = z.string().uuid().parse(req.params.tokenId);
  const resData = await authService.revokeProjectServiceToken(
    getRequiredPrincipal(req),
    projectId,
    tokenId
  );
  res.json(resData);
}

export async function handleOidcAuthorize(req: Request, res: Response) {
  const format = z
    .object({ format: z.enum(["redirect", "json"]).default("redirect") })
    .parse(req.query);
  const result = await oidcService.startOidcAuthorization();
  if (format.format === "json") {
    res.json(result);
    return;
  }
  res.redirect(result.authorizeUrl);
}

export async function handleOidcCallbackGet(req: Request, res: Response) {
  const query = z
    .object({
      code: z.string().min(1).optional(),
      state: z.string().min(1).optional(),
      error: z.string().optional(),
    })
    .parse(req.query);

  if (query.error || !query.code || !query.state) {
    const reason = query.error ?? "missing code/state";
    res.redirect(
      `${env.APP_BASE_URL}/oidc-complete#error=${encodeURIComponent(reason)}`
    );
    return;
  }

  const result = await oidcService.handleOidcCallback(query.code, query.state);
  // Tokens travel in the URL fragment — fragments are never sent to servers.
  res.redirect(
    `${env.APP_BASE_URL}/oidc-complete#access_token=${encodeURIComponent(
      result.accessToken
    )}&refresh_token=${encodeURIComponent(result.refreshToken)}`
  );
}

export async function handleOidcCallbackPost(req: Request, res: Response) {
  const body = z
    .object({ code: z.string().min(1), state: z.string().min(1) })
    .parse(req.body);
  const result = await oidcService.handleOidcCallback(body.code, body.state);
  res.json(result);
}

export async function handleSocialOAuthAuthorize(req: Request, res: Response) {
  const provider = z
    .enum(["google", "github", "microsoft"])
    .parse(req.params.provider);
  const { format } = z
    .object({ format: z.enum(["redirect", "json"]).default("redirect") })
    .parse(req.query);
  const result = await oauthService.startSocialOAuth(provider);
  if (format === "json") {
    res.json(result);
    return;
  }
  res.redirect(302, result.authorizeUrl);
}

export async function handleSocialOAuthCallback(req: Request, res: Response) {
  const provider = z
    .enum(["google", "github", "microsoft"])
    .parse(req.params.provider);
  const query = z
    .object({
      code: z.string().min(1).optional(),
      state: z.string().min(1).optional(),
      error: z.string().optional(),
    })
    .parse(req.query);

  if (query.error || !query.code || !query.state) {
    const reason = query.error ?? "oauth_cancelled";
    res.redirect(
      `${env.APP_BASE_URL}/oidc-complete#error=${encodeURIComponent(reason)}`
    );
    return;
  }

  try {
    const result = await oauthService.completeSocialOAuthCallback(
      provider,
      query.code,
      query.state
    );
    res.redirect(
      `${env.APP_BASE_URL}/oidc-complete#access_token=${encodeURIComponent(
        result.accessToken
      )}&refresh_token=${encodeURIComponent(result.refreshToken)}`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "OAuth sign-in failed";
    res.redirect(
      `${env.APP_BASE_URL}/oidc-complete#error=${encodeURIComponent(msg)}`
    );
  }
}
