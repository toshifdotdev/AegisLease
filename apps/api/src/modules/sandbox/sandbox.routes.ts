import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import * as sandboxController from "./sandbox.controller";

export const sandboxRouter = Router();

sandboxRouter.post(
  "/sandbox/lease",
  asyncHandler(sandboxController.handleIssueSandboxLease)
);
sandboxRouter.post(
  "/sandbox/query",
  asyncHandler(sandboxController.handleExecuteSandboxQuery)
);
sandboxRouter.post(
  "/sandbox/leases/:leaseId/kill",
  asyncHandler(sandboxController.handleKillSandboxLease)
);
sandboxRouter.get(
  "/sandbox/audit",
  asyncHandler(sandboxController.handleGetSandboxAuditTrail)
);
