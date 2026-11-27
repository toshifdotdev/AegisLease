import type { Request, Response } from "express";
import {
  ExecuteSandboxQuerySchema,
  IssueSandboxLeaseSchema,
} from "@aegislease/shared";
import { z } from "zod";
import * as sandboxService from "./sandbox.service";

export async function handleIssueSandboxLease(req: Request, res: Response) {
  const input = IssueSandboxLeaseSchema.parse(req.body ?? {});
  const created = await sandboxService.issuePublicSandboxLease(
    input,
    req.ip ?? "local"
  );
  res.status(201).json(created);
}

export async function handleExecuteSandboxQuery(req: Request, res: Response) {
  const input = ExecuteSandboxQuerySchema.parse(req.body);
  const result = await sandboxService.executePublicSandboxQuery(
    input,
    req.ip ?? "local"
  );
  res.json(result);
}

export async function handleKillSandboxLease(req: Request, res: Response) {
  const leaseId = z.string().uuid().parse(req.params.leaseId);
  const revoked = await sandboxService.killPublicSandboxLease(
    leaseId,
    req.ip ?? "local"
  );
  res.json(revoked);
}

export async function handleGetSandboxAuditTrail(_req: Request, res: Response) {
  const audit = await sandboxService.getPublicSandboxAuditTrail();
  res.json(audit);
}
