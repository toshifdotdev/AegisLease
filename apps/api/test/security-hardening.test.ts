import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { recordAuditEvent } from "../src/modules/audit/audit.service";
import { issueSessionTokens } from "../src/modules/auth/oidc.service";
import { lockWorkspacePlan } from "../src/modules/billing/plan-lock";
import { totpCodeAt } from "../src/modules/auth/totp";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();
const password = "HardeningTestOnly42!";
const orgs: string[] = [];
const users: string[] = [];
const envelope = { ciphertext: "", iv: "", authTag: "", encryptedDek: "", dekIv: "", dekAuthTag: "" };

afterAll(async () => {
  await prisma.auditLog.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await leaseReaperQueue.close();
  await redis.quit();
  await prisma.$disconnect();
});

async function person() {
  const email = `hardening-${randomUUID()}@example.test`;
  const { body } = await request(app).post("/api/auth/register").send({
    email, password, name: "Person", organizationName: `Hardening ${randomUUID().slice(0, 8)}`,
  }).expect(201);
  orgs.push(body.organization.id);
  users.push(body.user.id);
  await prisma.user.update({ where: { id: body.user.id }, data: { emailVerified: true } });
  // Spark has three seats; these tests add more teammates.
  await prisma.organization.update({ where: { id: body.organization.id }, data: { planTier: "SHIELD" } });
  return {
    email, userId: body.user.id as string, organizationId: body.organization.id as string,
    refreshToken: body.refreshToken as string, auth: { Authorization: `Bearer ${body.accessToken}` },
  };
}

async function withTwoFactor() {
  const p = await person();
  const enroll = await request(app).post("/api/auth/2fa/enroll").set(p.auth).expect(201);
  await request(app).post("/api/auth/2fa/confirm").set(p.auth).send({ code: totpCodeAt(enroll.body.secret) }).expect(200);
  return { ...p, secret: enroll.body.secret as string };
}

