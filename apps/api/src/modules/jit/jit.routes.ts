import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as jitController from "./jit.controller";

export const jitRouter = Router();

// Auth is attached per-route (NOT a path-less router.use) so unmatched
// /api/* requests fall through to the 404 handler instead of answering 401.
jitRouter.post(
  "/access-requests",
  requireAuth,
  asyncHandler(jitController.handleCreateAccessRequest)
);
jitRouter.get(
  "/projects/:projectId/access-requests",
  requireAuth,
  asyncHandler(jitController.handleListProjectAccessRequests)
);
jitRouter.get("/projects/:projectId/emergency-approvers", requireAuth, asyncHandler(jitController.handleGetEmergencyApprovers));
jitRouter.put("/projects/:projectId/emergency-approvers", requireAuth, asyncHandler(jitController.handleUpdateEmergencyApprovers));
jitRouter.get("/access-requests/:requestId", requireAuth, asyncHandler(jitController.handleGetAccessRequestForReview));
jitRouter.post(
  "/access-requests/:requestId/review",
  requireAuth,
  asyncHandler(jitController.handleReviewAccessRequest)
);
jitRouter.post(
  "/access-requests/:requestId/claim",
  requireAuth,
  asyncHandler(jitController.handleClaimAccessRequestCredentials)
);
