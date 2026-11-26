import { Router, type Request, type Response } from "express";
import { CreateScopedProxyLeaseSchema } from "@aegislease/shared";
import { z } from "zod";
import { asyncHandler } from "../../utils/async-handler";
import { getRequiredPrincipal, requireAuth } from "../auth/auth.middleware";
import {
  consumeAndForwardScopedProxy,
  issueScopedProxyLease,
} from "./proxy.service";

export const proxyRouter = Router();

const ProxyTokenParamSchema = z
  .string()
  .min(16)
  .max(128)
  .regex(/^lse_pxy_[A-Za-z0-9_-]+$/, "Invalid scoped proxy token format");

proxyRouter.post(
  "/leases/scoped-proxy",
  requireAuth,
  asyncHandler(async (req, res) => {
    const input = CreateScopedProxyLeaseSchema.parse(req.body);
    const created = await issueScopedProxyLease(
      getRequiredPrincipal(req),
      input
    );
    res.status(201).json(created);
  })
);

async function handleProxyForward(req: Request, res: Response) {
  const rawProxyToken = ProxyTokenParamSchema.parse(req.params.proxyToken);
  const subPath = ((req.params as Record<string, string>)["0"] ?? "").replace(
    /^\/+/,
    ""
  );
  const queryIndex = req.originalUrl.indexOf("?");
  const queryString = queryIndex >= 0 ? req.originalUrl.slice(queryIndex + 1) : "";

  let rawBody: Buffer | undefined;
  if (req.method !== "GET" && req.method !== "HEAD" && req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) {
      rawBody = req.body;
    } else if (typeof req.body === "string") {
      rawBody = Buffer.from(req.body, "utf8");
    } else if (typeof req.body === "object" && Object.keys(req.body).length > 0) {
      rawBody = Buffer.from(JSON.stringify(req.body), "utf8");
    }
  }

  const forwarded = await consumeAndForwardScopedProxy({
    rawProxyToken,
    subPath,
    queryString,
    method: req.method,
    incomingHeaders: req.headers,
    rawBody,
  });

  for (const [key, val] of Object.entries(forwarded.headers)) {
    res.setHeader(key, val);
  }
  res.status(forwarded.status).send(forwarded.bodyBuffer);
}

proxyRouter.all("/proxy/:proxyToken", asyncHandler(handleProxyForward));
proxyRouter.all("/proxy/:proxyToken/*", asyncHandler(handleProxyForward));
