import type { Request, Response } from "express";
import {
  CreateLeaseSchema,
  CreateProjectSchema,
  RegisterDatabaseTargetSchema,
  RenewLeaseSchema,
  LeaseStatusSchema,
} from "@aegislease/shared";
import { z } from "zod";
import { parseListPagination, buildPagination } from "../../utils/pagination";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import * as leaseService from "./lease.service";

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
  const input = RegisterDatabaseTargetSchema.parse({
    ...req.body,
    projectId,
  });
  const target = await leaseService.registerDatabaseTarget(
    getRequiredPrincipal(req),
    input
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
  res.json(result);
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
