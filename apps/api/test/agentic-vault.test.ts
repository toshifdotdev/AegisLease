import crypto from "node:crypto";
import http from "node:http";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { AegisApiClient } from "@aegislease/sdk";
import {
  createMcpMessageHandler,
} from "@aegislease/mcp-server";
import { reapMissedHeartbeatLeases } from "../src/modules/reaper/reaper.queue";
import { reapOrRevokeLease } from "../src/modules/leases/lease.service";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";
import { approveFixtureHttpDestination } from "./fixtures/http-egress";

const app = createApp();

describe("Agentic vault — MCP server, verified rotation, dead-man proxies, usage, honey burns", () => {
  const runSuffix = Date.now().toString(36);
  let server: http.Server;
  let ownerToken = "";
  let ownerPat = "";
  let orgId = "";
  let projectId = "";

  let mockUpstream!: http.Server;
  let mockUpstreamUrl = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });

    mockUpstream = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, model: "agentic-mock" }));
    });
    await new Promise<void>((resolve) => {
      mockUpstream.listen(0, "127.0.0.1", () => {
        const addr = mockUpstream.address();
        if (addr && typeof addr === "object") {
          mockUpstreamUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const reg = await request(app)
      .post("/api/auth/register")
      .send({
        email: `agentic-owner-${runSuffix}@aegislease.dev`,
        password: "UniqueAgenticPass88!",
        name: "Agentic Owner",
        organizationName: `AgenticOrg-${runSuffix}`,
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
      .send({ organizationId: orgId, name: `agentic-${runSuffix}` })
      .expect(201);
    projectId = proj.body.id;
    approveFixtureHttpDestination(projectId, mockUpstreamUrl, { kind: "proxy", environment: "dev" });

    const pat = await request(app)
      .post(`/api/orgs/${orgId}/tokens`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ name: "agentic-mcp-cli", expiresInDays: 30 })
      .expect(201);
    ownerPat = pat.body.rawToken as string;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    // Drop the dedicated rotation admin role created for the rotation test.
    const cleanup = new Client({ connectionString: env.SANDBOX_TARGET_DATABASE_URL });
    try {
      await cleanup.connect();
      await cleanup.query(`DROP ROLE IF EXISTS rot_admin_${runSuffix};`);
    } catch {
      // sandbox may not be reachable in some environments — ignore
    } finally {
      await cleanup.end().catch(() => undefined);
    }

    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
    const keys = await redis.keys("aegis:proxy:lease-index:*");
    if (keys.length > 0) await redis.del(...keys);
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("rotates a database target credential with test-then-commit verification", async () => {
    // Dedicated admin role so the shared sandbox credential is untouched.
    const bootstrap = new Client({ connectionString: env.SANDBOX_TARGET_DATABASE_URL });
    await bootstrap.connect();
    const oldPassword = `Old-${crypto.randomBytes(12).toString("base64url")}`;
    // base64url passwords contain no quote characters — single-quote literal.
    await bootstrap.query(
      `CREATE ROLE rot_admin_${runSuffix} WITH LOGIN PASSWORD '${oldPassword}';`
    );
    await bootstrap.end().catch(() => undefined);

    const targetUrl = env.SANDBOX_TARGET_DATABASE_URL.replace(
      /\/\/([^:]+):([^@]+)@/,
      `//rot_admin_${runSuffix}:${oldPassword}@`
    );
    const target = await request(app)
      .post(`/api/projects/${projectId}/db-targets`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ name: `rotatable-${runSuffix}`, environment: "dev", adminConnectionUrl: targetUrl })
      .expect(201);

    // Sanity: the ORIGINAL credential connects.
    const before = new Client({ connectionString: targetUrl, connectionTimeoutMillis: 5000 });
    await before.connect();
    await before.query("SELECT 1;");
    await before.end();

    // Rotate — verified inside the endpoint.
    const rotated = await request(app)
      .post(`/api/projects/${projectId}/db-targets/${target.body.id}/rotate`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(rotated.body.rotated).toBe(true);

    // The OLD credential must now be rejected…
    const oldClient = new Client({ connectionString: targetUrl, connectionTimeoutMillis: 5000 });
    await expect(oldClient.connect()).rejects.toThrow();
    await oldClient.end().catch(() => undefined);

    // …and the NEW stored credential must work.
    const updated = await prisma.databaseTarget.findUniqueOrThrow({
      where: { id: target.body.id },
    });
    const { decryptSecret } = await import("../src/modules/crypto/envelope");
    const storedUrl = decryptSecret(
      {
        ciphertext: updated.ciphertext,
        iv: updated.iv,
        authTag: updated.authTag,
        encryptedDek: updated.encryptedDek,
        dekIv: updated.dekIv,
        dekAuthTag: updated.dekAuthTag,
        kekVersion: updated.kekVersion,
      },
      env.AEGIS_MASTER_KEK
    );
    // The endpoint mints its own password internally — assert it replaced the
    // stored URL (the connection check below is the real proof it works).
    expect(storedUrl).not.toBe(targetUrl);
    expect(storedUrl).toContain(`rot_admin_${runSuffix}`);
    const newClient = new Client({ connectionString: storedUrl, connectionTimeoutMillis: 5000 });
    await newClient.connect();
    await newClient.query("SELECT 1;");
    await newClient.end();

    // Rotation is audited.
    const auditEntry = await prisma.auditLog.findFirst({
      where: { action: "DB_TARGET_ROTATED", targetId: target.body.id },
    });
    expect(auditEntry).not.toBeNull();
  });

  it("supports the Dead-Man's Switch on scoped proxy leases (agent dies → token dies)", async () => {
    await request(app)
      .post("/api/secrets")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        key: "AGENTIC_UPSTREAM_KEY",
        value: "sk_live_agentic_upstream_key",
      })
      .expect(201);

    const proxyRes = await request(app)
      .post("/api/leases/scoped-proxy")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        secretKey: "AGENTIC_UPSTREAM_KEY",
        upstreamBaseUrl: mockUpstreamUrl,
        headerName: "Authorization",
        headerPrefix: "Bearer ",
        maxRequests: 20,
        ttlSeconds: 600,
        heartbeatIntervalSeconds: 5,
        issuedTo: "agent:runaway-agent",
      })
      .expect(201);
    const proxyToken = proxyRes.body.proxy.proxyToken as string;
    const leaseId = proxyRes.body.lease.id as string;

    // A proxied call works while the agent is alive…
    await request(app)
      .post(`/api/proxy/${proxyToken}/v1/chat/completions`)
      .send({ model: "gpt-x" })
      .expect(200);

    // …but the agent crashed and stopped heartbeating 3 intervals ago.
    await prisma.lease.update({
      where: { id: leaseId },
      data: { lastHeartbeatAt: new Date(Date.now() - 16_000) },
    });
    const reaped = await reapMissedHeartbeatLeases(reapOrRevokeLease);
    expect(reaped).toBeGreaterThanOrEqual(1);

    // The proxy token is dead even though its quota and TTL are not spent.
    await request(app)
      .post(`/api/proxy/${proxyToken}/v1/chat/completions`)
      .send({ model: "gpt-x" })
      .expect(403);

    const lease = await prisma.lease.findUniqueOrThrow({ where: { id: leaseId } });
    expect(lease.status).toBe("REVOKED");
    expect(lease.revocationReason).toBe("heartbeat_missed_deadman_switch");
  });

  it("tracks proxy usage per lease and aggregates it per agent", async () => {
    const proxyRes = await request(app)
      .post("/api/leases/scoped-proxy")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        secretKey: "AGENTIC_UPSTREAM_KEY",
        upstreamBaseUrl: mockUpstreamUrl,
        headerName: "Authorization",
        headerPrefix: "Bearer ",
        maxRequests: 5,
        ttlSeconds: 600,
        issuedTo: "agent:spending-agent",
      })
      .expect(201);
    const proxyToken = proxyRes.body.proxy.proxyToken as string;
    const leaseId = proxyRes.body.lease.id as string;

    for (let i = 0; i < 2; i++) {
      await request(app)
        .post(`/api/proxy/${proxyToken}/v1/chat/completions`)
        .send({ model: "gpt-x" })
        .expect(200);
    }

    const usage = await request(app)
      .get(`/api/leases/${leaseId}/usage`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(usage.body).toMatchObject({
      leaseId,
      issuedTo: "agent:spending-agent",
      usedRequests: 2,
      remainingRequests: 3,
      maxRequests: 5,
    });

    const report = await request(app)
      .get(`/api/projects/${projectId}/agent-usage`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    const spendingAgent = report.body.agents.find(
      (a: { name: string }) => a.name === "agent:spending-agent"
    );
    expect(spendingAgent).toBeDefined();
    expect(spendingAgent.agentId).toBeNull(); // free-text, not a registered identity
    expect(spendingAgent.totalUsed).toBe(2);
    expect(spendingAgent.activeLeases).toBe(1);
  });

  it("arms honey-burn links: reveal succeeds but raises a CRITICAL canary event", async () => {
    const honey = await request(app)
      .post("/api/burn")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        payload: "BAIT_ROOT_PASSWORD=looks-real-but-is-a-tripwire",
        ttlSeconds: 600,
        label: "staging-db-creds (shared in DM)",
        honey: { projectId, autoKillSwitch: false },
      })
      .expect(201);

    const consumed = await request(app)
      .post(`/api/burn/${honey.body.token}/consume`)
      .expect(200);
    // The payload is revealed normally — the intruder suspects nothing.
    expect(consumed.body.payload).toBe("BAIT_ROOT_PASSWORD=looks-real-but-is-a-tripwire");

    // …but the ledger raised the CRITICAL canary on the baited project.
    const canaryEntry = await prisma.auditLog.findFirst({
      where: { action: "CANARY_TRIGGERED", projectId, actor: { contains: "intruder:" } },
      orderBy: { sequence: "desc" },
    });
    expect(canaryEntry).not.toBeNull();
    const meta = canaryEntry!.metadata as { vector?: string };
    expect(meta.vector).toBe("honey-burn-link");

    // Replay is still a plain burn (single-use semantics intact).
    await request(app).post(`/api/burn/${honey.body.token}/consume`).expect(410);
  });

  it("honey-burn with autoKillSwitch fires the project kill switch on reveal", async () => {
    const honey = await request(app)
      .post("/api/burn")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        payload: "BAIT_KILL_SWITCH_TRIGGER=stolen-credentials-in-use",
        ttlSeconds: 600,
        honey: { projectId, autoKillSwitch: true },
      })
      .expect(201);

    await request(app).post(`/api/burn/${honey.body.token}/consume`).expect(200);

    const killSwitch = await prisma.auditLog.findFirst({
      where: { action: "KILL_SWITCH_TRIGGERED", projectId, actor: "system:honey-burn-tripwire" },
      orderBy: { sequence: "desc" },
    });
    expect(killSwitch).not.toBeNull();
  });

  it("serves the MCP protocol over HTTP at /api/mcp (hosted transport)", async () => {
    const init = await request(app)
      .post("/api/mcp")
      .set("x-api-key", ownerPat)
      .send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
      .expect(200);
    expect(init.body.result.protocolVersion).toBe("2024-11-05");

    const tools = await request(app)
      .post("/api/mcp")
      .set("x-api-key", ownerPat)
      .send({ jsonrpc: "2.0", id: 2, method: "tools/list" })
      .expect(200);
    const hosted = tools.body.result.tools.map((t: { name: string }) => t.name);
    expect(hosted).toContain("aegis_query");
    expect(hosted).toContain("aegis_proxy_call");
    // The hosted transport never offers the tool that returns a database password.
    expect(hosted).not.toContain("aegis_lease_database");

    // Unauthenticated requests are rejected by the normal auth stack.
    await request(app)
      .post("/api/mcp")
      .send({ jsonrpc: "2.0", id: 3, method: "tools/list" })
      .expect(401);
  });

  it("lists and dispatches only read tools on hosted MCP requests with the read-only header", async () => {
    const call = (name: string, readOnly = "1") => request(server).post("/api/mcp").set("x-api-key", ownerPat)
      .set("X-Aegis-MCP-Read-Only", readOnly)
      .send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: {} } });

    const list = await request(server).post("/api/mcp").set("x-api-key", ownerPat).set("X-Aegis-MCP-Read-Only", "1")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" }).expect(200);
    expect(list.body.result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual([
      "aegis_list_agents", "aegis_list_projects", "aegis_list_secret_keys", "aegis_query", "aegis_whoami",
    ]);
    for (const name of ["aegis_proxy_call", "aegis_revoke_lease", "aegis_heartbeat", "aegis_share_burn_link", "aegis_lease_database"]) {
      const refused = await call(name).expect(200);
      expect(refused.body).toEqual({ jsonrpc: "2.0", id: 2, error: { code: -32602, message: `Unknown tool: ${name}` } });
    }
    const whoami = await call("aegis_whoami").expect(200);
    expect(whoami.body.result.content[0].text).toContain(`agentic-owner-${runSuffix}@aegislease.dev`);
    const invalid = await call("aegis_share_burn_link", "true").expect(400);
    expect(invalid.body.error.code).toBe(-32600);
  });

  it("takes the proxy token from a header, never forwards it, and marks the path form deprecated", async () => {
    let seen: http.IncomingHttpHeaders = {};
    const echo = http.createServer((req, res) => {
      seen = req.headers;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ path: req.url }));
    });
    await new Promise<void>((resolve) => echo.listen(0, "127.0.0.1", () => resolve()));
    const echoUrl = `http://127.0.0.1:${(echo.address() as { port: number }).port}`;
    approveFixtureHttpDestination(projectId, echoUrl, { kind: "proxy", environment: "dev" });
    try {
      const lease = await request(app)
        .post("/api/leases/scoped-proxy")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({
          projectId, environment: "dev", secretKey: "AGENTIC_UPSTREAM_KEY", upstreamBaseUrl: echoUrl,
          headerName: "Authorization", headerPrefix: "Bearer ", maxRequests: 5, ttlSeconds: 120,
        })
        .expect(201);
      const token = lease.body.proxy.proxyToken as string;
      expect(lease.body.proxy.tokenHeader).toBe("X-Aegis-Proxy-Token");
      expect(lease.body.proxy.proxyUrlPath).toBe("/api/proxy");

      const viaHeader = await request(app)
        .post("/api/proxy/v1/chat/completions")
        .set("X-Aegis-Proxy-Token", token)
        .send({ model: "gpt-x" })
        .expect(200);
      expect(viaHeader.body.path).toBe("/v1/chat/completions");
      expect(viaHeader.headers.deprecation).toBeUndefined();
      expect(seen["x-aegis-proxy-token"]).toBeUndefined();
      expect(seen.authorization).toBe("Bearer sk_live_agentic_upstream_key");

      const viaPath = await request(app)
        .post(`/api/proxy/${token}/v1/chat/completions`)
        .send({ model: "gpt-x" })
        .expect(200);
      expect(viaPath.body.path).toBe("/v1/chat/completions");
      expect(viaPath.headers.deprecation).toBe("true");

      // The SDK (and so the MCP proxy tool) uses the header form.
      const sdk = new AegisApiClient({ apiUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`, apiToken: ownerPat });
      const viaSdk = await sdk.proxyRequest({ proxyToken: token, path: "/v1/models", method: "GET" });
      expect(viaSdk.status).toBe(200);
      expect(JSON.parse(viaSdk.bodyText).path).toBe("/v1/models");
    } finally {
      await new Promise<void>((resolve) => echo.close(() => resolve()));
    }
  });

  it("enforces currency spend caps atomically in the Lua firewall", async () => {
    const capRes = await request(app)
      .post("/api/leases/scoped-proxy")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        secretKey: "AGENTIC_UPSTREAM_KEY",
        upstreamBaseUrl: mockUpstreamUrl,
        headerName: "Authorization",
        headerPrefix: "Bearer ",
        maxRequests: 100,
        ttlSeconds: 600,
        costPerRequestUsd: 0.01,
        spendCapUsd: 0.015,
        issuedTo: "agent:capped-agent",
      })
      .expect(201);
    const capToken = capRes.body.proxy.proxyToken as string;

    // Call 1: projected spend $0.01 ≤ $0.015 — allowed.
    await request(app)
      .post(`/api/proxy/${capToken}/v1/chat/completions`)
      .send({ model: "gpt-x" })
      .expect(200);

    // Call 2: projected spend $0.02 > $0.015 — blocked BEFORE hitting upstream.
    const blocked = await request(app)
      .post(`/api/proxy/${capToken}/v1/chat/completions`)
      .send({ model: "gpt-x" })
      .expect(429);
    expect(blocked.body.error).toBe("SPEND_CAP_EXCEEDED");

    // Usage reports the estimated spend.
    const usage = await request(app)
      .get(`/api/leases/${capRes.body.lease.id}/usage`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(usage.body.usedRequests).toBe(1);
    expect(usage.body.spentUsd).toBeCloseTo(0.01, 6);
    expect(usage.body.spendCapUsd).toBeCloseTo(0.015, 6);
  });

  it("streams SSE upstream responses through the proxy without buffering", async () => {
    const sseUpstream = http.createServer((_req, res) => {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
      });
      res.write('data: {"token":"alpha"}\n\n');
      res.write('data: {"token":"beta"}\n\n');
      res.write("data: [DONE]\n\n");
      res.end();
    });
    await new Promise<void>((resolve) => {
      sseUpstream.listen(0, "127.0.0.1", () => resolve());
    });
    const sseUrl = `http://127.0.0.1:${
      (sseUpstream.address() as { port: number }).port
    }`;
    approveFixtureHttpDestination(projectId, sseUrl, { kind: "proxy", environment: "dev" });

    const sseLease = await request(app)
      .post("/api/leases/scoped-proxy")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        secretKey: "AGENTIC_UPSTREAM_KEY",
        upstreamBaseUrl: sseUrl,
        headerName: "Authorization",
        headerPrefix: "Bearer ",
        maxRequests: 10,
        ttlSeconds: 600,
        issuedTo: "agent:streaming-agent",
      })
      .expect(201);

    const streamed = await request(app)
      .post(`/api/proxy/${sseLease.body.proxy.proxyToken}/v1/chat/completions`)
      .send({ model: "gpt-x", stream: true })
      .expect(200);
    expect(streamed.headers["content-type"]).toContain("text/event-stream");
    expect(streamed.text).toContain("alpha");
    expect(streamed.text).toContain("beta");
    expect(streamed.text).toContain("[DONE]");

    await new Promise<void>((resolve) => sseUpstream.close(() => resolve()));
  });

  it("registers agent identities, links leases to them, and reports usage by registered agent", async () => {
    const agent = await request(app)
      .post(`/api/projects/${projectId}/agents`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        name: "cursor-backend",
        description: "Cursor IDE backend refactoring agent",
      })
      .expect(201);
    expect(agent.body.name).toBe("cursor-backend");

    // Duplicate name → 409
    await request(app)
      .post(`/api/projects/${projectId}/agents`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ name: "cursor-backend" })
      .expect(409);

    // Lease linked to the registered agent
    const proxyRes = await request(app)
      .post("/api/leases/scoped-proxy")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        secretKey: "AGENTIC_UPSTREAM_KEY",
        upstreamBaseUrl: mockUpstreamUrl,
        headerName: "Authorization",
        headerPrefix: "Bearer ",
        maxRequests: 10,
        ttlSeconds: 600,
        agentId: agent.body.id,
      })
      .expect(201);
    expect(proxyRes.body.lease.issuedTo).toBe("agent:cursor-backend");

    await request(app)
      .post(`/api/proxy/${proxyRes.body.proxy.proxyToken}/v1/chat/completions`)
      .send({ model: "gpt-x" })
      .expect(200);

    // Usage report groups by the registered identity name
    const report = await request(app)
      .get(`/api/projects/${projectId}/agent-usage`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    const registered = report.body.agents.find(
      (a: { name: string }) => a.name === "cursor-backend"
    );
    expect(registered).toBeDefined();
    expect(registered.agentId).toBe(agent.body.id);
    expect(registered.totalUsed).toBeGreaterThanOrEqual(1);

    // The usage report carries the estimated spend fields per lease.
    expect(registered.leases[0]).toHaveProperty("spentUsd");
    expect(registered.leases[0]).toHaveProperty("spendCapUsd");

    // Revoking the identity also ends the agent's live proxy token…
    const revoked = await request(app)
      .delete(`/api/projects/${projectId}/agents/${agent.body.id}`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(revoked.body.revokedLeases).toBe(1);
    await request(app)
      .post(`/api/proxy/${proxyRes.body.proxy.proxyToken}/v1/chat/completions`)
      .send({ model: "gpt-x" })
      .expect(403);
    // …and the identity can't get new leases.
    await request(app)
      .post("/api/leases/scoped-proxy")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        secretKey: "AGENTIC_UPSTREAM_KEY",
        upstreamBaseUrl: mockUpstreamUrl,
        headerName: "Authorization",
        headerPrefix: "Bearer ",
        maxRequests: 10,
        ttlSeconds: 600,
        agentId: agent.body.id,
      })
      .expect(400);
  });

  it("lets an agent call upstreams via the MCP proxy-call tool WITHOUT the API key ever entering the conversation", async () => {
    const client = new AegisApiClient({
      apiUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      apiToken: ownerPat,
    });
    const handleMessage = createMcpMessageHandler(client);

    const call = (await handleMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: {
        name: "aegis_proxy_call",
        arguments: {
          projectId,
          environment: "dev",
          secretKey: "AGENTIC_UPSTREAM_KEY",
          upstreamBaseUrl: mockUpstreamUrl,
          method: "POST",
          path: "/v1/chat/completions",
          body: { model: "gpt-x", messages: [{ role: "user", content: "hi" }] },
        },
      },
    })) as { result: { content: Array<{ text: string }> } };

    expect(call.result.content[0]!.text).toContain("HTTP 200");
    // The upstream credential never leaks into the tool output.
    expect(call.result.content[0]!.text).not.toContain("sk_live_agentic_upstream_key");
  });

  it("exposes the MCP protocol: tools/list and tools/call over JSON-RPC", async () => {
    const client = new AegisApiClient({
      apiUrl: `http://127.0.0.1:${
        (server.address() as { port: number }).port
      }`,
      apiToken: ownerPat,
    });
    const handleMessage = createMcpMessageHandler(client);

    const init = (await handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {},
    })) as { result: { protocolVersion: string; serverInfo: { name: string } } };
    expect(init.result.protocolVersion).toBe("2024-11-05");
    expect(init.result.serverInfo.name).toBe("aegislease-mcp");

    // Notifications produce no response.
    expect(await handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();

    const tools = (await handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    })) as { result: { tools: Array<{ name: string }> } };
    const names = tools.result.tools.map((t) => t.name);
    expect(names).toContain("aegis_query");
    expect(names).not.toContain("aegis_lease_database");
    expect(names).toContain("aegis_revoke_lease");
    expect(names).toContain("aegis_list_secret_keys");
    expect(names).toContain("aegis_share_burn_link");

    const whoami = (await handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "aegis_whoami", arguments: {} },
    })) as { result: { content: Array<{ text: string }> } };
    expect(whoami.result.content[0]!.text).toContain(`agentic-owner-${runSuffix}@aegislease.dev`);

    const secretKeys = (await handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "aegis_list_secret_keys",
        arguments: { projectId, environment: "dev" },
      },
    })) as { result: { content: Array<{ text: string }> } };
    expect(secretKeys.result.content[0]!.text).toContain("AGENTIC_UPSTREAM_KEY");
    // Metadata only — no secret values in model context.
    expect(secretKeys.result.content[0]!.text).not.toContain("sk_live_agentic_upstream_key");

    const unknown = (await handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "aegis_does_not_exist", arguments: {} },
    })) as { error: { code: number } };
    expect(unknown.error.code).toBe(-32602);
  });
});
