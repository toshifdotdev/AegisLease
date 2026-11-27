import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as vaultController from "./vault.controller";

export const vaultRouter = Router();

vaultRouter.use(requireAuth);

vaultRouter.get(
  "/orgs/:orgId/projects",
  asyncHandler(vaultController.handleListOrgProjects)
);
vaultRouter.patch(
  "/projects/:projectId/environments/:envName",
  asyncHandler(vaultController.handleUpdateEnvironmentPolicy)
);

vaultRouter.post("/secrets", asyncHandler(vaultController.handleUpsertSecret));
vaultRouter.post(
  "/secrets/bulk-import",
  asyncHandler(vaultController.handleBulkImportSecrets)
);
vaultRouter.delete(
  "/secrets/:secretId",
  asyncHandler(vaultController.handleDeleteSecret)
);
vaultRouter.get(
  "/projects/:projectId/environments/:envName/secrets",
  asyncHandler(vaultController.handleListEnvironmentSecrets)
);
vaultRouter.get(
  "/projects/:projectId/environments/:envName/export",
  asyncHandler(vaultController.handleExportEnvironmentSecrets)
);
vaultRouter.get(
  "/projects/:projectId/secrets/compare",
  asyncHandler(vaultController.handleCompareEnvironments)
);

vaultRouter.post(
  "/secrets/personal-overrides",
  asyncHandler(vaultController.handleUpsertPersonalOverride)
);
vaultRouter.get(
  "/projects/:projectId/environments/:envName/personal-overrides",
  asyncHandler(vaultController.handleListPersonalOverrides)
);
vaultRouter.delete(
  "/secrets/personal-overrides/:overrideId",
  asyncHandler(vaultController.handleDeletePersonalOverride)
);

vaultRouter.get(
  "/secrets/:secretId/reveal",
  asyncHandler(vaultController.handleRevealSecret)
);
vaultRouter.post(
  "/secrets/:secretId/rollback",
  asyncHandler(vaultController.handleRollbackSecret)
);
vaultRouter.post(
  "/leases/env-bundle",
  asyncHandler(vaultController.handleIssueEnvBundleLease)
);
vaultRouter.post(
  "/orgs/:orgId/rotate-kek",
  asyncHandler(vaultController.handleRotateMasterKek)
);
