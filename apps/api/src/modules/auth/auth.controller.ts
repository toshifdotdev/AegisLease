import type { Request, Response } from "express";
import {
  AddOrgMemberSchema,
  CreateApiTokenSchema,
  CreateOrganizationSchema,
  CreateServiceTokenSchema,
  LoginUserSchema,
  RegisterUserSchema,
} from "@aegislease/shared";
import { z } from "zod";
import { getRequiredPrincipal } from "./auth.middleware";
import * as authService from "./auth.service";

export async function handleRegisterUser(req: Request, res: Response) {
  const input = RegisterUserSchema.parse(req.body);
  const result = await authService.registerUser(input);
  res.status(201).json(result);
}

export async function handleLoginUser(req: Request, res: Response) {
  const input = LoginUserSchema.parse(req.body);
  const result = await authService.loginUser(input);
  res.json(result);
}

export async function handleRefreshToken(req: Request, res: Response) {
  const { refreshToken } = z
    .object({ refreshToken: z.string().min(10) })
    .parse(req.body);
  const tokens = await authService.rotateRefreshToken(refreshToken);
  res.json(tokens);
}

export async function handleGetCurrentUser(req: Request, res: Response) {
  const profile = await authService.getCurrentUserProfile(
    getRequiredPrincipal(req)
  );
  res.json(profile);
}

export async function handleCreateOrganization(req: Request, res: Response) {
  const input = CreateOrganizationSchema.parse(req.body);
  const org = await authService.createOrganization(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(org);
}

export async function handleAddOrganizationMember(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const input = AddOrgMemberSchema.parse(req.body);
  const member = await authService.addOrganizationMember(
    getRequiredPrincipal(req),
    orgId,
    input
  );
  res.status(201).json(member);
}

export async function handleCreateCliApiToken(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const input = CreateApiTokenSchema.parse(req.body);
  const token = await authService.createCliApiToken(
    getRequiredPrincipal(req),
    orgId,
    input
  );
  res.status(201).json(token);
}

export async function handleRevokeCliApiToken(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const tokenId = z.string().uuid().parse(req.params.tokenId);
  const result = await authService.revokeCliApiToken(
    getRequiredPrincipal(req),
    orgId,
    tokenId
  );
  res.json(result);
}

export async function handleCreateServiceToken(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const input = CreateServiceTokenSchema.parse({
    ...req.body,
    projectId,
  });
  const created = await authService.createEnvironmentServiceToken(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(created);
}

export async function handleListServiceTokens(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const tokens = await authService.listProjectServiceTokens(
    getRequiredPrincipal(req),
    projectId
  );
  res.json({ serviceTokens: tokens });
}

export async function handleRevokeServiceToken(req: Request, res: Response) {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const tokenId = z.string().uuid().parse(req.params.tokenId);
  const resData = await authService.revokeProjectServiceToken(
    getRequiredPrincipal(req),
    projectId,
    tokenId
  );
  res.json(resData);
}
