import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import * as burnController from "./burn.controller";

export const burnRouter = Router();

burnRouter.post(
  "/burn",
  burnController.optionalAuth,
  asyncHandler(burnController.handleCreateBurnLink)
);
burnRouter.get(
  "/burn/:token/meta",
  asyncHandler(burnController.handlePeekBurnLinkMetadata)
);
burnRouter.post(
  "/burn/:token/consume",
  asyncHandler(burnController.handleConsumeBurnLink)
);
