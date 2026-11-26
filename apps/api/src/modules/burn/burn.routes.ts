import { Router, type NextFunction, type Request, type Response } from "express";
import { CreateBurnLinkSchema } from "@aegislease/shared";
import { z } from "zod";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import {
  consumeBurnLink,
  createBurnLink,
  peekBurnLinkMetadata,
} from "./burn.service";

export const burnRouter = Router();

function optionalAuth(req: Request, res: Response, next: NextFunction) {
  if (req.headers.authorization || req.headers["x-api-key"]) {
    requireAuth(req, res, next);
    return;
  }
  next();
}

const BurnTokenParamSchema = z
  .string()
  .min(16)
  .max(128)
  .regex(/^brn_[A-Za-z0-9_-]+$/, "Invalid burn link token format");

burnRouter.post(
  "/burn",
  optionalAuth,
  asyncHandler(async (req, res) => {
    const input = CreateBurnLinkSchema.parse(req.body);
    const created = await createBurnLink(input, req.principal);
    res.status(201).json(created);
  })
);

burnRouter.get(
  "/burn/:token/meta",
  asyncHandler(async (req, res) => {
    const token = BurnTokenParamSchema.parse(req.params.token);
    const meta = await peekBurnLinkMetadata(token);
    res.json(meta);
  })
);

burnRouter.post(
  "/burn/:token/consume",
  asyncHandler(async (req, res) => {
    const token = BurnTokenParamSchema.parse(req.params.token);
    const result = await consumeBurnLink(token, req.ip ?? "unknown");
    res.json(result);
  })
);
