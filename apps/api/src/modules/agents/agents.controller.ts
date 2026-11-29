import type { Request, Response } from "express";
import { CreateAgentIdentitySchema } from "@aegislease/shared";
import { z } from "zod";
import { parseListPagination } from "../../utils/pagination";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import * as agentsService from "./agents.service";

export async function handleCreateAgentIdentity(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const input = CreateAgentIdentitySchema.parse(req.body);
  const agent = await agentsService.createAgentIdentity(
    getRequiredPrincipal(req),
    projectId,
    input
  );
  res.status(201).json(agent);
}

export async function handleListProjectAgents(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const result = await agentsService.listProjectAgents(
    getRequiredPrincipal(req),
    projectId,
    parseListPagination(req.query)
  );
  res.json(result);
}

export async function handleRevokeAgentIdentity(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const agentId = z.string().uuid().parse(req.params.agentId);
  const result = await agentsService.revokeAgentIdentity(
    getRequiredPrincipal(req),
    projectId,
    agentId
  );
  res.json(result);
}
