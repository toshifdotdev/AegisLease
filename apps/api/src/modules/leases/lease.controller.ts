import type { Request, Response } from "express";
import {
  CreateLeaseSchema,
  CreateProjectSchema,
  EnvironmentNameSchema,
  RegisterDatabaseTargetSchema,
  RenewLeaseSchema,
  LeaseStatusSchema,
  RunLeaseQuerySchema,
  SetDatabaseTargetRolesSchema,
  UpdateDrillSettingsSchema,
} from "@aegislease/shared";
import { z } from "zod";
import { parseListPagination, buildPagination } from "../../utils/pagination";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import { runReadOnlyQuery } from "./lease-query";
import * as leaseService from "./lease.service";
import * as drills from "./revocation-drill";

export async function handleCreateProject(req: Request, res: Response) {
  const input = CreateProjectSchema.parse(req.body);
  const project = await leaseService.createProject(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(project);
}

export async function handleRegisterDatabaseTarget(
  req: Request,
  res: Response
) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const result = RegisterDatabaseTargetSchema.safeParse({
    ...req.body,
    projectId,
  });
  // The compiled shared package can load a separate Zod entry point.
  if (!result.success) throw new z.ZodError(result.error.issues);
  const target = await leaseService.registerDatabaseTarget(
    getRequiredPrincipal(req),
    result.data
  );
  res.status(201).json(target);
}

export async function handleIssueDynamicLease(req: Request, res: Response) {
  const input = CreateLeaseSchema.parse(req.body);
  const issued = await leaseService.issueDynamicPostgresLease(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(issued);
}

export async function handleRunLeaseQuery(req: Request, res: Response) {
  const result = RunLeaseQuerySchema.safeParse(req.body);
  if (!result.success) throw new z.ZodError(result.error.issues);
  res.json(await runReadOnlyQuery(getRequiredPrincipal(req), result.data));
}

export async function handleSetDatabaseTargetRoles(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const targetId = z.string().uuid().parse(req.params.targetId);
  const result = SetDatabaseTargetRolesSchema.safeParse(req.body);
  if (!result.success) throw new z.ZodError(result.error.issues);
  res.json(await leaseService.setDatabaseTargetRoles(getRequiredPrincipal(req), projectId, targetId, result.data));
}

export async function handleAssignDatabaseTargetEnvironment(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const targetId = z.string().uuid().parse(req.params.targetId);
  const { environment } = z.object({ environment: EnvironmentNameSchema }).parse(req.body);
  const target = await leaseService.assignDatabaseTargetEnvironment(getRequiredPrincipal(req), projectId, targetId, environment);
  res.json(target);
}

export async function handleRecordLeaseHeartbeat(req: Request, res: Response) {
  const leaseId = z.string().uuid().parse(req.params.leaseId);
  const hb = await leaseService.recordLeaseHeartbeat(
    getRequiredPrincipal(req),
    leaseId
  );
  res.json(hb);
}

export async function handleRenewLease(req: Request, res: Response) {
  const leaseId = z.string().uuid().parse(req.params.leaseId);
  const input = RenewLeaseSchema.parse(req.body ?? {});
  const renewed = await leaseService.renewActiveLease(
    getRequiredPrincipal(req),
    leaseId,
    input
  );
  res.json(renewed);
}

export async function handleListProjectLeases(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const result = await leaseService.listProjectLeases(
    getRequiredPrincipal(req),
    projectId,
    parseListPagination(req.query),
    LeaseStatusSchema.optional().parse(req.query.status)
  );
  res.json(result);
}

export async function handleRevokeSingleLease(req: Request, res: Response) {
  const leaseId = z.string().uuid().parse(req.params.leaseId);
  const body = z
    .object({ reason: z.string().trim().min(1).max(120).optional() })
    .parse(req.body ?? {});
  const result = await leaseService.revokeSingleLeaseByUser(
    getRequiredPrincipal(req),
    leaseId,
    body.reason ?? "manual_revoke"
  );
  const pending = "verification" in result && result.verification?.state === "PENDING";
  res.status(pending ? 202 : 200).json(result);
}

export async function handleDisconnectDatabaseTarget(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const targetId = z.string().uuid().parse(req.params.targetId);
  const result = await leaseService.disconnectDatabaseTarget(getRequiredPrincipal(req), projectId, targetId);
  res.status(result.status === "PENDING" ? 202 : 200).json(result);
}

export async function handleTriggerProjectKillSwitch(
  req: Request,
  res: Response
) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const body = z
    .object({ reason: z.string().trim().min(1).max(120).optional() })
    .parse(req.body ?? {});
  const result = await leaseService.triggerProjectKillSwitch(
    getRequiredPrincipal(req),
    projectId,
    body.reason ?? "emergency_kill_switch"
  );
  res.json(result);
}

export async function handlePreviewKillSwitch(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  res.json(await leaseService.previewProjectKillSwitch(getRequiredPrincipal(req), projectId));
}

export async function handleRotateDatabaseTarget(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const targetId = z.string().uuid().parse(req.params.targetId);
  const result = await leaseService.rotateDatabaseTargetCredential(
    getRequiredPrincipal(req),
    projectId,
    targetId
  );
  res.json(result);
}

export async function handleLeaseUsage(req: Request, res: Response) {
  const leaseId = z.string().uuid().parse(req.params.leaseId);
  const result = await leaseService.getLeaseUsage(getRequiredPrincipal(req), leaseId);
  res.json(result);
}

export async function handleAgentUsage(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const result = await leaseService.getProjectAgentUsage(
    getRequiredPrincipal(req),
    projectId
  );
  res.json(result);
}

export async function handleGetRevocationReceipt(req: Request, res: Response) {
  const leaseId = z.string().uuid().parse(req.params.leaseId);
  const document = await leaseService.getLeaseRevocationReceipt(getRequiredPrincipal(req), leaseId);
  if (req.query.download === "1") {
    res.setHeader("Content-Disposition", `attachment; filename="revocation-receipt-${leaseId}.json"`);
  }
  res.json(document);
}

/** Public keys only; safe to serve without a session so auditors can verify offline. */
export async function handleListReceiptKeys(_req: Request, res: Response) {
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json(leaseService.listReceiptPublicKeys());
}

export async function handleVerifyRevocationReceipt(req: Request, res: Response) {
  const body = z.object({ document: z.record(z.unknown()) }).parse(req.body ?? {});
  res.json(await leaseService.checkRevocationReceipt(getRequiredPrincipal(req), body.document));
}

export async function handleListRevocationDrills(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const targetId = z.string().uuid().parse(req.params.targetId);
  res.json(await drills.listRevocationDrills(getRequiredPrincipal(req), projectId, targetId));
}

export async function handleUpdateDrillSettings(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const targetId = z.string().uuid().parse(req.params.targetId);
  const input = UpdateDrillSettingsSchema.parse(req.body);
  res.json(await drills.updateDrillSettings(getRequiredPrincipal(req), projectId, targetId, input));
}

export async function handleRunRevocationDrill(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const targetId = z.string().uuid().parse(req.params.targetId);
  res.status(201).json(await drills.runRevocationDrillNow(getRequiredPrincipal(req), projectId, targetId));
}
