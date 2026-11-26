import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { createBullMqConnection } from "../../config/redis";
import { asyncHandler } from "../../utils/async-handler";
import {
  assertOrgRole,
  getRequiredPrincipal,
  requireAuth,
} from "../auth/auth.middleware";
import {
  AUDIT_STREAM_CHANNEL,
  listOrganizationAuditLogs,
  verifyOrganizationAuditChain,
} from "./audit.service";

export const auditRouter = Router();

/**
 * Browser EventSource cannot attach custom Authorization headers natively,
 * so allow `?token=` query fallback strictly on the SSE endpoint before requireAuth.
 */
function allowQueryTokenForSse(req: Request, _res: Response, next: NextFunction) {
  if (!req.headers.authorization && typeof req.query.token === "string") {
    req.headers.authorization = `Bearer ${req.query.token}`;
  }
  next();
}

auditRouter.get(
  "/orgs/:orgId/audit",
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const query = z
      .object({
        limit: z.coerce.number().int().min(1).max(200).optional(),
        projectId: z.string().uuid().optional(),
      })
      .parse(req.query);

    const entries = await listOrganizationAuditLogs(
      getRequiredPrincipal(req),
      orgId,
      query
    );
    res.json({ entries });
  })
);

auditRouter.get(
  "/orgs/:orgId/audit/verify",
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const report = await verifyOrganizationAuditChain(
      getRequiredPrincipal(req),
      orgId
    );
    res.json(report);
  })
);

auditRouter.get(
  "/orgs/:orgId/audit/stream",
  allowQueryTokenForSse,
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const principal = getRequiredPrincipal(req);
    await assertOrgRole(principal, orgId, "READER");

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    res.write(
      `event: connected\ndata: ${JSON.stringify({
        organizationId: orgId,
        connectedAt: new Date().toISOString(),
      })}\n\n`
    );

    const subscriber = createBullMqConnection();
    await subscriber.subscribe(AUDIT_STREAM_CHANNEL);

    const onMessage = (channel: string, rawMessage: string) => {
      if (channel !== AUDIT_STREAM_CHANNEL) return;
      try {
        const parsed = JSON.parse(rawMessage) as { organizationId?: string | null };
        if (parsed.organizationId === orgId) {
          res.write(`event: audit\ndata: ${rawMessage}\n\n`);
        }
      } catch {
        // Ignore malformed messages
      }
    };

    subscriber.on("message", onMessage);

    const heartbeat = setInterval(() => {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 15_000);
    heartbeat.unref();

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      subscriber.off("message", onMessage);
      subscriber.unsubscribe(AUDIT_STREAM_CHANNEL).catch(() => undefined);
      subscriber.quit().catch(() => undefined);
    };

    req.on("close", cleanup);
    res.on("close", cleanup);
  })
);
