import crypto from "node:crypto";
import http from "node:http";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";
import { approveFixtureHttpDestination } from "./fixtures/http-egress";

const app = createApp();

describe("Platform hardening — pagination, webhook delivery log, metrics, fail-fast", () => {
  const runSuffix = Date.now().toString(36);
  let server: http.Server;
  let ownerToken = "";
  let orgId = "";
  let projectId = "";

  const webhookReceiverRequests: Array<{ event: string; signature: string; body: string }> = [];
  let receiverStatus = 200;
  let receiverServer!: http.Server;
  let receiverUrl = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          resolve();
        }
      });
    });

    receiverServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        webhookReceiverRequests.push({
          event: String(req.headers["x-aegis-event"] ?? ""),
          signature: String(req.headers["x-aegis-signature"] ?? ""),
          body: Buffer.concat(chunks).toString("utf8"),
        });
        res.writeHead(receiverStatus, { "content-type": "application/json" });
        res.end(JSON.stringify({ received: receiverStatus < 300 }));
      });
    });
    await new Promise<void>((resolve) => {
      receiverServer.listen(0, "127.0.0.1", () => {
        const addr = receiverServer.address();
        if (addr && typeof addr === "object") {
          receiverUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const reg = await request(app)
      .post("/api/auth/register")
      .send({
        email: `platform-owner-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Platform Owner",
        organizationName: `PlatformOrg-${runSuffix}`,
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
      .send({ organizationId: orgId, name: `platform-${runSuffix}` })
      .expect(201);
    projectId = proj.body.id;
    approveFixtureHttpDestination(projectId, receiverUrl, { kind: "webhook" });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => receiverServer.close(() => resolve()));
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("paginates the environment secret list with total/hasMore metadata", async () => {
    for (let i = 1; i <= 5; i++) {
      await request(app)
        .post("/api/secrets")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({
          projectId,
          environment: "dev",
          key: `PAGING_KEY_${i}`,
          value: `value-${i}`,
        })
        .expect(201);
    }

    const page1 = await request(app)
      .get(`/api/projects/${projectId}/environments/dev/secrets?limit=2&offset=0`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(page1.body.secrets).toHaveLength(2);
    expect(page1.body.pagination).toMatchObject({ total: 5, offset: 0, limit: 2, hasMore: true });

    const page3 = await request(app)
      .get(`/api/projects/${projectId}/environments/dev/secrets?limit=2&offset=4`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(page3.body.secrets).toHaveLength(1);
    expect(page3.body.pagination.hasMore).toBe(false);

    // Default page (no params) still returns data for old clients.
    const unpaginated = await request(app)
      .get(`/api/projects/${projectId}/environments/dev/secrets`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(unpaginated.body.secrets).toHaveLength(5);
    expect(unpaginated.body.pagination.limit).toBe(50);
  });

  it("paginates org projects, leases, and audit entries with the same contract", async () => {
    const projects = await request(app)
      .get(`/api/orgs/${orgId}/projects?limit=1&offset=0`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(projects.body.pagination.limit).toBe(1);
    expect(projects.body.pagination.total).toBeGreaterThanOrEqual(1);

    const audit = await request(app)
      .get(`/api/orgs/${orgId}/audit?limit=3`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(audit.body.entries.length).toBeLessThanOrEqual(3);
    expect(audit.body.pagination.hasMore).toBe(true);

    const leases = await request(app)
      .get(`/api/projects/${projectId}/leases`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(leases.body.pagination).toBeDefined();
    expect(leases.body.leases).toBeInstanceOf(Array);
  });

  it("records signed webhook deliveries with attempt + status in a queryable log", async () => {
    const hook = await request(app)
      .post(`/api/projects/${projectId}/webhooks`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        url: receiverUrl,
        events: ["SECRET_CREATED"],
      })
      .expect(201);

    // Trigger an event → inline first attempt should succeed immediately.
    await request(app)
      .post("/api/secrets")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        key: "WEBHOOK_TRIGGER_KEY",
        value: "trigger-value",
      })
      .expect(201);

    // Receiver got a signed call… Delivery runs after the response, so wait for it
    // (up to 10 s) instead of a fixed pause that a busy machine can miss.
    await vi.waitFor(() => expect(webhookReceiverRequests.length).toBeGreaterThanOrEqual(1), { timeout: 10_000, interval: 50 });
    // The delivery row is written once the receiver answered.
    await vi.waitFor(async () => expect(await prisma.webhookDelivery.count({ where: { webhookId: hook.body.id } })).toBe(1), { timeout: 10_000, interval: 50 });
    expect(webhookReceiverRequests[0]!.event).toBe("SECRET_CREATED");
    expect(webhookReceiverRequests[0]!.signature).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);

    // …and the delivery log has the successful attempt.
    const deliveries = await request(app)
      .get(`/api/projects/${projectId}/webhooks/${hook.body.id}/deliveries`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(deliveries.body.deliveries.length).toBe(1);
    expect(deliveries.body.deliveries[0]).toMatchObject({
      event: "SECRET_CREATED",
      attempt: 1,
      statusCode: 200,
      ok: true,
    });
    expect(deliveries.body.pagination.total).toBe(1);
  });

  it("tests, pauses, edits, re-keys, retries and deletes a webhook, and refuses events it never sends", async () => {
    const as = { Authorization: `Bearer ${ownerToken}` };
    const base = `/api/projects/${projectId}/webhooks`;
    // MEMBER_INVITED is audited but never sent to webhooks.
    await request(app).post(base).set(as).send({ url: receiverUrl, events: ["MEMBER_INVITED"] }).expect(400);
    const hook = await request(app).post(base).set(as).send({ url: receiverUrl, events: ["LEASE_REVOKED"] }).expect(201);
    const id: string = hook.body.id;
    const verifies = (secret: string, r: { signature: string; body: string }) => {
      const [t, v1] = r.signature.replace("t=", "").split(",v1=");
      return crypto.createHmac("sha256", secret).update(`${t}.${r.body}`, "utf8").digest("hex") === v1;
    };

    // A test reaches only this webhook, signed, and the answer comes back at once.
    const before = webhookReceiverRequests.length;
    const test = await request(app).post(`${base}/${id}/test`).set(as).expect(200);
    expect(test.body).toMatchObject({ event: "WEBHOOK_TEST", ok: true, statusCode: 200, attempt: 1, maxAttempts: 1 });
    expect(webhookReceiverRequests.length).toBe(before + 1);
    const received = webhookReceiverRequests.at(-1)!;
    expect(received.event).toBe("WEBHOOK_TEST");
    expect(verifies(hook.body.signingSecret, received)).toBe(true);

    // A new signing secret replaces the old one immediately.
    const rotated = await request(app).post(`${base}/${id}/rotate-secret`).set(as).expect(200);
    expect(rotated.body.signingSecret).toMatch(/^whsec_[0-9a-f]{48}$/);
    await request(app).post(`${base}/${id}/test`).set(as).expect(200);
    expect(verifies(rotated.body.signingSecret, webhookReceiverRequests.at(-1)!)).toBe(true);
    expect(verifies(hook.body.signingSecret, webhookReceiverRequests.at(-1)!)).toBe(false);

    // A failed test is answered on the spot and stays out of the Inbox.
    receiverStatus = 500;
    const failed = await request(app).post(`${base}/${id}/test`).set(as).expect(200);
    expect(failed.body).toMatchObject({ ok: false, statusCode: 500 });
    const inbox = await request(app).get(`/api/projects/${projectId}/inbox`).set(as).expect(200);
    expect(inbox.body.items.some((i: { id: string }) => i.id === `webhook:${id}`)).toBe(false);

    // Retry only applies to deliveries that used every attempt.
    const retrying = await prisma.webhookDelivery.create({ data: { webhookId: id, event: "LEASE_REVOKED", payload: "{}", attempt: 2, maxAttempts: 5 } });
    expect((await request(app).post(`${base}/${id}/deliveries/${retrying.id}/retry`).set(as).expect(409)).body.error).toBe("STILL_RETRYING");
    const gaveUp = await prisma.webhookDelivery.create({ data: { webhookId: id, event: "LEASE_REVOKED", payload: "{}", attempt: 5, maxAttempts: 5, statusCode: 500 } });
    receiverStatus = 200;
    const retried = await request(app).post(`${base}/${id}/deliveries/${gaveUp.id}/retry`).set(as).expect(200);
    expect(retried.body).toMatchObject({ ok: true, statusCode: 200, attempt: 6, maxAttempts: 6 });

    // Pausing stops tests and real deliveries; events and the note can change.
    const paused = await request(app).patch(`${base}/${id}`).set(as).send({ isActive: false, events: ["LEASE_REVOKED", "SECRET_CREATED"], description: "On-call bridge" }).expect(200);
    expect(paused.body).toMatchObject({ isActive: false, events: ["LEASE_REVOKED", "SECRET_CREATED"], description: "On-call bridge" });
    expect((await request(app).post(`${base}/${id}/test`).set(as).expect(409)).body.error).toBe("WEBHOOK_PAUSED");
    await request(app).post("/api/secrets").set(as).send({ projectId, environment: "dev", key: "PAUSED_HOOK_KEY", value: "x" }).expect(201);
    expect(await prisma.webhookDelivery.count({ where: { webhookId: id, event: "SECRET_CREATED" } })).toBe(0);
    await request(app).patch(`${base}/${id}`).set(as).send({}).expect(400);

    await request(app).delete(`${base}/${id}`).set(as).expect(200);
    const actions = (await prisma.auditLog.findMany({ where: { targetId: id }, select: { action: true } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["WEBHOOK_ENDPOINT_CREATED", "WEBHOOK_SECRET_ROTATED", "WEBHOOK_ENDPOINT_UPDATED", "WEBHOOK_ENDPOINT_DELETED"]));
  });

  it("exposes Prometheus metrics keyed by route template (never raw ids)", async () => {
    await request(app).get("/api/health").expect(200);
    await request(app).get("/api/health").expect(200);

    const metrics = await request(app).get("/metrics").expect(200);
    expect(metrics.text).toContain("# TYPE aegislease_http_requests_total counter");
    expect(metrics.text).toContain('route="/api/health"');
    expect(metrics.text).toContain("# TYPE aegislease_http_request_duration_ms histogram");
    expect(metrics.text).toContain('le="100"');
    expect(metrics.text).toContain("aegislease_process_uptime_seconds");

    // Unmatched 404 paths collapse into the bounded "unmatched" bucket.
    await request(app).get(`/api/does-not-exist-${runSuffix}`).expect(404);
    const after = await request(app).get("/metrics").expect(200);
    expect(after.text).toContain('route="unmatched"');
  });

  it("refuses production boot on public development defaults (fail-fast)", async () => {
    const { assertProductionSecretSafety } = await import("../src/config/env");

    expect(() =>
      assertProductionSecretSafety(
        {
          JWT_SECRET: "aegislease-dev-jwt-secret-change-in-production-9f8e7d6c5b4a",
          AEGIS_MASTER_KEK: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        },
        "production"
      )
    ).toThrow(/AEGIS_MASTER_KEK/);

    expect(() =>
      assertProductionSecretSafety(
        {
          JWT_SECRET: "replace-with-strong-random-jwt-secret",
          AEGIS_MASTER_KEK: crypto.randomBytes(32).toString("hex"),
        },
        "production"
      )
    ).toThrow(/JWT_SECRET/);

    // Real secrets pass; dev environment never trips the guard.
    const realKek = crypto.randomBytes(32).toString("hex");
    expect(() =>
      assertProductionSecretSafety(
        { JWT_SECRET: "a-strong-production-jwt-secret-value-0123456789", AEGIS_MASTER_KEK: realKek },
        "production"
      )
    ).not.toThrow();
    expect(() =>
      assertProductionSecretSafety(
        {
          JWT_SECRET: "aegislease-dev-jwt-secret-change-in-production-9f8e7d6c5b4a",
          AEGIS_MASTER_KEK: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        },
        "test"
      )
    ).not.toThrow();
  });
});
