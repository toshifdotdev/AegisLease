import type { Request, Response } from "express";
import { CreateProjectWebhookSchema, UpdateProjectWebhookSchema } from "@aegislease/shared";
import { z } from "zod";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import { parseListPagination } from "../../utils/pagination";
import * as webhookService from "./webhook.service";

const ids = (req: Request) => ({
  projectId: z.string().uuid().parse(req.params.projectId),
  webhookId: z.string().uuid().parse(req.params.webhookId),
});

export async function handleCreateProjectWebhook(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const input = CreateProjectWebhookSchema.parse({
    ...req.body,
    projectId,
  });
  const created = await webhookService.createProjectWebhook(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(created);
}

export async function handleListProjectWebhooks(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const result = await webhookService.listProjectWebhooks(
    getRequiredPrincipal(req),
    projectId,
    parseListPagination(req.query)
  );
  res.json(result);
}

export async function handleListWebhookDeliveries(req: Request, res: Response) {
  const { projectId, webhookId } = ids(req);
  const result = await webhookService.listWebhookDeliveries(
    getRequiredPrincipal(req),
    projectId,
    webhookId,
    parseListPagination(req.query)
  );
  res.json(result);
}

export async function handleDeleteProjectWebhook(req: Request, res: Response) {
  const { projectId, webhookId } = ids(req);
  const deleted = await webhookService.deleteProjectWebhook(
    getRequiredPrincipal(req),
    projectId,
    webhookId
  );
  res.json(deleted);
}

export async function handleUpdateProjectWebhook(req: Request, res: Response) {
  const { projectId, webhookId } = ids(req);
  const input = UpdateProjectWebhookSchema.parse(req.body);
  res.json(await webhookService.updateProjectWebhook(getRequiredPrincipal(req), projectId, webhookId, input));
}

export async function handleRotateWebhookSecret(req: Request, res: Response) {
  const { projectId, webhookId } = ids(req);
  res.json(await webhookService.rotateWebhookSigningSecret(getRequiredPrincipal(req), projectId, webhookId));
}

export async function handleSendTestWebhook(req: Request, res: Response) {
  const { projectId, webhookId } = ids(req);
  res.json(await webhookService.sendTestWebhook(getRequiredPrincipal(req), projectId, webhookId));
}

export async function handleRetryWebhookDelivery(req: Request, res: Response) {
  const { projectId, webhookId } = ids(req);
  const deliveryId = z.string().uuid().parse(req.params.deliveryId);
  res.json(await webhookService.retryWebhookDelivery(getRequiredPrincipal(req), projectId, webhookId, deliveryId));
}
