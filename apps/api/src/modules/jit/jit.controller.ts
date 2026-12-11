import type { Request, Response } from "express";
import {
  CreateAccessRequestSchema,
  ReviewAccessRequestSchema,
  UpdateEmergencyApproversSchema,
} from "@aegislease/shared";
import { z } from "zod";
import { parseListPagination } from "../../utils/pagination";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import { getEmergencyApprovers, updateEmergencyApprovers } from "./emergency-approvers.service";
import * as jitService from "./jit.service";

export async function handleCreateAccessRequest(req: Request, res: Response) {
  const input = CreateAccessRequestSchema.parse(req.body);
  const created = await jitService.createAccessRequest(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(created);
}

export async function handleListProjectAccessRequests(
  req: Request,
  res: Response
) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const result = await jitService.listProjectAccessRequests(
    getRequiredPrincipal(req),
    projectId,
    parseListPagination(req.query)
  );
  res.json(result);
}

export async function handleReviewAccessRequest(req: Request, res: Response) {
  const requestId = z.string().uuid().parse(req.params.requestId);
  const input = ReviewAccessRequestSchema.parse(req.body);
  const reviewed = await jitService.reviewAccessRequest(
    getRequiredPrincipal(req),
    requestId,
    input
  );
  res.json(reviewed);
}

export async function handleGetAccessRequestForReview(req: Request, res: Response) {
  const requestId = z.string().uuid().parse(req.params.requestId);
  res.json(await jitService.getAccessRequestForReview(getRequiredPrincipal(req), requestId));
}

export async function handleClaimAccessRequestCredentials(
  req: Request,
  res: Response
) {
  const requestId = z.string().uuid().parse(req.params.requestId);
  const claimed = await jitService.claimApprovedAccessRequestCredentials(
    getRequiredPrincipal(req),
    requestId
  );
  res.json(claimed);
}

export async function handleGetEmergencyApprovers(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  res.json(await getEmergencyApprovers(getRequiredPrincipal(req), projectId));
}

export async function handleUpdateEmergencyApprovers(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const input = UpdateEmergencyApproversSchema.parse(req.body);
  res.json(await updateEmergencyApprovers(getRequiredPrincipal(req), projectId, input));
}
