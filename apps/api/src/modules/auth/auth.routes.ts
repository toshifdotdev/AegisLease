import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import * as authController from "./auth.controller";
import { requireAuth } from "./auth.middleware";

export const authRouter = Router();

authRouter.post("/auth/register", asyncHandler(authController.handleRegisterUser));
authRouter.post("/auth/login", asyncHandler(authController.handleLoginUser));
authRouter.post("/auth/refresh", asyncHandler(authController.handleRefreshToken));
authRouter.get(
  "/auth/me",
  requireAuth,
  asyncHandler(authController.handleGetCurrentUser)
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
