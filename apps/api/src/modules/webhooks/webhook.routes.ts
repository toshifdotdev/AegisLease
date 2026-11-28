import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as webhookController from "./webhook.controller";

export const webhookRouter = Router();

webhookRouter.use(requireAuth);

webhookRouter.post(
  "/projects/:projectId/webhooks",
  asyncHandler(webhookController.handleCreateProjectWebhook)
);
webhookRouter.get(
  "/projects/:projectId/webhooks",
  asyncHandler(webhookController.handleListProjectWebhooks)
);
webhookRouter.get(
  "/projects/:projectId/webhooks/:webhookId/deliveries",
  asyncHandler(webhookController.handleListWebhookDeliveries)
);
webhookRouter.delete(
  "/projects/:projectId/webhooks/:webhookId",
  asyncHandler(webhookController.handleDeleteProjectWebhook)
);
