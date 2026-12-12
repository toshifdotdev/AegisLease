import type { Request, Response } from "express";
import { CreateCanarySecretSchema } from "@aegislease/shared";
import { z } from "zod";
import { parseListPagination, buildPagination } from "../../utils/pagination";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import * as canaryService from "./canary.service";

export async function handleTriggerCanaryTrap(req: Request, res: Response) {
  const rawToken = String(req.params.rawToken ?? "");
  const forwarded = req.headers["x-forwarded-for"];
  const attackerIp =
    (Array.isArray(forwarded)
      ? forwarded[0]
      : forwarded?.split(",")[0]
    )?.trim() ||
    req.ip ||
    "unknown";
  const userAgent = String(req.headers["user-agent"] ?? "unknown");

  await canaryService.triggerCanaryTripwire({
    rawCanaryToken: rawToken,
    attackerIp,
    userAgent,
    method: req.method,
    path: req.originalUrl,
  });

  // Plausible cloud-IAM style denial so attackers do not realize it is a canary
  res.status(403).json({
    error: "AccessDeniedException",
    message: "The security token included in the request is expired or invalid.",
  });
}

export async function handleCreateCanarySecret(req: Request, res: Response) {
  const input = CreateCanarySecretSchema.parse(req.body);
  const baseUrl = `${req.protocol}://${req.get("host") ?? "localhost:4000"}`;
  const created = await canaryService.createCanarySecret(
    getRequiredPrincipal(req),
    input,
    baseUrl
  );
  res.status(201).json(created);
}

export async function handleListProjectCanaries(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const result = await canaryService.listProjectCanaries(
    getRequiredPrincipal(req),
    projectId,
    parseListPagination(req.query)
  );
  res.json(result);
}

export async function handleAcknowledgeCanaryTrip(req: Request, res: Response) {
  const canaryId = z.string().uuid().parse(req.params.canaryId);
  res.json(await canaryService.acknowledgeCanaryTrip(getRequiredPrincipal(req), canaryId));
}

export async function handleRemoveCanary(req: Request, res: Response) {
  const canaryId = z.string().uuid().parse(req.params.canaryId);
  res.json(await canaryService.removeCanary(getRequiredPrincipal(req), canaryId));
}

export async function handleListCanaryTrips(req: Request, res: Response) {
  const canaryId = z.string().uuid().parse(req.params.canaryId);
  res.json(await canaryService.listCanaryTrips(getRequiredPrincipal(req), canaryId));
}
