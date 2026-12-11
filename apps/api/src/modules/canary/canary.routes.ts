import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as canaryController from "./canary.controller";

export const canaryRouter = Router();

// 1. Public unauthenticated Honeypot Trap Endpoint
canaryRouter.all(
  "/canary/:rawToken*",
  asyncHandler(canaryController.handleTriggerCanaryTrap)
);

// 2. Authenticated Canary Management Endpoints
canaryRouter.post(
  "/canaries",
  requireAuth,
  asyncHandler(canaryController.handleCreateCanarySecret)
);
canaryRouter.get(
  "/projects/:projectId/canaries",
  requireAuth,
  asyncHandler(canaryController.handleListProjectCanaries)
);
canaryRouter.get(
  "/canaries/:canaryId/trips",
  requireAuth,
  asyncHandler(canaryController.handleListCanaryTrips)
);
canaryRouter.post(
  "/canaries/:canaryId/acknowledge",
  requireAuth,
  asyncHandler(canaryController.handleAcknowledgeCanaryTrip)
);
canaryRouter.delete(
  "/canaries/:canaryId",
  requireAuth,
  asyncHandler(canaryController.handleRemoveCanary)
);
