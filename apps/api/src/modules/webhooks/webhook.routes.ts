import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as webhookController from "./webhook.controller";

export const webhookRouter = Router();

// Auth is scoped per-route (NOT a path-less router.use) so unmatched /api/*
// requests keep falling through to the 404 handler instead of being answered
// 401 by this router's middleware.
webhookRouter.post(
  "/projects/:projectId/webhooks",
  requireAuth,
  asyncHandler(webhookController.handleCreateProjectWebhook)
);
webhookRouter.get(
  "/projects/:projectId/webhooks",
  requireAuth,
  asyncHandler(webhookController.handleListProjectWebhooks)
);
webhookRouter.get(
  "/projects/:projectId/webhooks/:webhookId/deliveries",
  requireAuth,
  asyncHandler(webhookController.handleListWebhookDeliveries)
);
webhookRouter.delete(
  "/projects/:projectId/webhooks/:webhookId",
  requireAuth,
  asyncHandler(webhookController.handleDeleteProjectWebhook)
);
webhookRouter.patch(
  "/projects/:projectId/webhooks/:webhookId",
  requireAuth,
  asyncHandler(webhookController.handleUpdateProjectWebhook)
);
webhookRouter.post(
  "/projects/:projectId/webhooks/:webhookId/rotate-secret",
  requireAuth,
  asyncHandler(webhookController.handleRotateWebhookSecret)
);
webhookRouter.post(
  "/projects/:projectId/webhooks/:webhookId/test",
  requireAuth,
  asyncHandler(webhookController.handleSendTestWebhook)
);
webhookRouter.post(
  "/projects/:projectId/webhooks/:webhookId/deliveries/:deliveryId/retry",
  requireAuth,
  asyncHandler(webhookController.handleRetryWebhookDelivery)
);
