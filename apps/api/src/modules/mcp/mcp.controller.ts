import type { Request, Response } from "express";
import { AegisApiClient } from "@aegislease/sdk";
import { createMcpMessageHandler } from "@aegislease/mcp-server";
import { env } from "../../config/env";

export async function handleMcpHttpMessage(req: Request, res: Response) {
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

  const apiKeyHeader = req.headers["x-api-key"];
  const authHeader = req.headers.authorization;
  const rawToken =
    typeof apiKeyHeader === "string" && apiKeyHeader.trim().length > 0
      ? apiKeyHeader.trim()
      : typeof authHeader === "string" && authHeader.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : "";

  const localPort = req.socket?.localPort || env.API_PORT;
  const client = new AegisApiClient({
    apiUrl: `http://127.0.0.1:${localPort}`,
    apiToken: rawToken,
  });
  const handleMessage = createMcpMessageHandler(client);

  const response = await handleMessage(message);
  if (!response) {
    res.status(202).json({ accepted: true });
    return;
  }
  res.json(response);
}
