import type { NextFunction, Request, Response } from "express";
import { CreateBurnLinkSchema } from "@aegislease/shared";
import { z } from "zod";
import { requireAuth } from "../auth/auth.middleware";
import * as burnService from "./burn.service";

const BurnTokenParamSchema = z
  .string()
  .min(16)
  .max(128)
  .regex(/^brn_[A-Za-z0-9_-]+$/, "Invalid burn link token format");

export function optionalAuth(req: Request, res: Response, next: NextFunction) {
  if (req.headers.authorization || req.headers["x-api-key"]) {
    requireAuth(req, res, next);
    return;
  }
  next();
}

export async function handleCreateBurnLink(req: Request, res: Response) {
  const input = CreateBurnLinkSchema.parse(req.body);
  const created = await burnService.createBurnLink(input, req.principal);
  res.status(201).json(created);
}

export async function handlePeekBurnLinkMetadata(req: Request, res: Response) {
  const token = BurnTokenParamSchema.parse(req.params.token);
  const meta = await burnService.peekBurnLinkMetadata(token);
  res.json(meta);
}

export async function handleConsumeBurnLink(req: Request, res: Response) {
  const token = BurnTokenParamSchema.parse(req.params.token);
  const result = await burnService.consumeBurnLink(token, req.ip ?? "unknown");
  res.json(result);
}
