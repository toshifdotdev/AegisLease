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
  const wildcard = ((req.params as Record<string, string>)["0"] ?? "").replace(/^\/+/, "");
  const headerToken = req.get(proxyService.PROXY_TOKEN_HEADER)?.trim();
  let rawProxyToken: string;
  let subPath: string;
  if (headerToken) {
    rawProxyToken = ProxyTokenParamSchema.parse(headerToken);
    subPath = wildcard;
  } else {
    // Legacy form: the first path segment is the token.
    const [first = "", ...rest] = wildcard.split("/");
    rawProxyToken = ProxyTokenParamSchema.parse(first);
    subPath = rest.join("/");
    res.setHeader("Deprecation", "true");
    res.setHeader("Warning", `299 - "Send the proxy token in the ${proxyService.PROXY_TOKEN_HEADER} header instead of the URL path"`);
  }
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
    let finished = false;
    // A client that disconnects mid-stream cancels the upstream read, which settles its spend.
    res.on("close", () => { if (!finished) void reader.cancel().catch(() => undefined); });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
      finished = true;
      res.end();
    } catch {
      finished = true;
      await reader.cancel().catch(() => undefined);
      res.end();
    }
    return;
  }

  res.status(forwarded.status).send(forwarded.bodyBuffer);
}
