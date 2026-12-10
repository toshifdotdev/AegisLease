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

// Preferred: the token travels in the X-Aegis-Proxy-Token header and the whole
// path goes upstream. Deprecated: /proxy/<token>/<path>, which leaves the token
// in load-balancer and ingress access logs.
proxyRouter.all(["/proxy", "/proxy/*"], asyncHandler(proxyController.handleProxyForward));
