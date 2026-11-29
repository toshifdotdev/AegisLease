import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as leaseController from "./lease.controller";

export const leaseRouter = Router();

leaseRouter.post("/projects", requireAuth, asyncHandler(leaseController.handleCreateProject));
leaseRouter.post(
  "/projects/:projectId/db-targets",
  requireAuth,
  asyncHandler(leaseController.handleRegisterDatabaseTarget)
);
leaseRouter.post("/leases", requireAuth, asyncHandler(leaseController.handleIssueDynamicLease));
leaseRouter.post(
  "/leases/:leaseId/heartbeat",
  requireAuth,
  asyncHandler(leaseController.handleRecordLeaseHeartbeat)
);
leaseRouter.post(
  "/leases/:leaseId/renew",
  requireAuth,
  asyncHandler(leaseController.handleRenewLease)
);
leaseRouter.get(
  "/projects/:projectId/leases",
  requireAuth,
  asyncHandler(leaseController.handleListProjectLeases)
);
leaseRouter.post(
  "/leases/:leaseId/revoke",
  requireAuth,
  asyncHandler(leaseController.handleRevokeSingleLease)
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
