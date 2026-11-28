import type { Request, Response } from "express";
import {
  BulkImportSecretsSchema,
  CreateEnvBundleLeaseSchema,
  CreateSecretSchema,
  EnvironmentNameSchema,
  RollbackSecretSchema,
  RotateMasterKekSchema,
  UpdateEnvironmentPolicySchema,
  UpsertPersonalOverrideSchema,
} from "@aegislease/shared";
import { z } from "zod";
import { parseListPagination, buildPagination } from "../../utils/pagination";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import * as vaultService from "./vault.service";

export async function handleListOrgProjects(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const result = await vaultService.listOrganizationProjects(
    getRequiredPrincipal(req),
    orgId,
    parseListPagination(req.query)
  );
  res.json(result);
}

export async function handleUpdateEnvironmentPolicy(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const envName = EnvironmentNameSchema.parse(req.params.envName);
  const input = UpdateEnvironmentPolicySchema.parse(req.body);
  const updated = await vaultService.updateEnvironmentPolicy(
    getRequiredPrincipal(req),
    projectId,
    envName,
    input
  );
  res.json(updated);
}

export async function handleUpsertSecret(req: Request, res: Response) {
  const input = CreateSecretSchema.parse(req.body);
  const secret = await vaultService.upsertSecret(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(secret);
}

export async function handleBulkImportSecrets(req: Request, res: Response) {
  const input = BulkImportSecretsSchema.parse(req.body);
  const report = await vaultService.bulkImportSecrets(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(report);
}

export async function handleDeleteSecret(req: Request, res: Response) {
  const secretId = z.string().uuid().parse(req.params.secretId);
  const deleted = await vaultService.deleteSecret(
    getRequiredPrincipal(req),
    secretId
  );
  res.json(deleted);
}

export async function handleListEnvironmentSecrets(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const envName = EnvironmentNameSchema.parse(req.params.envName);
  const filters = z
    .object({
      search: z.string().trim().max(128).optional(),
      folder: z.string().trim().max(120).optional(),
      tag: z.string().trim().max(32).optional(),
    })
    .parse(req.query);

  const secrets = await vaultService.listEnvironmentSecretsMetadata(
    getRequiredPrincipal(req),
    projectId,
    envName,
    parseListPagination(req.query),
    filters
  );
  res.json(secrets);
}

export async function handleExportEnvironmentSecrets(
  req: Request,
  res: Response
) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const envName = EnvironmentNameSchema.parse(req.params.envName);
  const { format } = z
    .object({
      format: z.enum(["dotenv", "json"]).default("dotenv"),
    })
    .parse(req.query);
  const exported = await vaultService.exportEnvironmentSecrets(
    getRequiredPrincipal(req),
    projectId,
    envName,
    format
  );
  res.json(exported);
}

export async function handleCompareEnvironments(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const report = await vaultService.compareProjectEnvironments(
    getRequiredPrincipal(req),
    projectId
  );
  res.json(report);
}

export async function handleUpsertPersonalOverride(req: Request, res: Response) {
  const input = UpsertPersonalOverrideSchema.parse(req.body);
  const override = await vaultService.upsertPersonalSecretOverride(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(override);
}

export async function handleListPersonalOverrides(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const envName = EnvironmentNameSchema.parse(req.params.envName);
  const overrides = await vaultService.listPersonalSecretOverrides(
    getRequiredPrincipal(req),
    projectId,
    envName
  );
  res.json({ overrides });
}

export async function handleDeletePersonalOverride(req: Request, res: Response) {
  const overrideId = z.string().uuid().parse(req.params.overrideId);
  const resData = await vaultService.deletePersonalSecretOverride(
    getRequiredPrincipal(req),
    overrideId
  );
  res.json(resData);
}

export async function handleRevealSecret(req: Request, res: Response) {
  const secretId = z.string().uuid().parse(req.params.secretId);
  const { version } = z
    .object({ version: z.coerce.number().int().positive().optional() })
    .parse(req.query);
  const revealed = await vaultService.revealSecretValue(
    getRequiredPrincipal(req),
    secretId,
    version
  );
  res.json(revealed);
}

export async function handleRollbackSecret(req: Request, res: Response) {
  const secretId = z.string().uuid().parse(req.params.secretId);
  const input = RollbackSecretSchema.parse(req.body);
  const rolledBack = await vaultService.rollbackSecretVersion(
    getRequiredPrincipal(req),
    secretId,
    input
  );
  res.json(rolledBack);
}

export async function handleIssueEnvBundleLease(req: Request, res: Response) {
  const input = CreateEnvBundleLeaseSchema.parse(req.body);
  const bundleLease = await vaultService.issueStaticEnvBundleLease(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(bundleLease);
}

export async function handleRotateMasterKek(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const input = RotateMasterKekSchema.parse(req.body ?? {});
  const report = await vaultService.rotateOrganizationMasterKek(
    getRequiredPrincipal(req),
    orgId,
    input
  );
  res.json(report);
}
