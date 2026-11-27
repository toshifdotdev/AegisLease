import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as proxyController from "./proxy.controller";

export const proxyRouter = Router();

proxyRouter.post(
  "/leases/scoped-proxy",
  requireAuth,
  asyncHandler(proxyController.handleIssueScopedProxyLease)
);

proxyRouter.all(
  "/proxy/:proxyToken",
  asyncHandler(proxyController.handleProxyForward)
);
proxyRouter.all(
  "/proxy/:proxyToken/*",
  asyncHandler(proxyController.handleProxyForward)
);
