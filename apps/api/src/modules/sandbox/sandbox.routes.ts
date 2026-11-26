import { Router } from "express";
import {
  ExecuteSandboxQuerySchema,
  IssueSandboxLeaseSchema,
} from "@aegislease/shared";
import { z } from "zod";
import { asyncHandler } from "../../utils/async-handler";
import {
  executePublicSandboxQuery,
  getPublicSandboxAuditTrail,
  issuePublicSandboxLease,
  killPublicSandboxLease,
} from "./sandbox.service";

export const sandboxRouter = Router();

sandboxRouter.post(
  "/sandbox/lease",
  asyncHandler(async (req, res) => {
    const input = IssueSandboxLeaseSchema.parse(req.body ?? {});
    const created = await issuePublicSandboxLease(input, req.ip ?? "local");
    res.status(201).json(created);
  })
);

sandboxRouter.post(
  "/sandbox/query",
  asyncHandler(async (req, res) => {
    const input = ExecuteSandboxQuerySchema.parse(req.body);
    const result = await executePublicSandboxQuery(input, req.ip ?? "local");
    res.json(result);
  })
);

sandboxRouter.post(
  "/sandbox/leases/:leaseId/kill",
  asyncHandler(async (req, res) => {
    const leaseId = z.string().uuid().parse(req.params.leaseId);
    const revoked = await killPublicSandboxLease(leaseId, req.ip ?? "local");
    res.json(revoked);
  })
);

sandboxRouter.get(
  "/sandbox/audit",
  asyncHandler(async (_req, res) => {
    const audit = await getPublicSandboxAuditTrail();
    res.json(audit);
  })
);
