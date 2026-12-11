import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth, requireAuthOrServiceToken } from "../auth/auth.middleware";
import * as leaseController from "./lease.controller";

export const leaseRouter = Router();

leaseRouter.post("/projects", requireAuth, asyncHandler(leaseController.handleCreateProject));
leaseRouter.post(
  "/projects/:projectId/db-targets",
  requireAuth,
  asyncHandler(leaseController.handleRegisterDatabaseTarget)
);
leaseRouter.post(
  "/projects/:projectId/db-targets/:targetId/assign-environment",
  requireAuth,
  asyncHandler(leaseController.handleAssignDatabaseTargetEnvironment)
);
leaseRouter.post(
  "/projects/:projectId/db-targets/:targetId/disconnect",
  requireAuth,
  asyncHandler(leaseController.handleDisconnectDatabaseTarget)
);
leaseRouter.put(
  "/projects/:projectId/db-targets/:targetId/roles",
  requireAuth,
  asyncHandler(leaseController.handleSetDatabaseTargetRoles)
);
leaseRouter.post("/leases", requireAuthOrServiceToken, asyncHandler(leaseController.handleIssueDynamicLease));
leaseRouter.post("/leases/query", requireAuthOrServiceToken, asyncHandler(leaseController.handleRunLeaseQuery));
leaseRouter.post(
  "/leases/:leaseId/heartbeat",
  requireAuthOrServiceToken,
  asyncHandler(leaseController.handleRecordLeaseHeartbeat)
);
leaseRouter.post(
  "/leases/:leaseId/renew",
  requireAuthOrServiceToken,
  asyncHandler(leaseController.handleRenewLease)
);
leaseRouter.get(
  "/projects/:projectId/leases",
  requireAuth,
  asyncHandler(leaseController.handleListProjectLeases)
);
leaseRouter.post(
  "/leases/:leaseId/revoke",
  requireAuthOrServiceToken,
  asyncHandler(leaseController.handleRevokeSingleLease)
);
leaseRouter.get(
  "/projects/:projectId/kill-switch/preview",
  requireAuth,
  asyncHandler(leaseController.handlePreviewKillSwitch)
);
leaseRouter.post(
  "/projects/:projectId/kill-switch",
  requireAuth,
  asyncHandler(leaseController.handleTriggerProjectKillSwitch)
);
leaseRouter.post(
  "/projects/:projectId/db-targets/:targetId/rotate",
  requireAuth,
  asyncHandler(leaseController.handleRotateDatabaseTarget)
);
leaseRouter.get(
  "/leases/:leaseId/usage",
  requireAuth,
  asyncHandler(leaseController.handleLeaseUsage)
);
leaseRouter.get(
  "/projects/:projectId/agent-usage",
  requireAuth,
  asyncHandler(leaseController.handleAgentUsage)
);

// Signed revocation receipts. The key list is public so receipts can be checked offline.
leaseRouter.get("/leases/:leaseId/revocation-receipt", requireAuthOrServiceToken, asyncHandler(leaseController.handleGetRevocationReceipt));
leaseRouter.get("/revocation-receipts/keys", asyncHandler(leaseController.handleListReceiptKeys));
leaseRouter.post("/revocation-receipts/verify", requireAuth, asyncHandler(leaseController.handleVerifyRevocationReceipt));

// Revocation drills: prove on a schedule that revoking access works on each database.
leaseRouter.get("/projects/:projectId/db-targets/:targetId/drills", requireAuth, asyncHandler(leaseController.handleListRevocationDrills));
leaseRouter.post("/projects/:projectId/db-targets/:targetId/drills", requireAuth, asyncHandler(leaseController.handleRunRevocationDrill));
leaseRouter.put("/projects/:projectId/db-targets/:targetId/drill-settings", requireAuth, asyncHandler(leaseController.handleUpdateDrillSettings));
