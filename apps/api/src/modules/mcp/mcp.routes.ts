import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuthOrServiceToken } from "../auth/auth.middleware";
import * as mcpController from "./mcp.controller";

export const mcpRouter = Router();

mcpRouter.post(
  "/mcp",
  requireAuthOrServiceToken,
  asyncHandler(mcpController.handleMcpHttpMessage)
);
