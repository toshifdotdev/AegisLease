import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as mcpController from "./mcp.controller";

export const mcpRouter = Router();

mcpRouter.post(
  "/mcp",
  requireAuth,
  asyncHandler(mcpController.handleMcpHttpMessage)
);
