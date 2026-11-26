import { Router } from "express";
import {
  CreateEnvBundleLeaseSchema,
  CreateSecretSchema,
  EnvironmentNameSchema,
  RollbackSecretSchema,
  RotateMasterKekSchema,
  UpdateEnvironmentPolicySchema,
} from "@aegislease/shared";
import { z } from "zod";
import { asyncHandler } from "../../utils/async-handler";
import { getRequiredPrincipal, requireAuth } from "../auth/auth.middleware";
import {
  issueStaticEnvBundleLease,
  listEnvironmentSecretsMetadata,
  listOrganizationProjects,
  revealSecretValue,
  rollbackSecretVersion,
  rotateOrganizationMasterKek,
  updateEnvironmentPolicy,
  upsertSecret,
} from "./vault.service";

export const vaultRouter = Router();

vaultRouter.use(requireAuth);

vaultRouter.get(
  "/orgs/:orgId/projects",
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const projects = await listOrganizationProjects(
      getRequiredPrincipal(req),
      orgId
    );
    res.json({ projects });
  })
);

vaultRouter.patch(
  "/projects/:projectId/environments/:envName",
  asyncHandler(async (req, res) => {
    const projectId = z.string().uuid().parse(req.params.projectId);
    const envName = EnvironmentNameSchema.parse(req.params.envName);
    const input = UpdateEnvironmentPolicySchema.parse(req.body);
    const updated = await updateEnvironmentPolicy(
      getRequiredPrincipal(req),
      projectId,
      envName,
      input
    );
    res.json(updated);
  })
);

vaultRouter.post(
  "/secrets",
  asyncHandler(async (req, res) => {
    const input = CreateSecretSchema.parse(req.body);
    const secret = await upsertSecret(getRequiredPrincipal(req), input);
    res.status(201).json(secret);
  })
);

vaultRouter.get(
  "/projects/:projectId/environments/:envName/secrets",
  asyncHandler(async (req, res) => {
    const projectId = z.string().uuid().parse(req.params.projectId);
    const envName = EnvironmentNameSchema.parse(req.params.envName);
    const secrets = await listEnvironmentSecretsMetadata(
      getRequiredPrincipal(req),
      projectId,
      envName
    );
    res.json({ secrets });
  })
);

vaultRouter.get(
  "/secrets/:secretId/reveal",
  asyncHandler(async (req, res) => {
    const secretId = z.string().uuid().parse(req.params.secretId);
    const { version } = z
      .object({ version: z.coerce.number().int().positive().optional() })
      .parse(req.query);
    const revealed = await revealSecretValue(
      getRequiredPrincipal(req),
      secretId,
      version
    );
    res.json(revealed);
  })
);

vaultRouter.post(
  "/secrets/:secretId/rollback",
  asyncHandler(async (req, res) => {
    const secretId = z.string().uuid().parse(req.params.secretId);
    const input = RollbackSecretSchema.parse(req.body);
    const rolledBack = await rollbackSecretVersion(
      getRequiredPrincipal(req),
      secretId,
      input
    );
    res.json(rolledBack);
  })
);

vaultRouter.post(
  "/leases/env-bundle",
  asyncHandler(async (req, res) => {
    const input = CreateEnvBundleLeaseSchema.parse(req.body);
    const bundleLease = await issueStaticEnvBundleLease(
      getRequiredPrincipal(req),
      input
    );
    res.status(201).json(bundleLease);
  })
);

vaultRouter.post(
  "/orgs/:orgId/rotate-kek",
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const input = RotateMasterKekSchema.parse(req.body ?? {});
    const report = await rotateOrganizationMasterKek(
      getRequiredPrincipal(req),
      orgId,
      input
    );
    res.json(report);
  })
);
