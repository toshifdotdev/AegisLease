import express, { Router, type Request, type Response } from "express";
import { CreateDatabaseConnectorSchema } from "@aegislease/shared";
import { z } from "zod";
import { prisma } from "../../config/prisma";
import { createRedisRateLimiter, rateLimitProfiles } from "../../middlewares/rate-limiter";
import { asyncHandler } from "../../utils/async-handler";
import { log } from "../../utils/logger";
import { getRequiredPrincipal, requireAuthOrServiceToken } from "../auth/auth.middleware";
import { reapOrRevokeLease } from "../leases/lease.service";
import {
  acceptConnectorResults, authenticateConnector, createConnector, enrollConnector, listConnectors,
  parseJsonBody, pollConnectorJobs, revokeConnector, rotateConnectorKey,
} from "./connector.service";

/** Console and API routes for managing a project's connectors. */
export const connectorRouter = Router();
const projectId = (req: Request) => z.string().uuid().parse(req.params.projectId);

connectorRouter.get("/projects/:projectId/connectors", requireAuthOrServiceToken, asyncHandler(async (req: Request, res: Response) => {
  res.json(await listConnectors(getRequiredPrincipal(req), projectId(req)));
}));
connectorRouter.post("/projects/:projectId/connectors", requireAuthOrServiceToken, asyncHandler(async (req: Request, res: Response) => {
  const input = CreateDatabaseConnectorSchema.parse(req.body);
  res.status(201).json(await createConnector(getRequiredPrincipal(req), projectId(req), input));
}));
connectorRouter.delete("/projects/:projectId/connectors/:connectorId", requireAuthOrServiceToken, asyncHandler(async (req: Request, res: Response) => {
  res.json(await revokeConnector(getRequiredPrincipal(req), projectId(req), z.string().uuid().parse(req.params.connectorId)));
}));

/** Retries revocations on a connector's databases as soon as it comes back. */
function retryPendingRevocations(connectorId: string) {
  void (async () => {
    const pending = await prisma.lease.findMany({
      where: { type: "POSTGRES_DYNAMIC", status: { in: ["REVOKING", "EXPIRING"] }, databaseTarget: { connectorId } },
      select: { id: true, status: true }, take: 100,
    });
    for (const lease of pending) {
      await reapOrRevokeLease(lease.id, lease.status === "EXPIRING" ? "EXPIRED" : "REVOKED", "system:connector-reconnect", "connector_reconnected")
        .catch(() => undefined);
    }
  })().catch((err) => log("warn", "Could not retry revocations after a connector reconnected", { connectorId, error: (err as Error).message }));
}

/**
 * Routes the connector itself calls. Mounted before express.json: the request
 * signature covers the exact body bytes.
 */
export const connectorAgentRouter = Router();
connectorAgentRouter.use(express.raw({ type: "application/json", limit: "2mb" }));
connectorAgentRouter.post("/enroll", createRedisRateLimiter(rateLimitProfiles.auth), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json(await enrollConnector(parseJsonBody(req as Request & { body: Buffer })));
}));
connectorAgentRouter.post("/poll", asyncHandler(async (req: Request, res: Response) => {
  const signed = req as Request & { body: Buffer };
  const connector = await authenticateConnector(signed);
  const gone = new AbortController();
  res.on("close", () => { if (!res.writableFinished) gone.abort(); });
  const result = await pollConnectorJobs(connector, parseJsonBody(signed), retryPendingRevocations, gone.signal);
  if (!gone.signal.aborted) res.json(result);
}));
connectorAgentRouter.post("/results", asyncHandler(async (req: Request, res: Response) => {
  const signed = req as Request & { body: Buffer };
  const connector = await authenticateConnector(signed);
  res.json(await acceptConnectorResults(connector, parseJsonBody(signed)));
}));
connectorAgentRouter.post("/rotate-key", asyncHandler(async (req: Request, res: Response) => {
  const signed = req as Request & { body: Buffer };
  const connector = await authenticateConnector(signed);
  res.json(await rotateConnectorKey(connector, parseJsonBody(signed)));
}));
