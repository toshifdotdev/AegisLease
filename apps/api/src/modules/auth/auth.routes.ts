import { Router } from "express";
import {
  AddOrgMemberSchema,
  CreateApiTokenSchema,
  CreateOrganizationSchema,
  LoginUserSchema,
  RegisterUserSchema,
} from "@aegislease/shared";
import { z } from "zod";
import { asyncHandler } from "../../utils/async-handler";
import { getRequiredPrincipal, requireAuth } from "./auth.middleware";
import {
  addOrganizationMember,
  createCliApiToken,
  createOrganization,
  getCurrentUserProfile,
  loginUser,
  registerUser,
  revokeCliApiToken,
  rotateRefreshToken,
} from "./auth.service";

export const authRouter = Router();

authRouter.post(
  "/auth/register",
  asyncHandler(async (req, res) => {
    const input = RegisterUserSchema.parse(req.body);
    const result = await registerUser(input);
    res.status(201).json(result);
  })
);

authRouter.post(
  "/auth/login",
  asyncHandler(async (req, res) => {
    const input = LoginUserSchema.parse(req.body);
    const result = await loginUser(input);
    res.json(result);
  })
);

authRouter.post(
  "/auth/refresh",
  asyncHandler(async (req, res) => {
    const { refreshToken } = z
      .object({ refreshToken: z.string().min(10) })
      .parse(req.body);
    const tokens = await rotateRefreshToken(refreshToken);
    res.json(tokens);
  })
);

authRouter.get(
  "/auth/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const profile = await getCurrentUserProfile(getRequiredPrincipal(req));
    res.json(profile);
  })
);

authRouter.post(
  "/orgs",
  requireAuth,
  asyncHandler(async (req, res) => {
    const input = CreateOrganizationSchema.parse(req.body);
    const org = await createOrganization(getRequiredPrincipal(req), input);
    res.status(201).json(org);
  })
);

authRouter.post(
  "/orgs/:orgId/members",
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const input = AddOrgMemberSchema.parse(req.body);
    const member = await addOrganizationMember(
      getRequiredPrincipal(req),
      orgId,
      input
    );
    res.status(201).json(member);
  })
);

authRouter.post(
  "/orgs/:orgId/tokens",
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const input = CreateApiTokenSchema.parse(req.body);
    const token = await createCliApiToken(
      getRequiredPrincipal(req),
      orgId,
      input
    );
    res.status(201).json(token);
  })
);

authRouter.delete(
  "/orgs/:orgId/tokens/:tokenId",
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const tokenId = z.string().uuid().parse(req.params.tokenId);
    const result = await revokeCliApiToken(
      getRequiredPrincipal(req),
      orgId,
      tokenId
    );
    res.json(result);
  })
);
