import { DisableTwoFactorSchema } from "@aegislease/shared";
import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../utils/async-handler";
import { deleteAccount, exportAccount } from "../orgs/lifecycle";
import * as authController from "./auth.controller";
import { completeSsoTwoFactor } from "./auth.service";
import { getRequiredPrincipal, requireAuth, requireAuthOrServiceToken } from "./auth.middleware";

export const authRouter = Router();

authRouter.post("/auth/register", asyncHandler(authController.handleRegisterUser));
authRouter.post("/auth/login", asyncHandler(authController.handleLoginUser));
authRouter.post("/auth/refresh", asyncHandler(authController.handleRefreshToken));
authRouter.get("/auth/verify-email", asyncHandler(authController.handleVerifyEmail));
authRouter.post(
  "/auth/forgot-password",
  asyncHandler(authController.handleForgotPassword)
);
authRouter.post(
  "/auth/reset-password",
  asyncHandler(authController.handleResetPassword)
);
authRouter.post(
  "/auth/resend-verification",
  requireAuth,
  asyncHandler(authController.handleResendVerification)
);
authRouter.get("/auth/me/export", requireAuth, asyncHandler(async (req, res) => {
  const data = await exportAccount(getRequiredPrincipal(req));
  res.set("Cache-Control", "no-store").attachment("aegislease-account.json").json(data);
}));
authRouter.delete("/auth/me", requireAuth, asyncHandler(async (req, res) => {
  res.json(await deleteAccount(getRequiredPrincipal(req), DisableTwoFactorSchema.parse(req.body)));
}));
authRouter.get("/auth/me", requireAuthOrServiceToken, asyncHandler(authController.handleGetCurrentUser));

// ── Two-factor authentication ────────────────────────────────────────────────
// No session yet: the ticket from an identity provider sign-in stands in for it.
authRouter.post("/auth/2fa/sso", asyncHandler(async (req, res) => {
  const input = z.object({
    ticket: z.string().min(1).max(200),
    totpCode: z.string().trim().regex(/^\d{6}$/).optional(),
    recoveryCode: z.string().trim().min(1).max(64).optional(),
  }).refine((v) => Boolean(v.totpCode) !== Boolean(v.recoveryCode), "Give an authenticator code or a recovery code").parse(req.body);
  res.json(await completeSsoTwoFactor(input));
}));
authRouter.post(
  "/auth/2fa/enroll",
  requireAuth,
  asyncHandler(authController.handleEnrollTwoFactor)
);
authRouter.post(
  "/auth/2fa/confirm",
  requireAuth,
  asyncHandler(authController.handleConfirmTwoFactor)
);
authRouter.post(
  "/auth/2fa/disable",
  requireAuth,
  asyncHandler(authController.handleDisableTwoFactor)
);
authRouter.post(
  "/auth/2fa/recovery-codes",
  requireAuth,
  asyncHandler(authController.handleRegenerateRecoveryCodes)
);

// ── Session management ───────────────────────────────────────────────────────
authRouter.get("/auth/sessions", requireAuth, asyncHandler(authController.handleListSessions));
authRouter.post(
  "/auth/sessions/revoke-all",
  requireAuth,
  asyncHandler(authController.handleRevokeAllSessions)
);

// ── Social OAuth 2.0 (Google & GitHub, all tiers) & Enterprise OIDC SSO ──────
authRouter.get(
  "/auth/oauth/:provider",
  asyncHandler(authController.handleSocialOAuthAuthorize)
);
authRouter.get(
  "/auth/oauth/:provider/callback",
  asyncHandler(authController.handleSocialOAuthCallback)
);
authRouter.get("/auth/oidc/authorize", asyncHandler(authController.handleOidcAuthorize));
authRouter.get("/auth/oidc/callback", asyncHandler(authController.handleOidcCallbackGet));
authRouter.post("/auth/oidc/callback", asyncHandler(authController.handleOidcCallbackPost));
authRouter.delete(
  "/auth/sessions/:sessionId",
  requireAuth,
  asyncHandler(authController.handleRevokeSession)
);

// ── Organization member lifecycle ────────────────────────────────────────────
authRouter.get("/orgs/:orgId/members", requireAuth, asyncHandler(authController.handleListOrgMembers));
authRouter.patch(
  "/orgs/:orgId/members/:userId",
  requireAuth,
  asyncHandler(authController.handleUpdateOrgMemberRole)
);
authRouter.delete(
  "/orgs/:orgId/members/:userId",
  requireAuth,
  asyncHandler(authController.handleRemoveOrgMember)
);
authRouter.post(
  "/orgs/:orgId/invites",
  requireAuth,
  asyncHandler(authController.handleCreateOrgInvite)
);
authRouter.get("/orgs/:orgId/invites", requireAuth, asyncHandler(authController.handleListOrgInvites));
authRouter.post(
  "/orgs/:orgId/invites/:inviteId/resend",
  requireAuth,
  asyncHandler(authController.handleResendOrgInvite)
);
authRouter.delete(
  "/orgs/:orgId/invites/:inviteId",
  requireAuth,
  asyncHandler(authController.handleRevokeOrgInvite)
);
authRouter.post(
  "/orgs/invites/accept",
  requireAuth,
  asyncHandler(authController.handleAcceptOrgInvite)
);

authRouter.post(
  "/orgs",
  requireAuth,
  asyncHandler(authController.handleCreateOrganization)
);
authRouter.post(
  "/orgs/:orgId/members",
  requireAuth,
  asyncHandler(authController.handleAddOrganizationMember)
);
authRouter.post(
  "/orgs/:orgId/tokens",
  requireAuth,
  asyncHandler(authController.handleCreateCliApiToken)
);
authRouter.get(
  "/orgs/:orgId/tokens",
  requireAuth,
  asyncHandler(authController.handleListCliApiTokens)
);
authRouter.delete(
  "/orgs/:orgId/tokens/:tokenId",
  requireAuth,
  asyncHandler(authController.handleRevokeCliApiToken)
);

authRouter.post(
  "/projects/:projectId/service-tokens",
  requireAuth,
  asyncHandler(authController.handleCreateServiceToken)
);
authRouter.get(
  "/projects/:projectId/service-tokens",
  requireAuth,
  asyncHandler(authController.handleListServiceTokens)
);
authRouter.delete(
  "/projects/:projectId/service-tokens/:tokenId",
  requireAuth,
  asyncHandler(authController.handleRevokeServiceToken)
);
