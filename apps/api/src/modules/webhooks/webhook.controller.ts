import type { Request, Response } from "express";
import { CreateProjectWebhookSchema } from "@aegislease/shared";
import { z } from "zod";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import { parseListPagination } from "../../utils/pagination";
import * as webhookService from "./webhook.service";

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
  const projectId = z.string().uuid().parse(req.params.projectId);
  const webhookId = z.string().uuid().parse(req.params.webhookId);
  const result = await webhookService.listWebhookDeliveries(
    getRequiredPrincipal(req),
    projectId,
    webhookId,
    parseListPagination(req.query)
  );
  res.json(result);
}

export async function handleDeleteProjectWebhook(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const webhookId = z.string().uuid().parse(req.params.webhookId);
  const deleted = await webhookService.deleteProjectWebhook(
    getRequiredPrincipal(req),
    projectId,
    webhookId
  );
  res.json(deleted);
}
