import http from "node:http";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AegisApiClient,
  runWithEphemeralLease,
} from "@aegislease/cli";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";
import { approveFixtureHttpDestination } from "./fixtures/http-egress";

const app = createApp();

describe("Phase 4 — Scoped API Proxy (Redis Lua), Zero-Login SQL Sandbox & In-Memory CLI", () => {
  const runSuffix = Date.now().toString(36);
  let apiServer: http.Server;
  let apiBaseUrl = "";

  let mockUpstreamServer: http.Server;
  let mockUpstreamUrl = "";
  let lastUpstreamAuthHeader = "";

  let ownerToken = "";
  let cliPatToken = "";
  let orgId = "";
  let projectId = "";

  beforeAll(async () => {
    // 1. Start AegisLease API on an ephemeral local port
    await new Promise<void>((resolve) => {
      apiServer = app.listen(0, () => {
        const addr = apiServer.address();
        if (addr && typeof addr === "object") {
          apiBaseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    // 2. Start a mock upstream third-party API (simulating OpenAI / Stripe)
    await new Promise<void>((resolve) => {
      mockUpstreamServer = http.createServer((req, res) => {
        lastUpstreamAuthHeader = String(req.headers.authorization ?? "");
        if (lastUpstreamAuthHeader !== "Bearer sk_live_real_upstream_key_999") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_upstream_api_key" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            upstreamPath: req.url,
            model: "gpt-mock-1",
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

    // 3. Provision tenant, upgrade to SHIELD, store secret & DB target, and create CLI PAT
    const reg = await request(app)
      .post("/api/auth/register")
      .send({
        email: `phase4-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Phase 4 Builder",
        organizationName: `Phase4Org-${runSuffix}`,
      })
      .expect(201);

    ownerToken = reg.body.accessToken;
    orgId = reg.body.organization.id;

    await prisma.organization.update({
      where: { id: orgId },
      data: { planTier: "SHIELD" },
    });

    const proj = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        organizationId: orgId,
        name: `ai-backend-${runSuffix}`,
      })
      .expect(201);
    projectId = proj.body.id;
    approveFixtureHttpDestination(projectId, mockUpstreamUrl, { kind: "proxy", environment: "dev" });

    await request(app)
      .post("/api/secrets")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        key: "OPENAI_API_KEY",
        value: "sk_live_real_upstream_key_999",
      })
      .expect(201);

    await request(app)
      .post(`/api/projects/${projectId}/db-targets`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        name: "dev-postgres",
        environment: "dev",
        adminConnectionUrl: env.SANDBOX_TARGET_DATABASE_URL,
      })
      .expect(201);

    const pat = await request(app)
      .post(`/api/orgs/${orgId}/tokens`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ name: "ci-runner-cli", expiresInDays: 30 })
      .expect(201);
    cliPatToken = pat.body.rawToken;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    await new Promise<void>((resolve) =>
      mockUpstreamServer.close(() => resolve())
    );
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("enforces exact Redis Lua request quotas under 12 concurrent proxy calls without exposing the real API key, and honors Kill Switch", async () => {
    const proxyRes = await request(app)
      .post("/api/leases/scoped-proxy")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        secretKey: "OPENAI_API_KEY",
        upstreamBaseUrl: mockUpstreamUrl,
        headerName: "Authorization",
        headerPrefix: "Bearer ",
        maxRequests: 4,
        ttlSeconds: 300,
      })
      .expect(201);

    const proxyToken: string = proxyRes.body.proxy.proxyToken;
    expect(proxyToken.startsWith("lse_pxy_")).toBe(true);
    expect(JSON.stringify(proxyRes.body)).not.toContain(
      "sk_live_real_upstream_key_999"
    );

    // Fire 12 concurrent requests against a 4-request quota -> Lua guarantees strictly 4 pass & 8 get 429!
    const responses = await Promise.all(
      Array.from({ length: 12 }, () =>
        request(app)
          .post(`/api/proxy/${proxyToken}/v1/chat/completions?stream=false`)
          .send({ prompt: "hello" })
      )
    );

    const okResponses = responses.filter((r) => r.status === 200);
    const exhaustedResponses = responses.filter((r) => r.status === 429);

    expect(okResponses).toHaveLength(4);
    expect(exhaustedResponses).toHaveLength(8);
    expect(lastUpstreamAuthHeader).toBe("Bearer sk_live_real_upstream_key_999");
    expect(okResponses[0]?.body.upstreamPath).toBe(
      "/v1/chat/completions?stream=false"
    );

    // Issue a second proxy lease and prove Emergency Kill Switch blocks it immediately
    const secondProxy = await request(app)
      .post("/api/leases/scoped-proxy")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        secretKey: "OPENAI_API_KEY",
        upstreamBaseUrl: mockUpstreamUrl,
        maxRequests: 50,
        ttlSeconds: 300,
      })
      .expect(201);

    const token2: string = secondProxy.body.proxy.proxyToken;
    await request(app).get(`/api/proxy/${token2}/v1/models`).expect(200);

    await request(app)
      .post(`/api/projects/${projectId}/kill-switch`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ reason: "revoke_compromised_proxy_token" })
      .expect(200);

    const blocked = await request(app)
      .get(`/api/proxy/${token2}/v1/models`)
      .expect(403);
    expect(blocked.body.error).toBe("LEASE_REVOKED");
  });

  it("powers the zero-login Recruiter SQL Sandbox (SELECT allowed, DELETE blocked, Kill Switch terminates role)", async () => {
    const sbLease = await request(app)
      .post("/api/sandbox/lease")
      .send({ ttlSeconds: 45 })
      .expect(201);

    expect(sbLease.body.username).toMatch(/^lease_[a-z0-9]{12}$/);

    // 1. SELECT succeeds against seeded customers table
    const selectRes = await request(app)
      .post("/api/sandbox/query")
      .send({
        leaseId: sbLease.body.leaseId,
        username: sbLease.body.username,
        password: sbLease.body.password,
        sql: "SELECT company_name, plan_tier, mrr_usd FROM customers ORDER BY mrr_usd DESC;",
      })
      .expect(200);

    expect(selectRes.body.allowed).toBe(true);
    expect(selectRes.body.rows.length).toBeGreaterThanOrEqual(4);

    // 2. DELETE is blocked by PostgreSQL READ_ONLY role grants
    const deleteRes = await request(app)
      .post("/api/sandbox/query")
      .send({
        leaseId: sbLease.body.leaseId,
        username: sbLease.body.username,
        password: sbLease.body.password,
        sql: "DELETE FROM customers WHERE id = 1;",
      })
      .expect(200);

    expect(deleteRes.body.allowed).toBe(false);
    expect(deleteRes.body.message).toMatch(/permission denied/i);

    // 3. Emergency Kill Switch revokes the sandbox role immediately
    await request(app)
      .post(`/api/sandbox/leases/${sbLease.body.leaseId}/kill`)
      .expect(200);

    const afterKill = await request(app)
      .post("/api/sandbox/query")
      .send({
        leaseId: sbLease.body.leaseId,
        username: sbLease.body.username,
        password: sbLease.body.password,
        sql: "SELECT 1;",
      })
      .expect(200);

    expect(afterKill.body.allowed).toBe(false);

    // 4. Sandbox audit chain remains mathematically intact
    const sbAudit = await request(app).get("/api/sandbox/audit").expect(200);
    expect(sbAudit.body.chainIntegrity.valid).toBe(true);
  });

  it("injects secrets and dynamic Postgres DATABASE_URL into child-process RAM via @aegislease/cli and auto-revokes on exit", async () => {
    const cliClient = new AegisApiClient({
      apiUrl: apiBaseUrl,
      apiToken: cliPatToken,
    });

    const runResult = await runWithEphemeralLease({
      client: cliClient,
      projectId,
      environment: "dev",
      ttlSeconds: 300,
      includeDynamicDb: true,
      dbScope: "READ_ONLY",
      command: process.execPath,
      args: [
        "-e",
        "console.log(JSON.stringify({ key: process.env.OPENAI_API_KEY, dbUrl: process.env.DATABASE_URL, active: process.env.AEGIS_LEASE_ACTIVE }))",
      ],
      captureStdout: true,
    });

    expect(runResult.exitCode).toBe(0);
    expect(runResult.acquiredLeaseIds).toHaveLength(2);
    expect(runResult.revokedLeaseIds).toHaveLength(2);

    const childOutput = JSON.parse(runResult.stdout.trim()) as {
      key: string;
      dbUrl: string;
      active: string;
    };

    expect(childOutput.key).toBe("sk_live_real_upstream_key_999");
    expect(childOutput.active).toBe("1");
    expect(childOutput.dbUrl).toContain("lease_");

    // Verify both leases were automatically marked REVOKED in Vault DB on process exit
    const dbLeases = await prisma.lease.findMany({
      where: { id: { in: runResult.acquiredLeaseIds } },
    });
    expect(dbLeases.every((l) => l.status === "REVOKED")).toBe(true);

    // Verify the leased PostgreSQL role was dropped on exit and can no longer connect
    const deadPg = new Client({ connectionString: childOutput.dbUrl });
    await expect(deadPg.connect()).rejects.toThrow();
    await deadPg.end().catch(() => undefined);
  });
});
