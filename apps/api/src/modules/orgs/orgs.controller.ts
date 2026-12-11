import type { Request, Response } from "express";
import { UpdateOrganizationSchema } from "@aegislease/shared";
import { z } from "zod";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import * as avatars from "../media/avatars.service";
import { sendStoredImage } from "../media/images";
import * as orgsService from "./orgs.service";

const orgIdOf = (req: Request) => z.string().uuid().parse(req.params.orgId);

export async function handleGetWorkspace(req: Request, res: Response) {
  res.json(await orgsService.getWorkspace(getRequiredPrincipal(req), orgIdOf(req)));
}

export async function handleRenameWorkspace(req: Request, res: Response) {
  const input = UpdateOrganizationSchema.parse(req.body);
  res.json(await orgsService.renameWorkspace(getRequiredPrincipal(req), orgIdOf(req), input));
}

export async function handleUploadWorkspaceLogo(req: Request, res: Response) {
  res.json(await orgsService.uploadWorkspaceLogo(getRequiredPrincipal(req), orgIdOf(req), req.body, req.headers["content-type"]));
}

export async function handleRemoveWorkspaceLogo(req: Request, res: Response) {
  res.json(await orgsService.removeWorkspaceLogo(getRequiredPrincipal(req), orgIdOf(req)));
}

export async function handleGetWorkspaceLogo(req: Request, res: Response) {
  sendStoredImage(res, await orgsService.readWorkspaceLogo(getRequiredPrincipal(req), orgIdOf(req)), req.query.v);
}

export async function handleGetUserAvatar(req: Request, res: Response) {
  const userId = z.string().uuid().parse(req.params.userId);
  sendStoredImage(res, await avatars.readUserAvatar(getRequiredPrincipal(req), userId), req.query.v);
}

export async function handleUploadMyAvatar(req: Request, res: Response) {
  res.json(await avatars.uploadMyAvatar(getRequiredPrincipal(req), req.body, req.headers["content-type"]));
}

export async function handleRemoveMyAvatar(req: Request, res: Response) {
  res.json(await avatars.removeMyAvatar(getRequiredPrincipal(req)));
}
