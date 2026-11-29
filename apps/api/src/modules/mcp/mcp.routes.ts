import { Router } from "express";
import { AegisApiClient } from "@aegislease/sdk";
import { createMcpMessageHandler } from "@aegislease/mcp-server";
import { env } from "../../config/env";
import { requireAuth } from "../auth/auth.middleware";
import { asyncHandler } from "../../utils/async-handler";

/**
 * Hosted MCP HTTP transport (streamable-HTTP style: one JSON-RPC message per
 * POST, answered as JSON). Agents connect to /api/mcp with their normal
 * AegisLease token — the same tools the stdio server exposes, without running
 * anything locally.
 */
export const mcpRouter = Router();

mcpRouter.post(
  "/mcp",
  requireAuth,
  asyncHandler(async (req, res) => {
    const message = req.body as Record<string, unknown>;
    if (
      !message ||
      typeof message !== "object" ||
      typeof message.method !== "string"
    ) {
      res.status(400).json({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
      });
      return;
    }

    // The handler performs self-calls with the caller's own token, so every
    // MCP tool call runs through the same auth, RBAC, quota and audit path
    // as any direct API request.
    const apiKeyHeader = req.headers["x-api-key"];
    const authHeader = req.headers.authorization;
    const rawToken =
      typeof apiKeyHeader === "string" && apiKeyHeader.trim().length > 0
        ? apiKeyHeader.trim()
        : typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : "";

    const client = new AegisApiClient({
      apiUrl: `http://127.0.0.1:${env.API_PORT}`,
      apiToken: rawToken,
    });
    const handleMessage = createMcpMessageHandler(client);

    const response = await handleMessage(message);
    if (!response) {
      // Notification — accepted, nothing to answer.
      res.status(202).json({ accepted: true });
      return;
    }
    res.json(response);
  })
);
