import http from "node:http";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AegisApiClient, runWithEphemeralLease } from "@aegislease/cli";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { reapOrRevokeLease } from "../src/modules/leases/lease.service";
import {
  leaseReaperQueue,
  reapMissedHeartbeatLeases,
} from "../src/modules/reaper/reaper.queue";
import { signWebhookPayload } from "../src/modules/webhooks/webhook.service";
import { approveFixtureHttpDestination } from "./fixtures/http-egress";

const app = createApp();

describe("Phase 5 — Competitor Parity Suite & Category-Defining Zero-Trust Moat Features", () => {
  const runSuffix = Date.now().toString(36);

  let apiServer: http.Server;
  let apiBaseUrl = "";

  let mockUpstreamServer: http.Server;
  let mockUpstreamUrl = "";

  let webhookReceiverServer: http.Server;
  let webhookReceiverUrl = "";
  const receivedWebhooks: Array<{
    event: string;
    signature: string;
    rawBody: string;
  }> = [];

  let ownerToken = "";
  let devToken = "";
  let cliPatToken = "";
  let orgId = "";
  let projectId = "";

  beforeAll(async () => {
    // 1. Start AegisLease API server on ephemeral local port (needed for CLI & Canary trap URLs)
    await new Promise<void>((resolve) => {
      apiServer = app.listen(0, () => {
        const addr = apiServer.address();
        if (addr && typeof addr === "object") {
          apiBaseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    // 2. Start Mock Upstream AI Provider (for Policy-Aware Proxy Firewall)
    await new Promise<void>((resolve) => {
      mockUpstreamServer = http.createServer((req, res) => {
        if (req.headers.authorization !== "Bearer sk_live_phase5_secret_98765") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "unauthorized_upstream" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            method: req.method,
            path: req.url,
          })
        );
      });
      mockUpstreamServer.listen(0, "127.0.0.1", () => {
        const addr = mockUpstreamServer.address();
        if (addr && typeof addr === "object") {
          mockUpstreamUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    // 3. Start Local Webhook Receiver (for HMAC-SHA256 Signed Outbound Webhooks)
    await new Promise<void>((resolve) => {
      webhookReceiverServer = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          receivedWebhooks.push({
            event: String(req.headers["x-aegis-event"] ?? ""),
            signature: String(req.headers["x-aegis-signature"] ?? ""),
            rawBody: Buffer.concat(chunks).toString("utf8"),
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ received: true }));
        });
      });
      webhookReceiverServer.listen(0, "127.0.0.1", () => {
        const addr = webhookReceiverServer.address();
        if (addr && typeof addr === "object") {
          webhookReceiverUrl = `http://127.0.0.1:${addr.port}/webhook`;
        }
        resolve();
      });
    });

    // 4. Register Owner + Developer accounts, upgrade org to SHIELD, create project + DB target
    const ownerReg = await request(app)
      .post("/api/auth/register")
      .send({
        email: `phase5-owner-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Phase 5 Owner",
        organizationName: `Phase5Org-${runSuffix}`,
      })
      .expect(201);

    ownerToken = ownerReg.body.accessToken;
    orgId = ownerReg.body.organization.id;

    const devReg = await request(app)
      .post("/api/auth/register")
      .send({
        email: `phase5-dev-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Phase 5 Developer",
      })
      .expect(201);
    devToken = devReg.body.accessToken;

    await prisma.organization.update({
      where: { id: orgId },
      data: { planTier: "SHIELD" },
    });

    await request(app)
      .post(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        email: `phase5-dev-${runSuffix}@aegislease.dev`,
        role: "DEVELOPER",
      })
      .expect(201);

    const projRes = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        organizationId: orgId,
        name: `zero-trust-suite-${runSuffix}`,
      })
      .expect(201);
    projectId = projRes.body.id;
    approveFixtureHttpDestination(projectId, mockUpstreamUrl, { kind: "proxy", environment: "dev" });
    approveFixtureHttpDestination(projectId, webhookReceiverUrl, { kind: "webhook" });

    await request(app)
      .post(`/api/projects/${projectId}/db-targets`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        name: "primary-pg",
        environment: "dev",
        adminConnectionUrl: env.SANDBOX_TARGET_DATABASE_URL,
      })
      .expect(201);

    await request(app).post(`/api/projects/${projectId}/db-targets`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ name: "prod-pg", environment: "prod", adminConnectionUrl: env.SANDBOX_TARGET_DATABASE_URL })
      .expect(201);

    const patRes = await request(app)
      .post(`/api/orgs/${orgId}/tokens`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ name: "phase5-cli", expiresInDays: 30 })
      .expect(201);
    cliPatToken = patRes.body.rawToken;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    await new Promise<void>((resolve) =>
      mockUpstreamServer.close(() => resolve())
    );
    await new Promise<void>((resolve) =>
      webhookReceiverServer.close(() => resolve())
    );
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("supports bulk .env import/export, ${VAR} interpolation with cycle detection, drift matrix, personal overrides, and secret deletion", async () => {
    const rawDotenv = [
      "# Core microservice config",
      "API_HOST=api.aegis.internal",
      'API_PORT="8443"',
      'SERVICE_BASE_URL="https://${API_HOST}:${API_PORT}/v1"',
      "OPENAI_API_KEY=sk_live_phase5_secret_98765",
    ].join("\n");

    const importRes = await request(app)
      .post("/api/secrets/bulk-import")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "dev",
        dotenvContent: rawDotenv,
        overwrite: true,
      })
      .expect(201);

    expect(importRes.body.createdCount).toBe(4);

    // Export resolves ${API_HOST} and ${API_PORT} automatically
    const exportRes = await request(app)
      .get(`/api/projects/${projectId}/environments/dev/export?format=dotenv`)
      .set("Authorization", `Bearer ${devToken}`)
      .expect(200);

    expect(exportRes.body.secrets.SERVICE_BASE_URL).toBe(
      "https://api.aegis.internal:8443/v1"
    );
    expect(exportRes.body.dotenv).toContain(
      "SERVICE_BASE_URL=https://api.aegis.internal:8443/v1"
    );

    // The export decrypted the whole environment, so it is in the audit chain.
    const exportAudit = await prisma.auditLog.findFirst({
      where: { projectId, action: "SECRETS_EXPORTED" },
      orderBy: { sequence: "desc" },
    });
    expect(exportAudit?.actor).toBe(`phase5-dev-${runSuffix}@aegislease.dev`);
    expect(exportAudit?.metadata).toMatchObject({ environment: "dev", format: "dotenv", secretCount: 4 });

    // Circular ${VAR} interpolation in staging is caught cleanly, then deleted
    const loopA = await request(app)
      .post("/api/secrets")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "staging",
        key: "LOOP_A",
        value: "${LOOP_B}",
      })
      .expect(201);

    const loopB = await request(app)
      .post("/api/secrets")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "staging",
        key: "LOOP_B",
        value: "${LOOP_A}",
      })
      .expect(201);

    const cycleErr = await request(app)
      .get(`/api/projects/${projectId}/environments/staging/export`)
      .set("Authorization", `Bearer ${devToken}`)
      .expect(400);
    expect(cycleErr.body.error).toBe("CIRCULAR_SECRET_REFERENCE");

    await request(app)
      .delete(`/api/secrets/${loopA.body.id}`)
      .set("Authorization", `Bearer ${devToken}`)
      .expect(200);
    await request(app)
      .delete(`/api/secrets/${loopB.body.id}`)
      .set("Authorization", `Bearer ${devToken}`)
      .expect(200);

    // Cross-Environment Drift Matrix shows 4 keys in dev missing in staging & prod without exposing values
    const compareRes = await request(app)
      .get(`/api/projects/${projectId}/secrets/compare`)
      .set("Authorization", `Bearer ${devToken}`)
      .expect(200);

    expect(compareRes.body.totalUniqueKeys).toBe(4);
    expect(compareRes.body.driftCount).toBe(4);
    expect(compareRes.body.missingByEnvironment.prod).toContain(
      "OPENAI_API_KEY"
    );
    const openaiRow = compareRes.body.matrix.find((r: { key: string }) => r.key === "OPENAI_API_KEY");
    expect(openaiRow.dev).toMatchObject({ exists: true, version: 1 });
    expect(Date.parse(openaiRow.dev.updatedAt)).not.toBeNaN();
    expect(openaiRow.prod).toEqual({ exists: false });
    expect(JSON.stringify(compareRes.body)).not.toContain(
      "sk_live_phase5_secret_98765"
    );

    // Personal Developer Override isolates local dev overrides per user
    await request(app)
      .post("/api/secrets/personal-overrides")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "dev",
        key: "API_HOST",
        value: "127.0.0.1",
      })
      .expect(201);

    const devBundle = await request(app)
      .post("/api/leases/env-bundle")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ projectId, environment: "dev", ttlSeconds: 300 })
      .expect(201);

    const ownerBundle = await request(app)
      .post("/api/leases/env-bundle")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ projectId, environment: "dev", ttlSeconds: 300 })
      .expect(201);

    expect(devBundle.body.secrets.SERVICE_BASE_URL).toBe(
      "https://127.0.0.1:8443/v1"
    );
    expect(ownerBundle.body.secrets.SERVICE_BASE_URL).toBe(
      "https://api.aegis.internal:8443/v1"
    );
  });

  it("enforces strict environment & read-only boundaries on CI/CD Service Tokens (agl_st_...)", async () => {
    const stRes = await request(app)
      .post(`/api/projects/${projectId}/service-tokens`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        name: "github-actions-dev-runner",
        environment: "dev",
        allowDynamicDb: false,
        expiresInDays: 30,
      })
      .expect(201);

    const rawServiceToken: string = stRes.body.rawToken;
    expect(rawServiceToken.startsWith("agl_st_")).toBe(true);

    // 1. Allowed to read locked dev environment bundle
    const allowedBundle = await request(app)
      .post("/api/leases/env-bundle")
      .set("x-api-key", rawServiceToken)
      .send({ projectId, environment: "dev", ttlSeconds: 120 })
      .expect(201);
    expect(allowedBundle.body.secrets.OPENAI_API_KEY).toBe(
      "sk_live_phase5_secret_98765"
    );

    // 2. Blocked from reading prod environment
    const prodBlocked = await request(app)
      .post("/api/leases/env-bundle")
      .set("x-api-key", rawServiceToken)
      .send({ projectId, environment: "prod", ttlSeconds: 120 })
      .expect(403);
    expect(prodBlocked.body.error).toBe("FORBIDDEN_SERVICE_TOKEN_SCOPE");

    // 3. Blocked from mutating secrets even in its own dev environment
    const mutateBlocked = await request(app)
      .post("/api/secrets")
      .set("x-api-key", rawServiceToken)
      .send({
        projectId,
        environment: "dev",
        key: "ROGUE_WRITE",
        value: "nope",
      })
      .expect(403);
    expect(mutateBlocked.body.error).toBe("FORBIDDEN_SERVICE_TOKEN_SCOPE");

    // 4. Blocked from provisioning dynamic DB roles when allowDynamicDb is false
    await request(app)
      .post("/api/leases")
      .set("x-api-key", rawServiceToken)
      .send({
        projectId,
        environment: "dev",
        scope: "READ_ONLY",
        ttlSeconds: 120,
      })
      .expect(403);
  });

  it("delivers HMAC-SHA256 signed outbound webhooks on secret rotation and verifies signature integrity", async () => {
    const hookRes = await request(app)
      .post(`/api/projects/${projectId}/webhooks`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        url: webhookReceiverUrl,
        description: "CI cache invalidator",
        events: ["SECRET_ROTATED", "CANARY_TRIGGERED", "KILL_SWITCH_TRIGGERED"],
      })
      .expect(201);

    const signingSecret: string = hookRes.body.signingSecret;
    expect(signingSecret.startsWith("whsec_")).toBe(true);

    // Trigger SECRET_ROTATED by updating API_PORT in dev
    await request(app)
      .post("/api/secrets")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "dev",
        key: "API_PORT",
        value: "9443",
      })
      .expect(201);

    // Wait briefly for async fire-and-forget webhook delivery
    await new Promise((r) => setTimeout(r, 250));

    const matchingHook = receivedWebhooks.find(
      (w) => w.event === "SECRET_ROTATED"
    );
    expect(matchingHook).toBeDefined();

    const sigMatch = matchingHook!.signature.match(/^t=(\d+),v1=([0-9a-f]+)$/);
    expect(sigMatch).not.toBeNull();

    const timestampSec = Number(sigMatch![1]);
    const expectedHeader = signWebhookPayload(
      signingSecret,
      timestampSec,
      matchingHook!.rawBody
    );
    expect(matchingHook!.signature).toBe(expectedHeader);
  });

  it("enforces HTTP method allowlists, URL path prefixes, and per-minute rate limits in the AI Proxy Redis Lua firewall", async () => {
    const proxyRes = await request(app)
      .post("/api/leases/scoped-proxy")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "dev",
        secretKey: "OPENAI_API_KEY",
        upstreamBaseUrl: mockUpstreamUrl,
        allowedMethods: ["POST"],
        allowedPathPrefixes: ["/v1/chat/completions"],
        maxRequestsPerMinute: 2,
        maxRequests: 20,
        ttlSeconds: 300,
      })
      .expect(201);

    const token: string = proxyRes.body.proxy.proxyToken;

    // 1. Disallowed HTTP method (DELETE) -> 403 PROXY_METHOD_FORBIDDEN
    const badMethod = await request(app)
      .delete(`/api/proxy/${token}/v1/chat/completions`)
      .expect(403);
    expect(badMethod.body.error).toBe("PROXY_METHOD_FORBIDDEN");

    // 2. Disallowed URL path (/v1/fine_tuning/jobs) -> 403 PROXY_PATH_FORBIDDEN
    const badPath = await request(app)
      .post(`/api/proxy/${token}/v1/fine_tuning/jobs`)
      .send({})
      .expect(403);
    expect(badPath.body.error).toBe("PROXY_PATH_FORBIDDEN");

    // 3. First 2 allowed POST requests succeed
    await request(app)
      .post(`/api/proxy/${token}/v1/chat/completions`)
      .send({ prompt: "1" })
      .expect(200);
    await request(app)
      .post(`/api/proxy/${token}/v1/chat/completions`)
      .send({ prompt: "2" })
      .expect(200);

    // 4. 3rd request within the same minute -> 429 PROXY_RATE_LIMITED
    const rpmLimited = await request(app)
      .post(`/api/proxy/${token}/v1/chat/completions`)
      .send({ prompt: "3" })
      .expect(429);
    expect(rpmLimited.body.error).toBe("PROXY_RATE_LIMITED");
  });

  it("executes Just-In-Time (JIT) Break-Glass prod READ_WRITE access requests with atomic single-claim Redis GETDEL", async () => {
    // Developer is blocked from direct prod READ_WRITE lease
    await request(app)
      .post("/api/leases")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "prod",
        scope: "READ_WRITE",
        ttlSeconds: 300,
      })
      .expect(403);

    // 1. Developer submits JIT break-glass access request
    const jitCreate = await request(app)
      .post("/api/access-requests")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "prod",
        leaseType: "POSTGRES_DYNAMIC",
        scope: "READ_WRITE",
        requestedTtlSeconds: 300,
        reason: "Emergency production hotfix backfill for ticket INC-402",
      })
      .expect(201);

    const requestId: string = jitCreate.body.id;
    expect(jitCreate.body.status).toBe("PENDING");

    // 2. Owner reviews and approves -> automatically provisions ephemeral role & stores encrypted claim
    const reviewRes = await request(app)
      .post(`/api/access-requests/${requestId}/review`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        decision: "APPROVED",
        reviewNote: "Approved for 5-minute incident mitigation window",
      })
      .expect(200);

    expect(reviewRes.body.status).toBe("APPROVED");
    expect(reviewRes.body.issuedLeaseId).toBeTruthy();

    // 3. Owner cannot steal/claim Developer's break-glass credentials
    await request(app)
      .post(`/api/access-requests/${requestId}/claim`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(403);

    // 4. Developer claims credentials once -> executes real Postgres write -> 2nd claim gets 410 Gone
    const claimRes = await request(app)
      .post(`/api/access-requests/${requestId}/claim`)
      .set("Authorization", `Bearer ${devToken}`)
      .expect(200);

    const connectionUrl: string = claimRes.body.credentials.connectionUrl;
    expect(connectionUrl).toContain("lease_");

    const pgClient = new Client({ connectionString: connectionUrl });
    await pgClient.connect();
    await pgClient.query(
      "CREATE TEMP TABLE jit_probe (val INT); INSERT INTO jit_probe VALUES (777);"
    );
    const probeRows = await pgClient.query("SELECT val FROM jit_probe;");
    expect(probeRows.rows[0]?.val).toBe(777);
    await pgClient.end();

    await request(app)
      .post(`/api/access-requests/${requestId}/claim`)
      .set("Authorization", `Bearer ${devToken}`)
      .expect(410);

    // Clean up JIT lease
    await request(app)
      .post(`/api/leases/${reviewRes.body.issuedLeaseId}/revoke`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ reason: "incident_resolved" })
      .expect(200);
  });

  it("supports live lease renewal (ALTER ROLE VALID UNTIL) and revokes silent clients via Heartbeat Dead-Man's Switch", async () => {
    const issued = await request(app)
      .post("/api/leases")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        scope: "READ_ONLY",
        ttlSeconds: 60,
        heartbeatIntervalSeconds: 5,
      })
      .expect(201);

    const leaseId: string = issued.body.lease.id;
    const initialExpiresMs = new Date(issued.body.lease.expiresAt).getTime();

    // 1. Live heartbeat updates lastHeartbeatAt
    await request(app)
      .post(`/api/leases/${leaseId}/heartbeat`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);

    // 2. Lease renewal extends Postgres VALID UNTIL & Vault expiry
    const renewed = await request(app)
      .post(`/api/leases/${leaseId}/renew`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ additionalSeconds: 120 })
      .expect(200);

    expect(new Date(renewed.body.expiresAt).getTime()).toBeGreaterThan(
      initialExpiresMs
    );

    // 3. Simulate crashed client missing > 3x heartbeat interval (25s silence on 5s heartbeat)
    await prisma.lease.update({
      where: { id: leaseId },
      data: {
        lastHeartbeatAt: new Date(Date.now() - 25_000),
      },
    });

    const reapedCount = await reapMissedHeartbeatLeases(reapOrRevokeLease);
    expect(reapedCount).toBeGreaterThanOrEqual(1);

    const afterDeadman = await prisma.lease.findUniqueOrThrow({
      where: { id: leaseId },
    });
    expect(afterDeadman.status).toBe("REVOKED");
    expect(afterDeadman.revocationReason).toBe(
      "heartbeat_missed_deadman_switch"
    );
  });

  it("triggers Canary Tripwire Honey-Secrets on external probe and auto-executes the Project Emergency Kill Switch", async () => {
    // Issue an active dynamic Postgres lease on the project
    const victimLease = await request(app)
      .post("/api/leases")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        scope: "READ_ONLY",
        ttlSeconds: 300,
      })
      .expect(201);

    // Mint a Canary Honey-Secret in dev with autoKillSwitch: true
    const canaryRes = await request(app)
      .post("/api/canaries")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        keyName: "AWS_INTERNAL_CANARY_URL",
        autoKillSwitch: true,
      })
      .expect(201);

    const canaryUrl: string = canaryRes.body.canaryUrl;
    const canaryPath = new URL(canaryUrl).pathname;

    // Attacker steals .env bundle and probes the Canary URL -> receives plausible 403 decoy
    const trapRes = await request(app)
      .get(canaryPath)
      .set("User-Agent", "curl/8.5.0 attacker-scanner")
      .expect(403);

    expect(trapRes.body.error).toBe("AccessDeniedException");

    // Active project lease was automatically killed by the Canary Tripwire!
    const killedLease = await prisma.lease.findUniqueOrThrow({
      where: { id: victimLease.body.lease.id },
    });
    expect(killedLease.status).toBe("REVOKED");
    expect(killedLease.revocationReason).toContain(
      "canary_tripwire_triggered:AWS_INTERNAL_CANARY_URL"
    );

    // SHA-256 audit chain recorded CANARY_TRIGGERED + KILL_SWITCH_TRIGGERED and remains 100% valid
    const auditVerify = await request(app)
      .get(`/api/orgs/${orgId}/audit/verify`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(auditVerify.body.valid).toBe(true);
  });

  it("automatically scrubs leaked secrets and dynamic DB passwords from child stdout/stderr in @aegislease/cli", async () => {
    const cliClient = new AegisApiClient({
      apiUrl: apiBaseUrl,
      apiToken: cliPatToken,
    });

    const runResult = await runWithEphemeralLease({
      client: cliClient,
      projectId,
      environment: "dev",
      ttlSeconds: 180,
      includeDynamicDb: true,
      dbScope: "READ_ONLY",
      redactSecrets: true,
      captureStdout: true,
      command: process.execPath,
      args: [
        "-e",
        [
          'console.log("Loaded key=" + process.env.OPENAI_API_KEY);',
          'console.error("Crash dump url=" + process.env.DATABASE_URL);',
        ].join(" "),
      ],
    });

    expect(runResult.exitCode).toBe(0);
    expect(runResult.redactedCount).toBeGreaterThanOrEqual(2);
    expect(runResult.stdout).toContain("Loaded key=[REDACTED:AEGIS]");
    expect(runResult.stderr).toContain("Crash dump url=[REDACTED:AEGIS]");
    expect(runResult.stdout).not.toContain("sk_live_phase5_secret_98765");
    expect(runResult.stderr).not.toContain("lease_");
  });
});
