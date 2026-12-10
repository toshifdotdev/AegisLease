import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../../utils/async-handler";
import { getRequiredPrincipal, requireAuth } from "../auth/auth.middleware";
import { getProjectInbox } from "./inbox.service";

export const inboxRouter = Router();

inboxRouter.get(
  "/projects/:projectId/inbox",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const projectId = z.string().uuid().parse(req.params.projectId);
    res.json(await getProjectInbox(getRequiredPrincipal(req), projectId));
  })
);
