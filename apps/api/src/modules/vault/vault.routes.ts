import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth, requireAuthOrServiceToken } from "../auth/auth.middleware";
import * as vaultController from "./vault.controller";

export const vaultRouter = Router();

vaultRouter.get(
  "/orgs/:orgId/projects",
  requireAuthOrServiceToken,
  asyncHandler(vaultController.handleListOrgProjects)
);
vaultRouter.patch(
  "/projects/:projectId/environments/:envName",
  requireAuth,
  asyncHandler(vaultController.handleUpdateEnvironmentPolicy)
);

vaultRouter.post("/secrets", requireAuth, asyncHandler(vaultController.handleUpsertSecret));
vaultRouter.post(
  "/secrets/bulk-import",
  requireAuth,
  asyncHandler(vaultController.handleBulkImportSecrets)
);
vaultRouter.delete(
  "/secrets/:secretId",
  requireAuth,
  asyncHandler(vaultController.handleDeleteSecret)
);
vaultRouter.get(
  "/projects/:projectId/environments/:envName/secrets",
  requireAuthOrServiceToken,
  asyncHandler(vaultController.handleListEnvironmentSecrets)
);
vaultRouter.get(
  "/projects/:projectId/environments/:envName/export",
  requireAuthOrServiceToken,
  asyncHandler(vaultController.handleExportEnvironmentSecrets)
);
vaultRouter.get(
  "/projects/:projectId/secrets/compare",
  requireAuth,
  asyncHandler(vaultController.handleCompareEnvironments)
);

vaultRouter.post(
  "/secrets/personal-overrides",
  requireAuth,
  asyncHandler(vaultController.handleUpsertPersonalOverride)
);
vaultRouter.get(
  "/projects/:projectId/environments/:envName/personal-overrides",
  requireAuth,
  asyncHandler(vaultController.handleListPersonalOverrides)
);
vaultRouter.delete(
  "/secrets/personal-overrides/:overrideId",
  requireAuth,
  asyncHandler(vaultController.handleDeletePersonalOverride)
);

vaultRouter.get(
  "/secrets/:secretId/reveal",
  requireAuthOrServiceToken,
  asyncHandler(vaultController.handleRevealSecret)
);
vaultRouter.post(
  "/secrets/:secretId/rollback",
  requireAuth,
  asyncHandler(vaultController.handleRollbackSecret)
);
vaultRouter.post(
  "/leases/env-bundle",
  requireAuthOrServiceToken,
  asyncHandler(vaultController.handleIssueEnvBundleLease)
);
vaultRouter.post(
  "/orgs/:orgId/rotate-kek",
  requireAuth,
  asyncHandler(vaultController.handleRotateMasterKek)
);
