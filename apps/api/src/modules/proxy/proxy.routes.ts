import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuthOrServiceToken } from "../auth/auth.middleware";
import * as proxyController from "./proxy.controller";

export const proxyRouter = Router();

proxyRouter.post(
  "/leases/scoped-proxy",
  requireAuthOrServiceToken,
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