describe("sessions and second factors", () => {
  it("rotates a refresh token once, even when two requests race with it", async () => {
    const { refreshToken } = await person();
    const results = await Promise.all([0, 1].map(() => request(app).post("/api/auth/refresh").send({ refreshToken })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it("accepts an authenticator code for one sign-in only", async () => {
    const { email, secret } = await withTwoFactor();
    // A step later than the confirmation code, so the first sign-in isn't refused as a replay of it.
    const code = totpCodeAt(secret, Date.now() + 30_000);
    await request(app).post("/api/auth/login").send({ email, password, totpCode: code }).expect(200);
    const replay = await request(app).post("/api/auth/login").send({ email, password, totpCode: code }).expect(401);
    expect(replay.body.error).toBe("TWO_FACTOR_INVALID");
  });

  it("asks for the second factor after identity-provider sign-in, and lets a ticket open one session", async () => {
    const { userId, email, secret } = await withTwoFactor();
    const result = await issueSessionTokens({ id: userId, email, name: "Person" });
    expect(result).not.toHaveProperty("accessToken");
    const ticket = (result as { twoFactorTicket: string }).twoFactorTicket;
    await request(app).post("/api/auth/2fa/sso").send({ ticket, totpCode: "000000" }).expect(401);
    const done = await request(app).post("/api/auth/2fa/sso").send({ ticket, totpCode: totpCodeAt(secret, Date.now() - 30_000) }).expect(200);
    await request(app).get("/api/auth/me").set("Authorization", `Bearer ${done.body.accessToken}`).expect(200);
    const again = await request(app).post("/api/auth/2fa/sso").send({ ticket, totpCode: totpCodeAt(secret) }).expect(401);
    expect(again.body.error).toBe("TWO_FACTOR_TICKET_INVALID");
  });

  it("refuses machine tokens in the live audit stream's query string", async () => {
    const { organizationId, auth } = await person();
    const pat = await request(app).post(`/api/orgs/${organizationId}/tokens`).set(auth).send({ name: "cli", expiresInDays: 7 }).expect(201);
    await request(app).get(`/api/orgs/${organizationId}/audit/stream?token=${pat.body.rawToken}`).expect(401);
  });
});

describe("membership and machine credentials", () => {
  it("ends a removed member's CLI, service and proxy tokens", async () => {
    const owner = await person();
    const dev = await person();
    const { organizationId } = owner;
    await request(app).post(`/api/orgs/${organizationId}/members`).set(owner.auth).send({ email: dev.email, role: "DEVELOPER" }).expect(201);
    const { id: projectId, environments: [envDev] } = await prisma.project.create({
      data: { organizationId, name: "Removal", environments: { create: { name: "dev" } } }, include: { environments: true },
    });
    await request(app).post(`/api/orgs/${organizationId}/tokens`).set(dev.auth).send({ name: "cli", expiresInDays: 7 }).expect(201);
    const st = await request(app).post(`/api/projects/${projectId}/service-tokens`).set(dev.auth)
      .send({ name: "ci", environment: "dev", allowDynamicDb: false, expiresInDays: 7 }).expect(201);
    const proxy = await prisma.lease.create({ data: {
      organizationId, projectId, environmentId: envDev!.id, type: "SCOPED_PROXY", issuedTo: dev.email,
      createdByUserId: dev.userId, ttlSeconds: 600, expiresAt: new Date(Date.now() + 600_000),
    } });

    await request(app).delete(`/api/orgs/${organizationId}/members/${dev.userId}`).set(owner.auth).expect(200);

    expect(await prisma.apiToken.count({ where: { organizationId, userId: dev.userId, revokedAt: null } })).toBe(0);
    expect(await prisma.serviceToken.count({ where: { organizationId, createdByUserId: dev.userId, revokedAt: null } })).toBe(0);
    expect((await prisma.lease.findUniqueOrThrow({ where: { id: proxy.id } })).status).toBe("REVOKED");
    await request(app).get(`/api/orgs/${organizationId}/projects`).set("x-api-key", st.body.rawToken).expect(401);
  });

  it("stops a production service token when its creator is no longer an admin", async () => {
    const owner = await person();
    const admin = await person();
    const { organizationId } = owner;
    await request(app).post(`/api/orgs/${organizationId}/members`).set(owner.auth).send({ email: admin.email, role: "ADMIN" }).expect(201);
    const { id: projectId } = await prisma.project.create({
      data: { organizationId, name: "Demotion", environments: { create: { name: "prod" } } },
    });
    const st = await request(app).post(`/api/projects/${projectId}/service-tokens`).set(admin.auth)
      .send({ name: "deploy", environment: "prod", allowDynamicDb: false, expiresInDays: 7 }).expect(201);
    await request(app).get(`/api/orgs/${organizationId}/projects`).set("x-api-key", st.body.rawToken).expect(200);
    await request(app).patch(`/api/orgs/${organizationId}/members/${admin.userId}`).set(owner.auth).send({ role: "DEVELOPER" }).expect(200);
    await request(app).get(`/api/orgs/${organizationId}/projects`).set("x-api-key", st.body.rawToken).expect(401);
  });

  it("doesn't let a CLI token mint more tokens", async () => {
    const { organizationId, auth } = await person();
    const pat = await request(app).post(`/api/orgs/${organizationId}/tokens`).set(auth).send({ name: "cli", expiresInDays: 7 }).expect(201);
    await request(app).post(`/api/orgs/${organizationId}/tokens`).set("x-api-key", pat.body.rawToken)
      .send({ name: "offspring", expiresInDays: 365 }).expect(403);
  });
});

describe("approvals, history and visibility", () => {
  it("doesn't let a requester extend a lease past what the reviewer approved", async () => {
    const owner = await person();
    const dev = await person();
    const { organizationId } = owner;
    await request(app).post(`/api/orgs/${organizationId}/members`).set(owner.auth).send({ email: dev.email, role: "DEVELOPER" }).expect(201);
    const { id: projectId, environments: [prod] } = await prisma.project.create({
      data: { organizationId, name: "Approval", environments: { create: { name: "prod" } } }, include: { environments: true },
    });
    const lease = await prisma.lease.create({ data: {
      organizationId, projectId, environmentId: prod!.id, type: "STATIC_ENV_BUNDLE", issuedTo: `jit:${dev.email}`,
      createdByUserId: dev.userId, ttlSeconds: 300, expiresAt: new Date(Date.now() + 300_000),
    } });
    await prisma.accessRequest.create({ data: {
      organizationId, projectId, environmentName: "prod", requestedByUserId: dev.userId, requestedTtlSeconds: 300,
      reason: "Synthetic approval", status: "APPROVED", issuedLeaseId: lease.id,
    } });
    const refused = await request(app).post(`/api/leases/${lease.id}/renew`).set(dev.auth).send({ additionalSeconds: 1800 }).expect(403);
    expect(refused.body.error).toBe("APPROVED_LEASE_NOT_RENEWABLE");
  });

  it("leaves audit retention to owners", async () => {
    const owner = await person();
    const admin = await person();
    const { organizationId } = owner;
    await request(app).post(`/api/orgs/${organizationId}/members`).set(owner.auth).send({ email: admin.email, role: "ADMIN" }).expect(201);
    await request(app).patch(`/api/orgs/${organizationId}/audit/retention`).set(admin.auth).send({ auditRetentionDays: 7 }).expect(403);
    await request(app).patch(`/api/orgs/${organizationId}/audit/retention`).set(owner.auth).send({ auditRetentionDays: 30 }).expect(200);
  });

  it("shows readers only a webhook's host, and no delivery bodies", async () => {
    const owner = await person();
    const reader = await person();
    const { organizationId } = owner;
    await request(app).post(`/api/orgs/${organizationId}/members`).set(owner.auth).send({ email: reader.email, role: "READER" }).expect(201);
    const { id: projectId } = await prisma.project.create({ data: { organizationId, name: "Hooks" } });
    const hook = await prisma.projectWebhook.create({ data: {
      organizationId, projectId, url: "https://hooks.slack.example/services/T000/B000/secretpart", events: ["SECRET_CREATED"], ...envelope,
    } });
    const seen = await request(app).get(`/api/projects/${projectId}/webhooks`).set(reader.auth).expect(200);
    expect(seen.body.webhooks[0]).toMatchObject({ url: "https://hooks.slack.example", urlPathHidden: true });
    await request(app).get(`/api/projects/${projectId}/webhooks/${hook.id}/deliveries`).set(reader.auth).expect(403);
    const full = await request(app).get(`/api/projects/${projectId}/webhooks`).set(owner.auth).expect(200);
    expect(full.body.webhooks[0].url).toContain("secretpart");
  });
});

describe("public sandbox", () => {
  it("bounds what one unauthenticated query can make the API hold", async () => {
    const { body: lease } = await request(app).post("/api/sandbox/lease").send({ ttlSeconds: 30 }).expect(201);
    const run = (sql: string, username = lease.username as string) =>
      request(app).post("/api/sandbox/query").send({ leaseId: lease.leaseId, username, password: lease.password, sql });

    const big = await run("SELECT repeat('x', 3000000) AS big").expect(200);
    expect(big.body).toMatchObject({ allowed: false, pgErrorCode: "RESULT_TOO_LARGE" });
    const many = await run("SELECT g FROM generate_series(1, 500) AS g").expect(200);
    expect(many.body.rows).toHaveLength(50);
    expect(many.body.rowCount).toBe(500);
    // One statement per request, so the time limit can't be switched off first.
    const stacked = await run("SET statement_timeout = 0; SELECT 1").expect(200);
    expect(stacked.body).toMatchObject({ allowed: false, pgErrorCode: "42601" });
    // Another lease's login can't be run under this lease's name in the public audit trail.
    await run("SELECT 1", "lease_000000000000").expect(404);
  });
});

describe("concurrent writes", () => {
  it("doesn't deadlock an audit entry against a transaction holding the plan lock", async () => {
    const { organizationId } = await person();
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    // A secret save: plan lock first, audit entry last.
    const holder = prisma.$transaction(async (tx) => {
      await lockWorkspacePlan(tx, organizationId);
      await gate;
      await recordAuditEvent({ organizationId, actor: "holder", action: "SECRET_CREATED" }, tx);
    });
    await pause(300);
    // A drill schedule change: its own audit transaction, started while the plan lock is held.
    const appender = recordAuditEvent({ organizationId, actor: "appender", action: "REVOCATION_DRILL_SETTINGS_UPDATED" });
    await pause(300);
    release();
    await expect(Promise.all([holder, appender])).resolves.toBeDefined();
    expect(await prisma.auditLog.count({ where: { organizationId, actor: { in: ["holder", "appender"] } } })).toBe(2);
  });
});

describe("review and production access rules", () => {
  const ask = (auth: Record<string, string>, projectId: string, environment: string) =>
    request(app).post("/api/access-requests").set(auth).send({
      projectId, environment, leaseType: "STATIC_ENV_BUNDLE", scope: "READ_ONLY", requestedTtlSeconds: 300,
      reason: "Exercise the review rules",
    });

  it("keeps readers out of production databases unless a reviewer approves", async () => {
    const owner = await person();
    const reader = await person();
    const { organizationId } = owner;
    await request(app).post(`/api/orgs/${organizationId}/members`).set(owner.auth).send({ email: reader.email, role: "READER" }).expect(201);
    const projectId = (await request(app).post("/api/projects").set(owner.auth).send({ organizationId, name: "Readers" }).expect(201)).body.id;

    const direct = await request(app).post("/api/leases").set(reader.auth)
      .send({ projectId, environment: "prod", scope: "READ_ONLY", ttlSeconds: 60 }).expect(403);
    expect(direct.body.error).toBe("INSUFFICIENT_ROLE");
    await ask(reader.auth, projectId, "prod").expect(201);
  });

  it("lets an owner approve their own request only when nobody else can", async () => {
    const owner = await person();
    const { organizationId } = owner;
    const projectId = (await request(app).post("/api/projects").set(owner.auth).send({ organizationId, name: "Solo" }).expect(201)).body.id;
    const review = (id: string) => request(app).post(`/api/access-requests/${id}/review`).set(owner.auth).send({ decision: "APPROVED" });

    const alone = (await ask(owner.auth, projectId, "dev").expect(201)).body.id as string;
    await review(alone).expect(200);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { organizationId, action: "ACCESS_REQUEST_APPROVED", targetId: alone } });
    expect(audit.metadata).toMatchObject({ selfApproved: true });

    const admin = await person();
    await request(app).post(`/api/orgs/${organizationId}/members`).set(owner.auth).send({ email: admin.email, role: "ADMIN" }).expect(201);
    const withAdmin = (await ask(owner.auth, projectId, "dev").expect(201)).body.id as string;
    expect((await review(withAdmin).expect(403)).body.error).toBe("SELF_APPROVAL_FORBIDDEN");
    await request(app).post(`/api/access-requests/${withAdmin}/review`).set(admin.auth).send({ decision: "APPROVED" }).expect(200);
  });
});

describe("bulk import", () => {
  it("imports and then updates 150 keys in one request", async () => {
    const { organizationId, auth } = await person();
    const projectId = (await request(app).post("/api/projects").set(auth).send({ organizationId, name: "Bulk" }).expect(201)).body.id;
    const dotenv = (suffix: string) => Array.from({ length: 150 }, (_, i) => `BULK_KEY_${i}=value-${i}-${suffix}`).join("\n");

    const first = await request(app).post("/api/secrets/bulk-import").set(auth)
      .send({ projectId, environment: "dev", dotenvContent: dotenv("a") }).expect(201);
    expect(first.body).toMatchObject({ createdCount: 150, updatedCount: 0, skippedCount: 0 });

    const second = await request(app).post("/api/secrets/bulk-import").set(auth)
      .send({ projectId, environment: "dev", dotenvContent: dotenv("b") }).expect(201);
    expect(second.body).toMatchObject({ createdCount: 0, updatedCount: 150 });
    const secret = await prisma.secret.findFirstOrThrow({ where: { key: "BULK_KEY_7", environment: { projectId } }, include: { versions: true } });
    expect(secret.currentVersion).toBe(2);
    expect(secret.versions).toHaveLength(2);

    const kept = await request(app).post("/api/secrets/bulk-import").set(auth)
      .send({ projectId, environment: "dev", dotenvContent: dotenv("c"), overwrite: false }).expect(201);
    expect(kept.body).toMatchObject({ createdCount: 0, updatedCount: 0, skippedCount: 150 });
  });
});
