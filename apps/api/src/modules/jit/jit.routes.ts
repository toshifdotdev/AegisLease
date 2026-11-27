import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as jitController from "./jit.controller";

export const jitRouter = Router();

jitRouter.use(requireAuth);

jitRouter.post(
  "/access-requests",
  asyncHandler(jitController.handleCreateAccessRequest)
);
jitRouter.get(
  "/projects/:projectId/access-requests",
  asyncHandler(jitController.handleListProjectAccessRequests)
);
jitRouter.post(
  "/access-requests/:requestId/review",
  asyncHandler(jitController.handleReviewAccessRequest)
);
jitRouter.post(
  "/access-requests/:requestId/claim",
  asyncHandler(jitController.handleClaimAccessRequestCredentials)
);
