import http from "node:http";
import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { flushProxyDenialAudit } from "../src/modules/proxy/proxy.service";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";
import { approveFixtureHttpDestination } from "./fixtures/http-egress";

const app = createApp();

/**
 * A stand-in LLM provider. The request body steers it: `x_usage` is echoed as
 * token usage, `x_status` sets the status, `x_delay` delays the answer.
 * /v1/messages with stream:true answers as an Anthropic stream.
 */
const seen: Array<Record<string, unknown>> = [];
let upstreamCalls = 0;
const upstream = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c: Buffer) => chunks.push(c));
  req.on("end", () => {
    upstreamCalls++;
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown> : {};
    seen.push(body);
    const answer = () => {
      if (req.url === "/fixture/echo") {
        const credential = req.headers.authorization!;
        res.setHeader("x-request-id", credential);
        if (body.stream) {
          res.setHeader("content-type", "text/event-stream");
          res.write("data: " + credential.slice(0, 9));
          res.end(credential.slice(9) + "\n\n");
        } else {
          res.setHeader("content-type", "text/plain");
          res.end(Buffer.from(credential).toString("base64"));
        }
        return;
      }
      if (req.url?.startsWith("/v1/messages") && body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { type: "message", model: body.model, usage: { input_tokens: 2000, output_tokens: 1 } } })}\n\n`);
        res.write(`event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"text":"hi"}}\n\n`);
        res.write(`event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 800 } })}\n\n`);
        res.end("event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n");
        return;
      }
      res.writeHead(Number(body.x_status ?? 200), { "content-type": "application/json" });
      res.end(JSON.stringify(body.x_usage ? { model: body.model, usage: body.x_usage } : { model: body.model, ok: true }));
    };
    setTimeout(answer, Number(body.x_delay ?? 0));
  });
});

describe("Spend caps metered on real token usage", () => {
  const s = crypto.randomBytes(4).toString("hex");
  let token = "";
  let orgId = "";
  let projectId = "";
  let upstreamUrl = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
    upstreamUrl = `http://127.0.0.1:${(upstream.address() as { port: number }).port}`;
    const reg = await request(app).post("/api/auth/register").send({
      email: `spend-${s}@aegislease.dev`, password: "SpendOwnerPass77!", name: "Spend Owner", organizationName: `SpendOrg-${s}`,
    }).expect(201);
    token = reg.body.accessToken;
    orgId = reg.body.organization.id;
    await prisma.organization.update({ where: { id: orgId }, data: { planTier: "SHIELD" } });
    projectId = (await request(app).post("/api/projects").set("Authorization", `Bearer ${token}`)
      .send({ organizationId: orgId, name: `spend-${s}` }).expect(201)).body.id;
    await request(app).post("/api/secrets").set("Authorization", `Bearer ${token}`)
      .send({ projectId, environment: "dev", key: "LLM_KEY", value: "sk-test-spend" }).expect(201);
    approveFixtureHttpDestination(projectId, upstreamUrl, { kind: "proxy", environment: "dev" });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => undefined);
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  const issue = async (extra: Record<string, unknown>) => {
    const res = await request(app).post("/api/leases/scoped-proxy").set("Authorization", `Bearer ${token}`)
      .send({ projectId, environment: "dev", secretKey: "LLM_KEY", upstreamBaseUrl: upstreamUrl, maxRequests: 100, ttlSeconds: 600, ...extra })
      .expect(201);
    return { proxyToken: res.body.proxy.proxyToken as string, leaseId: res.body.lease.id as string, spend: res.body.proxy.spend };
  };
  const call = (proxyToken: string, path: string, body: Record<string, unknown>) =>
    request(app).post(`/api/proxy${path}`).set("X-Aegis-Proxy-Token", proxyToken).send(body);
  const usage = async (leaseId: string) =>
    (await request(app).get(`/api/leases/${leaseId}/usage`).set("Authorization", `Bearer ${token}`).expect(200)).body;

  it("stores proxy labels and reports them independently of Redis usage", async () => {
    const labels = ["ticket=OPS-12", "run=nightly"];
    const issued = await request(app).post("/api/leases/scoped-proxy").set("Authorization", `Bearer ${token}`)
      .send({ projectId, environment: "dev", secretKey: "LLM_KEY", upstreamBaseUrl: upstreamUrl, labels })
      .expect(201);
    const leaseId = issued.body.lease.id as string;
    expect(issued.body.lease.labels).toEqual(labels);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { targetId: leaseId, action: "LEASE_ISSUED" } });
    expect(audit.metadata).toMatchObject({ labels });
    expect(JSON.stringify(audit.metadata)).not.toContain(issued.body.proxy.proxyToken);
    expect((await usage(leaseId)).labels).toEqual(labels);

    const index = `aegis:proxy:lease-index:${leaseId}`;
    const hash = (await redis.get(index))!;
    await redis.del(index, hash);
    expect(await usage(leaseId)).toMatchObject({ labels, usedRequests: null });
    const report = await request(app).get(`/api/projects/${projectId}/agent-usage`).set("Authorization", `Bearer ${token}`).expect(200);
    expect(report.body.agents.flatMap((agent: { leases: unknown[] }) => agent.leases)).toContainEqual(
      expect.objectContaining({ leaseId, labels, usedRequests: null })
    );
    const list = await request(app).get(`/api/projects/${projectId}/leases`).set("Authorization", `Bearer ${token}`).expect(200);
    expect(list.body.leases).toContainEqual(expect.objectContaining({ id: leaseId, labels }));
  });

  it("rejects duplicate label keys at issuance and accepts requests without labels", async () => {
    const before = await prisma.lease.count({ where: { projectId } });
    const result = await request(app).post("/api/leases/scoped-proxy").set("Authorization", `Bearer ${token}`)
      .send({ projectId, environment: "dev", secretKey: "LLM_KEY", upstreamBaseUrl: upstreamUrl, labels: ["run=nightly", "run=weekly"] })
      .expect(400);
    expect(result.body.error).toBe("VALIDATION_ERROR");
    expect(await prisma.lease.count({ where: { projectId } })).toBe(before);
    const lease = await issue({});
    expect((await usage(lease.leaseId)).labels).toEqual([]);
  });

  it("blocks token paths before forwarding and redacts echoes with one safe audit", async () => {
    const lease = await issue({ blockedPathPrefixes: ["/fixture/token"] });
    const before = upstreamCalls;
    for (const path of ["/fixture/token/issue", "//fixture//token", "/Fixture/TOKEN"]) {
      const denied = await call(lease.proxyToken, path, {}).expect(403);
      expect(denied.body.error).toBe("PROXY_PATH_BLOCKED");
    }
    expect(upstreamCalls).toBe(before);
    expect((await usage(lease.leaseId)).usedRequests).toBe(0);
    for (const stream of [false, true]) {
      const res = await call(lease.proxyToken, "/fixture/echo", { stream }).expect(200);
      expect(res.headers["x-request-id"]).toBe("[redacted by AegisLease]");
      expect(res.text).toBe(stream ? "data: [redacted by AegisLease]\n\n" : "[redacted by AegisLease]");
    }
    expect((await usage(lease.leaseId)).secretEcho).toBe(true);
    const events = await prisma.auditLog.findMany({ where: { targetId: lease.leaseId, action: "PROXY_SECRET_ECHO" } });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain("sk-test-spend");
  });

  it("counts refusals atomically, batches audits per code and warns at 21 in ten minutes", async () => {
    const policy = { allowedMethods: ["POST"], allowedPathPrefixes: ["/v1"], blockedPathPrefixes: ["/v1/token"] };
    const lease = await issue(policy);
    const key = (await redis.get(`aegis:proxy:lease-index:${lease.leaseId}`))!;
    const inbox = async () => {
      const result = await request(app).get(`/api/projects/${projectId}/inbox`).set("Authorization", `Bearer ${token}`).expect(200);
      return result.body.items.find((item: { id: string }) => item.id === `probing:${lease.leaseId}`);
    };
    const denied = () => call(lease.proxyToken, "/v1/token", {}).expect(403);
    await Promise.all(Array.from({ length: 20 }, denied));
    expect(await inbox()).toBeUndefined();
    await call(lease.proxyToken, "/outside", {}).expect(403);
    expect(await inbox()).toMatchObject({ kind: "proxy_probing", severity: "warning" });
    // Simulate the next audit interval without sleeping.
    await redis.del(key + ":audit:PROXY_PATH_BLOCKED");
    await denied();
    const u = await usage(lease.leaseId);
    expect(u.denials).toEqual({ total: 22, lastCode: "PROXY_PATH_BLOCKED",
      byCode: { PROXY_PATH_BLOCKED: 21, PROXY_PATH_FORBIDDEN: 1 } });
    expect(u.remainingRequests).toBe(100);
    const logs = await prisma.auditLog.findMany({
      where: { targetId: lease.leaseId, action: "PROXY_REQUEST_DENIED" }, orderBy: { sequence: "asc" },
    });
    expect(logs.map((entry) => entry.metadata)).toEqual([
      { code: "PROXY_PATH_BLOCKED", count: 1, totalForCode: 1 }, { code: "PROXY_PATH_FORBIDDEN", count: 1, totalForCode: 1 },
      { code: "PROXY_PATH_BLOCKED", count: 20, totalForCode: 21 },
    ]);
    await redis.zadd(`aegis:proxy:probing:${projectId}`, Date.now() - 1, lease.leaseId);
    expect(await inbox()).toBeUndefined();
    // Move the burst outside the rolling window. One fresh refusal cannot
    // reactivate the warning just because the lifetime total still exceeds 20.
    await redis.del(key + ":refusals");
    await redis.lpush(key + ":refusals", ...Array<string>(20).fill(String(Date.now() - 601_000)));
    await denied();
    expect(await inbox()).toBeUndefined();
  });

  it("attributes method, rate, quota, expired and revoked denials to the right lease", async () => {
    const lease = await issue({ allowedMethods: ["POST"], maxRequestsPerMinute: 1, maxRequests: 1 });
    const key = (await redis.get(`aegis:proxy:lease-index:${lease.leaseId}`))!;
    await request(app).get("/api/proxy/v1/models").set("X-Aegis-Proxy-Token", lease.proxyToken).expect(403);
    await call(lease.proxyToken, "/v1/search", {}).expect(200);
    // Seed the rate bucket to make this independent of the wall-clock minute boundary.
    const minute = Math.floor(Date.now() / 60000);
    for (const bucket of [minute, minute + 1]) await redis.set(`${key}:rpm:${bucket}`, "1", "EX", 65);
    await call(lease.proxyToken, "/v1/search", {}).expect(429);
    await redis.hset(key, "maxRpm", "0");
    await call(lease.proxyToken, "/v1/search", {}).expect(429);
    await redis.hset(key, "expiresAtMs", String(Date.now() - 1));
    await redis.set(`aegis:revoked:lease:${lease.leaseId}`, String(Date.now()), "EX", 60);
    await call(lease.proxyToken, "/v1/search", {}).expect(403);
    await redis.set(`aegis:revoked:lease:${lease.leaseId}`, "1", "EX", 60);
    await call(lease.proxyToken, "/v1/search", {}).expect(403);
    expect((await usage(lease.leaseId)).denials).toEqual({ total: 5, lastCode: "LEASE_REVOKED",
      byCode: { PROXY_METHOD_FORBIDDEN: 1, PROXY_RATE_LIMITED: 1, QUOTA_EXHAUSTED: 1, LEASE_EXPIRED: 1, LEASE_REVOKED: 1 } });
  });

  it("audits the rest of a burst that stopped, and rate-limit refusals don't warn", async () => {
    const lease = await issue({ maxRequestsPerMinute: 1, blockedPathPrefixes: ["/v1/token"] });
    const key = (await redis.get(`aegis:proxy:lease-index:${lease.leaseId}`))!;
    await Promise.all(Array.from({ length: 5 }, () => call(lease.proxyToken, "/v1/token", {}).expect(403)));
    const denial = { proxyKey: key, organizationId: (await redis.hget(key, "organizationId"))!, projectId, leaseId: lease.leaseId, code: "PROXY_PATH_BLOCKED" };
    await flushProxyDenialAudit(denial);
    await flushProxyDenialAudit(denial);
    const logs = await prisma.auditLog.findMany({
      where: { targetId: lease.leaseId, action: "PROXY_REQUEST_DENIED" }, orderBy: { sequence: "asc" },
    });
    expect(logs.map((entry) => entry.metadata)).toEqual([
      { code: "PROXY_PATH_BLOCKED", count: 1, totalForCode: 1 }, { code: "PROXY_PATH_BLOCKED", count: 4, totalForCode: 5 },
    ]);

    const minute = Math.floor(Date.now() / 60000);
    for (const bucket of [minute, minute + 1]) await redis.set(`${key}:rpm:${bucket}`, "1", "EX", 65);
    await Promise.all(Array.from({ length: 25 }, () => call(lease.proxyToken, "/v1/search", {}).expect(429)));
    expect((await usage(lease.leaseId)).denials.byCode.PROXY_RATE_LIMITED).toBe(25);
    const inbox = await request(app).get(`/api/projects/${projectId}/inbox`).set("Authorization", `Bearer ${token}`).expect(200);
    expect(inbox.body.items.find((item: { id: string }) => item.id === `probing:${lease.leaseId}`)).toBeUndefined();
  });

  it("charges what the provider reports, priced by model", async () => {
    const lease = await issue({ spendCapUsd: 5 });
    expect(lease.spend).toMatchObject({ meter: "tokens", spendCapUsd: 5, maxCostPerCallUsd: 1 });
    const res = await call(lease.proxyToken, "/v1/chat/completions", {
      model: "gpt-4o-mini", max_tokens: 500, messages: [{ role: "user", content: "hi" }],
      x_usage: { prompt_tokens: 1000, completion_tokens: 500 },
    }).expect(200);
    expect(Number(res.headers["x-aegis-spend-remaining-usd"])).toBeGreaterThan(4.99);
    // 1000 × $0.15/M + 500 × $0.60/M = $0.00045
    const u = await usage(lease.leaseId);
    expect(u).toMatchObject({ meter: "tokens", inputTokens: 1000, outputTokens: 500, reservedUsd: 0, unmeteredCalls: 0 });
    expect(u.spentUsd).toBeCloseTo(0.00045, 8);
  });

  it("can't be passed by calls running at the same time", async () => {
    // Each call may cost about $0.0042 (400 output tokens of gpt-4o plus its bytes); the cap fits two.
    const lease = await issue({ spendCapUsd: 0.01 });
    const body = { model: "gpt-4o", max_tokens: 400, x_delay: 300, x_usage: { prompt_tokens: 10, completion_tokens: 10 } };
    const results = await Promise.all(Array.from({ length: 5 }, () => call(lease.proxyToken, "/v1/chat/completions", body)));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 429, 429, 429]);
    expect(results.filter((r) => r.status === 429).every((r) => r.body.error === "SPEND_CAP_EXCEEDED")).toBe(true);
    // Once settled, the real cost is tiny and the cap has room again.
    const u = await usage(lease.leaseId);
    expect(u.reservedUsd).toBe(0);
    expect(u.spentUsd).toBeCloseTo(2 * (10 * 2.5 + 10 * 10) / 1_000_000, 8);
    await call(lease.proxyToken, "/v1/chat/completions", { ...body, x_delay: 0 }).expect(200);
  });

  it("refuses a call that could cost more than the per-call limit, before it goes upstream", async () => {
    const lease = await issue({ spendCapUsd: 50, maxCostPerCallUsd: 0.5 });
    const before = upstreamCalls;
    const res = await call(lease.proxyToken, "/v1/chat/completions", { model: "gpt-4o", max_tokens: 100_000 }).expect(429);
    expect(res.body.error).toBe("PROXY_CALL_COST_LIMIT");
    expect((await usage(lease.leaseId)).denials.byCode.PROXY_CALL_COST_LIMIT).toBe(1);
    expect(res.body.message).toMatch(/up to \$1\.0\d.*per-call limit of \$0\.50/);
    expect(upstreamCalls).toBe(before);
  });

  it("charges the per-call limit when the cost can't be read, and nothing for a refused call", async () => {
    const lease = await issue({ spendCapUsd: 2, maxCostPerCallUsd: 0.25 });
    await call(lease.proxyToken, "/v1/chat/completions", { model: "gpt-4o" }).expect(200);
    let u = await usage(lease.leaseId);
    expect(u.spentUsd).toBeCloseTo(0.25, 8);
    expect(u.unmeteredCalls).toBe(1);

    await call(lease.proxyToken, "/v1/chat/completions", { model: "gpt-4o", max_tokens: 10, x_status: 500 }).expect(500);
    u = await usage(lease.leaseId);
    expect(u.spentUsd).toBeCloseTo(0.25, 8);
    expect(u.reservedUsd).toBe(0);
  });

  it("meters streams: Anthropic usage events, and OpenAI streams get their usage chunk", async () => {
    const lease = await issue({ spendCapUsd: 5 });
    const streamed = await call(lease.proxyToken, "/v1/messages", { model: "claude-sonnet-4-5", max_tokens: 1000, stream: true }).expect(200);
    expect(streamed.text).toContain("message_stop");
    const u = await usage(lease.leaseId);
    // 2000 × $3/M + 800 × $15/M = $0.018
    expect(u).toMatchObject({ inputTokens: 2000, outputTokens: 800, reservedUsd: 0 });
    expect(u.spentUsd).toBeCloseTo(0.018, 8);

    await call(lease.proxyToken, "/v1/chat/completions", { model: "gpt-4o", max_tokens: 10, stream: true, x_usage: { prompt_tokens: 1, completion_tokens: 1 } });
    expect(seen[seen.length - 1]).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  });

  it("keeps the fixed price per request for APIs without token usage", async () => {
    const lease = await issue({ spendCapUsd: 0.025, costPerRequestUsd: 0.01 });
    expect(lease.spend.meter).toBe("requests");
    await call(lease.proxyToken, "/v1/search", { q: "a" }).expect(200);
    await call(lease.proxyToken, "/v1/search", { q: "b" }).expect(200);
    const blocked = await call(lease.proxyToken, "/v1/search", { q: "c" }).expect(429);
    expect(blocked.body.error).toBe("SPEND_CAP_EXCEEDED");
    expect((await usage(lease.leaseId)).denials.byCode.SPEND_CAP_EXCEEDED).toBe(1);
    expect((await usage(lease.leaseId)).spentUsd).toBeCloseTo(0.02, 8);
  });
});
