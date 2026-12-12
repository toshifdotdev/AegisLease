import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { parseListPagination } from "../../utils/pagination";
import { createBullMqConnection } from "../../config/redis";
import { assertOrgRole, getRequiredPrincipal } from "../auth/auth.middleware";
import * as auditService from "./audit.service";
import { AuditActionSchema, UpdateAuditRetentionPolicySchema } from "@aegislease/shared";

/**
 * Browser EventSource cannot attach custom Authorization headers natively,
 * so allow `?token=` query fallback strictly on the SSE endpoint before requireAuth.
 */
export function allowQueryTokenForSse(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  if (!req.headers.authorization && typeof req.query.token === "string" && !/^agl_/.test(req.query.token)) {
    req.headers.authorization = `Bearer ${req.query.token}`;
  }
  next();
}

export async function handleListOrganizationAuditLogs(
  req: Request,
  res: Response
) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const query = z
    .object({
      limit: z.coerce.number().int().min(1).max(200).optional(),
      projectId: z.string().uuid().optional(),
      // ?action=A,B or repeated ?action=A&action=B
      action: z
        .union([z.string(), z.array(z.string())])
        .optional()
        .transform((v) => (v === undefined ? undefined : (Array.isArray(v) ? v : [v]).flatMap((s) => s.split(",")).filter(Boolean)))
        .pipe(z.array(AuditActionSchema).max(50).optional()),
      actor: z.string().trim().min(1).max(200).optional(),
      targetId: z.string().trim().min(1).max(200).optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      beforeSequence: z.coerce.number().int().positive().optional(),
    })
    .parse(req.query);

  const { action, ...rest } = query;
  const result = await auditService.listOrganizationAuditLogs(
    getRequiredPrincipal(req),
    orgId,
    { ...rest, actions: action, ...parseListPagination(req.query) }
  );
  res.json(result);
}

export async function handleVerifyOrganizationAuditChain(
  req: Request,
  res: Response
) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const report = await auditService.verifyOrganizationAuditChain(
    getRequiredPrincipal(req),
    orgId
  );
  res.json(report);
}

export async function handleStreamOrganizationAuditLogs(
  req: Request,
  res: Response
) {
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
  await subscriber.subscribe(auditService.AUDIT_STREAM_CHANNEL);

  const onMessage = async (channel: string, rawMessage: string) => {
    if (channel !== auditService.AUDIT_STREAM_CHANNEL) return;
    try {
      const parsed = JSON.parse(rawMessage) as {
        organizationId?: string | null;
      };
      if (parsed.organizationId === orgId) {
        // Long-lived streams must not outlive a membership or deleted account.
        try {
          await assertOrgRole(principal, orgId, "READER");
        } catch {
          res.end();
          return;
        }
        res.write(`event: audit\ndata: ${rawMessage}\n\n`);
      }
    } catch {
      // Ignore malformed messages
    }
  };

  subscriber.on("message", onMessage);

  const heartbeat = setInterval(() => {
    void assertOrgRole(principal, orgId, "READER").catch(() => res.end());
    res.write(`: heartbeat ${Date.now()}\n\n`);
  }, 15_000);
  heartbeat.unref();

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    subscriber.off("message", onMessage);
    subscriber.unsubscribe(auditService.AUDIT_STREAM_CHANNEL).catch(() => undefined);
    subscriber.quit().catch(() => undefined);
  };

  req.on("close", cleanup);
  res.on("close", cleanup);
}

export async function handleUpdateAuditRetentionPolicy(
  req: Request,
  res: Response
) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const input = UpdateAuditRetentionPolicySchema.parse(req.body);
  const result = await auditService.updateAuditRetentionPolicy(
    getRequiredPrincipal(req),
    orgId,
    input
  );
  res.json(result);
}

export async function handleExportAuditLogs(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const query = z
    .object({
      format: z.enum(["jsonl", "cef"]).default("jsonl"),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
    })
    .parse(req.query);

  const result = await auditService.exportOrganizationAuditLogs(
    getRequiredPrincipal(req),
    orgId,
    query
  );
  res.setHeader("Content-Type", result.contentType);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="aegis-audit-${orgId}.${query.format}"`
  );
  res.send(result.body);
}
