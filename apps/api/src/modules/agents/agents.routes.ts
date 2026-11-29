import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as agentsController from "./agents.controller";

export const agentsRouter = Router();

// Auth is attached per-route so unmatched /api/* requests fall through to the
// 404 handler instead of answering 401 from this router.
agentsRouter.post(
  "/projects/:projectId/agents",
  requireAuth,
  asyncHandler(agentsController.handleCreateAgentIdentity)
);
agentsRouter.get(
  "/projects/:projectId/agents",
  requireAuth,
  asyncHandler(agentsController.handleListProjectAgents)
);
agentsRouter.delete(
  "/projects/:projectId/agents/:agentId",
  requireAuth,
  asyncHandler(agentsController.handleRevokeAgentIdentity)
);
