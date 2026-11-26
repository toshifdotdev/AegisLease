import { Router } from "express";
import {
  CreateLeaseSchema,
  CreateProjectSchema,
  RegisterDatabaseTargetSchema,
} from "@aegislease/shared";
import { z } from "zod";
import { asyncHandler } from "../../utils/async-handler";
import { getRequiredPrincipal, requireAuth } from "../auth/auth.middleware";
import {
  createProject,
  issueDynamicPostgresLease,
  listProjectLeases,
  registerDatabaseTarget,
  revokeSingleLeaseByUser,
  triggerProjectKillSwitch,
} from "./lease.service";

export const leaseRouter = Router();

leaseRouter.use(requireAuth);

leaseRouter.post(
  "/projects",
  asyncHandler(async (req, res) => {
    const input = CreateProjectSchema.parse(req.body);
    const project = await createProject(getRequiredPrincipal(req), input);
    res.status(201).json(project);
  })
);

leaseRouter.post(
  "/projects/:projectId/db-targets",
  asyncHandler(async (req, res) => {
    const projectId = z.string().uuid().parse(req.params.projectId);
    const input = RegisterDatabaseTargetSchema.parse({
      ...req.body,
      projectId,
    });
    const target = await registerDatabaseTarget(
      getRequiredPrincipal(req),
      input
    );
    res.status(201).json(target);
  })
);

leaseRouter.post(
  "/leases",
  asyncHandler(async (req, res) => {
    const input = CreateLeaseSchema.parse(req.body);
    const issued = await issueDynamicPostgresLease(
      getRequiredPrincipal(req),
      input
    );
    res.status(201).json(issued);
  })
);

leaseRouter.get(
  "/projects/:projectId/leases",
  asyncHandler(async (req, res) => {
    const projectId = z.string().uuid().parse(req.params.projectId);
    const leases = await listProjectLeases(
      getRequiredPrincipal(req),
      projectId
    );
    res.json({ leases });
  })
);

leaseRouter.post(
  "/leases/:leaseId/revoke",
  asyncHandler(async (req, res) => {
    const leaseId = z.string().uuid().parse(req.params.leaseId);
    const body = z
      .object({ reason: z.string().trim().min(1).max(120).optional() })
      .parse(req.body ?? {});
    const result = await revokeSingleLeaseByUser(
      getRequiredPrincipal(req),
      leaseId,
      body.reason ?? "manual_revoke"
    );
    res.json(result);
  })
);

leaseRouter.post(
  "/projects/:projectId/kill-switch",
  asyncHandler(async (req, res) => {
    const projectId = z.string().uuid().parse(req.params.projectId);
    const body = z
      .object({ reason: z.string().trim().min(1).max(120).optional() })
      .parse(req.body ?? {});
    const result = await triggerProjectKillSwitch(
      getRequiredPrincipal(req),
      projectId,
      body.reason ?? "emergency_kill_switch"
    );
    res.json(result);
  })
);
