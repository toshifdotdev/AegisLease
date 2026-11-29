import type { Request, Response } from "express";
import { CreateScopedProxyLeaseSchema } from "@aegislease/shared";
import { z } from "zod";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import * as proxyService from "./proxy.service";

const ProxyTokenParamSchema = z
  .string()
  .min(16)
  .max(128)
  .regex(/^lse_pxy_[A-Za-z0-9_-]+$/, "Invalid scoped proxy token format");

export async function handleIssueScopedProxyLease(req: Request, res: Response) {
  const input = CreateScopedProxyLeaseSchema.parse(req.body);
  const created = await proxyService.issueScopedProxyLease(
    getRequiredPrincipal(req),
    input
  );
  res.status(201).json(created);
}

export async function handleProxyForward(req: Request, res: Response) {
  const rawProxyToken = ProxyTokenParamSchema.parse(req.params.proxyToken);
  const subPath = ((req.params as Record<string, string>)["0"] ?? "").replace(
    /^\/+/,
    ""
  );
  const queryIndex = req.originalUrl.indexOf("?");
  const queryString =
    queryIndex >= 0 ? req.originalUrl.slice(queryIndex + 1) : "";

  let rawBody: Buffer | undefined;
  if (req.method !== "GET" && req.method !== "HEAD" && req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) {
      rawBody = req.body;
    } else if (typeof req.body === "string") {
      rawBody = Buffer.from(req.body, "utf8");
    } else if (
      typeof req.body === "object" &&
      Object.keys(req.body).length > 0
    ) {
      rawBody = Buffer.from(JSON.stringify(req.body), "utf8");
    }
  }

  const forwarded = await proxyService.consumeAndForwardScopedProxy({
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

  // Streaming (SSE) upstream: pipe chunks to the client as they arrive.
  if (forwarded.bodyStream) {
    res.status(forwarded.status);
    const reader = forwarded.bodyStream.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
      res.end();
    } catch {
      res.end();
    }
    return;
  }

  res.status(forwarded.status).send(forwarded.bodyBuffer);
}
