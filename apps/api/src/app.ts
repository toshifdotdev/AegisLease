import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import express from "express";
import { env } from "./config/env";
import {
  createRedisRateLimiter,
  rateLimitProfiles,
} from "./middlewares/rate-limiter";
import {
  attachRequestId,
  securityHeaders,
} from "./middlewares/security-headers";
import { errorHandler } from "./middlewares/error-handler";
import { metricsEndpoint, metricsRecorder } from "./middlewares/metrics";
import { auditRouter } from "./modules/audit/audit.routes";
import { authRouter } from "./modules/auth/auth.routes";
import {
  billingRouter,
  billingWebhookRouter,
} from "./modules/billing/billing.routes";
import { burnRouter } from "./modules/burn/burn.routes";
import { canaryRouter } from "./modules/canary/canary.routes";
import { connectorAgentRouter, connectorRouter } from "./modules/connectors/connector.routes";
import { jitRouter } from "./modules/jit/jit.routes";
import { inboxRouter } from "./modules/inbox/inbox.routes";
import { leaseRouter } from "./modules/leases/lease.routes";
import { proxyRouter } from "./modules/proxy/proxy.routes";
import { sandboxRouter } from "./modules/sandbox/sandbox.routes";
import { mcpRouter } from "./modules/mcp/mcp.routes";
import { orgsRouter } from "./modules/orgs/orgs.routes";
import { agentsRouter } from "./modules/agents/agents.routes";
import { samlRouter, scimTokenRouter } from "./modules/saml/saml.routes";
import { scimV2Router } from "./modules/scim/scim.routes";
import { vaultRouter } from "./modules/vault/vault.routes";
import { webhookRouter } from "./modules/webhooks/webhook.routes";

let cachedOpenApiSpec: Buffer | null = null;

/**
 * Loads docs/openapi.json once (dev via tsx, compiled dist, and the Docker
 * image all resolve the repo-root docs folder differently).
 */
function loadOpenApiSpec(): Buffer | null {
  if (cachedOpenApiSpec) {
    return cachedOpenApiSpec;
  }

  const candidates = [
    path.resolve(process.cwd(), "docs", "openapi.json"),
    path.resolve(__dirname, "../../../docs/openapi.json"),
    path.resolve(__dirname, "../../../../docs/openapi.json"),
  ];
  for (const candidate of candidates) {
    try {
      cachedOpenApiSpec = fs.readFileSync(candidate);
      return cachedOpenApiSpec;
    } catch {
      // Try the next candidate layout.
    }
  }
  return null;
}

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  // Reverse proxies in front of the API: 1 behind a load balancer, 2 behind CloudFront and
  // a load balancer. The client IP keys rate limits, so too few hops puts every visitor
  // behind the CDN's address, and too many trusts a forged X-Forwarded-For.
  const proxyHops = Number.parseInt(process.env.TRUST_PROXY ?? (process.env.NODE_ENV === "production" ? "1" : "0"), 10);
  if (proxyHops > 0) {
    app.set("trust proxy", proxyHops);
  }
  app.use(attachRequestId);
  app.use(securityHeaders);
  // Prometheus scrape endpoint (network-level protection recommended) and
  // per-request counters/histograms keyed by route template.
  app.get("/metrics", metricsEndpoint);
  app.use(metricsRecorder);
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    })
  );
  // Raw-body Dodo Payments webhook must run BEFORE express.json() parses the stream.
  app.use("/api", billingWebhookRouter);
  // Connector requests are signed over their exact bytes, so they also skip express.json().
  app.use("/api/connector", connectorAgentRouter);
  app.use(express.json({ limit: "256kb" }));

  // Per-IP sliding-window Redis Lua rate limiters for the brute-forceable and
  // unauthenticated surfaces. Defaults (120 req/min) are high enough that the
  // vitest concurrency suites (15 simultaneous burn consumes / proxy calls)
  // never false-positive; override via AEGIS_RATE_LIMIT_*_MAX env vars.
  const authRateLimiter = createRedisRateLimiter(rateLimitProfiles.auth);
  const burnRateLimiter = createRedisRateLimiter(rateLimitProfiles.burn);
  const sandboxRateLimiter = createRedisRateLimiter(rateLimitProfiles.sandbox);
  app.use("/api/auth/login", authRateLimiter);
  app.use("/api/auth/register", authRateLimiter);
  app.use("/api/auth/forgot-password", authRateLimiter);
  // Re-authentication checks a password or 2FA code before destructive actions.
  app.post("/api/auth/2fa/disable", authRateLimiter);
  app.post("/api/auth/2fa/sso", authRateLimiter);
  app.delete("/api/auth/me", authRateLimiter);
  app.delete("/api/orgs/:orgId", authRateLimiter);
  app.use("/api/sandbox", sandboxRateLimiter);
  app.use("/api/burn", burnRateLimiter);

  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "aegislease-api",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/openapi.json", (_req, res) => {
    const spec = loadOpenApiSpec();
    if (!spec) {
      res.status(404).json({
        error: "OPENAPI_SPEC_NOT_FOUND",
        message: "docs/openapi.json is not deployed alongside the API",
      });
      return;
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.send(spec);
  });

  app.use("/api", canaryRouter);
  app.use("/api", authRouter);
  app.use("/api", orgsRouter);
  app.use("/api", billingRouter);
  app.use("/api", burnRouter);
  app.use("/api", sandboxRouter);
  app.use("/api", mcpRouter);
  app.use("/api", agentsRouter);
  app.use("/api", samlRouter);
  app.use("/api", scimTokenRouter);
  app.use("/scim/v2", scimV2Router);
  app.use("/api", proxyRouter);
  app.use("/api", auditRouter);
  app.use("/api", webhookRouter);
  app.use("/api", jitRouter);
  app.use("/api", inboxRouter);
  app.use("/api", vaultRouter);
  app.use("/api", connectorRouter);
  app.use("/api", leaseRouter);

  app.use(errorHandler);
  return app;
}
