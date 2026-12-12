import { CreateProjectSchema, DisableTwoFactorSchema } from "@aegislease/shared";
import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../utils/async-handler";
import { getRequiredPrincipal, requireAuth } from "../auth/auth.middleware";
import { imageUploadBody } from "../media/images";
import { changeProject, deleteWorkspace, leaveWorkspace } from "./lifecycle";
import * as orgsController from "./orgs.controller";

/** Workspace settings: name and logo. */
export const orgsRouter = Router();

orgsRouter.patch("/projects/:projectId", requireAuth, asyncHandler(async (req, res) => {
  const { name } = CreateProjectSchema.pick({ name: true }).parse(req.body);
  res.json(await changeProject(getRequiredPrincipal(req), z.string().uuid().parse(req.params.projectId), name));
}));
orgsRouter.delete("/projects/:projectId", requireAuth, asyncHandler(async (req, res) => {
  res.json(await changeProject(getRequiredPrincipal(req), z.string().uuid().parse(req.params.projectId)));
}));

orgsRouter.post("/orgs/:orgId/leave", requireAuth, asyncHandler(async (req, res) => {
  res.json(await leaveWorkspace(getRequiredPrincipal(req), z.string().uuid().parse(req.params.orgId)));
}));
orgsRouter.delete("/orgs/:orgId", requireAuth, asyncHandler(async (req, res) => {
  res.json(await deleteWorkspace(getRequiredPrincipal(req), z.string().uuid().parse(req.params.orgId), DisableTwoFactorSchema.parse(req.body)));
}));
orgsRouter.get("/orgs/:orgId", requireAuth, asyncHandler(orgsController.handleGetWorkspace));
orgsRouter.patch("/orgs/:orgId", requireAuth, asyncHandler(orgsController.handleRenameWorkspace));
orgsRouter.get("/orgs/:orgId/logo", requireAuth, asyncHandler(orgsController.handleGetWorkspaceLogo));
orgsRouter.put("/orgs/:orgId/logo", requireAuth, ...imageUploadBody, asyncHandler(orgsController.handleUploadWorkspaceLogo));
orgsRouter.delete("/orgs/:orgId/logo", requireAuth, asyncHandler(orgsController.handleRemoveWorkspaceLogo));

// Profile pictures: your own, and those of people you share a workspace with.
orgsRouter.get("/users/:userId/avatar", requireAuth, asyncHandler(orgsController.handleGetUserAvatar));
orgsRouter.put("/auth/me/avatar", requireAuth, ...imageUploadBody, asyncHandler(orgsController.handleUploadMyAvatar));
orgsRouter.delete("/auth/me/avatar", requireAuth, asyncHandler(orgsController.handleRemoveMyAvatar));
