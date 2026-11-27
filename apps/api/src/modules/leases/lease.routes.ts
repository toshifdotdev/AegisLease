import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as leaseController from "./lease.controller";

export const leaseRouter = Router();

leaseRouter.use(requireAuth);

leaseRouter.post("/projects", asyncHandler(leaseController.handleCreateProject));
leaseRouter.post(
  "/projects/:projectId/db-targets",
  asyncHandler(leaseController.handleRegisterDatabaseTarget)
);
leaseRouter.post("/leases", asyncHandler(leaseController.handleIssueDynamicLease));
leaseRouter.post(
  "/leases/:leaseId/heartbeat",
  asyncHandler(leaseController.handleRecordLeaseHeartbeat)
);
leaseRouter.post(
  "/leases/:leaseId/renew",
  asyncHandler(leaseController.handleRenewLease)
);
leaseRouter.get(
  "/projects/:projectId/leases",
  asyncHandler(leaseController.handleListProjectLeases)
);
leaseRouter.post(
  "/leases/:leaseId/revoke",
  asyncHandler(leaseController.handleRevokeSingleLease)
);
leaseRouter.post(
  "/projects/:projectId/kill-switch",
  asyncHandler(leaseController.handleTriggerProjectKillSwitch)
);
