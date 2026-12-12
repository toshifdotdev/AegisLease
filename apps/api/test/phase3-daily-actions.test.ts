import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

type InboxItem = { id: string; kind: string; severity: string; reviewable?: boolean; mine?: boolean; request?: Record<string, unknown> };

describe("Phase 3: shorter approvals, one-call Inbox, kill switch preview", () => {
  const s = Date.now().toString(36);
  const devEmail = `p3-dev-${s}@aegislease.dev`;
  let ownerToken = "";
  let devToken = "";
  let orgId = "";
  let projectId = "";
  const issued: string[] = [];

  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const inbox = async (token: string) =>
    (await request(app).get(`/api/projects/${projectId}/inbox`).set(as(token)).expect(200)).body as { canReview: boolean; items: InboxItem[] };
  const ask = (ttl: number, scope = "READ_WRITE") => request(app).post("/api/access-requests").set(as(devToken))
    .send({ projectId, environment: "prod", scope, requestedTtlSeconds: ttl, reason: "INC-77 reconcile payouts" }).expect(201);
  const review = (id: string, body: Record<string, unknown>) =>
    request(app).post(`/api/access-requests/${id}/review`).set(as(ownerToken)).send(body);

  beforeAll(async () => {
    const owner = await request(app).post("/api/auth/register").send({
      email: `p3-owner-${s}@aegislease.dev`, password: "PhaseThreeOwner88!", name: "Phase Owner", organizationName: `PhaseThree-${s}`,
    }).expect(201);
    ownerToken = owner.body.accessToken;
    orgId = owner.body.organization.id;
    await prisma.organization.update({ where: { id: orgId }, data: { planTier: "SHIELD" } });
    const dev = await request(app).post("/api/auth/register").send({ email: devEmail, password: "PhaseThreeDev88!", name: "Phase Dev" }).expect(201);
    devToken = dev.body.accessToken;
    await request(app).post(`/api/orgs/${orgId}/members`).set(as(ownerToken)).send({ email: devEmail, role: "DEVELOPER" }).expect(201);

    projectId = (await request(app).post("/api/projects").set(as(ownerToken)).send({ organizationId: orgId, name: `p3-${s}` }).expect(201)).body.id;
    for (const environment of ["prod", "dev"]) {
      await request(app).post(`/api/projects/${projectId}/db-targets`).set(as(ownerToken))
        .send({ name: `${environment}-pg`, environment, adminConnectionUrl: env.SANDBOX_TARGET_DATABASE_URL }).expect(201);
    }
  });

  afterAll(async () => {
    for (const id of issued) {
      await request(app).post(`/api/leases/${id}/revoke`).set(as(ownerToken)).send({ reason: "test_cleanup" }).catch(() => undefined);
    }
    const left = await prisma.lease.findMany({ where: { projectId, status: { in: ["ACTIVE", "REVOKING"] } }, select: { id: true } });
    for (const { id } of left) await request(app).post(`/api/leases/${id}/revoke`).set(as(ownerToken)).send({}).catch(() => undefined);
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("approves for less time than requested, and never for more", async () => {
    const req = (await ask(1800)).body;
    const approved = await review(req.id, { decision: "APPROVED", approvedTtlSeconds: 300, reviewNote: "Enough for the fix" }).expect(200);
    expect(approved.body.approvedTtlSeconds).toBe(300);
    const lease = await prisma.lease.findUniqueOrThrow({ where: { id: approved.body.issuedLeaseId } });
    issued.push(lease.id);
    expect(lease.ttlSeconds).toBe(300);
    expect(lease.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(300_000);

    const short = (await ask(600)).body;
    const tooLong = await review(short.id, { decision: "APPROVED", approvedTtlSeconds: 900 }).expect(400);
    expect(tooLong.body.error).toBe("APPROVAL_LONGER_THAN_REQUEST");
    expect((await prisma.accessRequest.findUniqueOrThrow({ where: { id: short.id } })).status).toBe("PENDING");
    await review(short.id, { decision: "DENIED" }).expect(200);
  });

  it("lets only one of two simultaneous approvals issue a lease", async () => {
    const req = (await ask(600, "READ_ONLY")).body;
    const before = await prisma.lease.count({ where: { projectId, issuedTo: `jit:${devEmail}` } });
    const results = await Promise.all([review(req.id, { decision: "APPROVED" }), review(req.id, { decision: "APPROVED" })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const after = await prisma.lease.count({ where: { projectId, issuedTo: `jit:${devEmail}` } });
    expect(after - before).toBe(1);
    issued.push(results.find((r) => r.status === 200)!.body.issuedLeaseId);
  });

  it("puts reviews, credentials to collect, canary trips, cleanups and drift in one Inbox call", async () => {
    // Approved earlier and not yet collected: waiting for the requester only.
    const devInbox = await inbox(devToken);
    const ready = devInbox.items.filter((i) => i.kind === "ready_to_claim");
    expect(ready.length).toBeGreaterThanOrEqual(1);
    expect(ready.some((i) => i.request?.approvedTtlSeconds === 300)).toBe(true);
    expect((await inbox(ownerToken)).items.some((i) => i.kind === "ready_to_claim")).toBe(false);

    const claimId = String(ready[0]!.request!.id);
    await request(app).post(`/api/access-requests/${claimId}/claim`).set(as(devToken)).expect(200);
    expect((await prisma.accessRequest.findUniqueOrThrow({ where: { id: claimId } })).claimedAt).not.toBeNull();
    expect((await inbox(devToken)).items.some((i) => i.id === `claim:${claimId}`)).toBe(false);

    // A pending request is reviewable by the owner, and shown as the developer's own.
    const pending = (await ask(900)).body;
    const ownerView = (await inbox(ownerToken)).items.find((i) => i.id === `request:${pending.id}`);
    expect(ownerView).toMatchObject({ kind: "access_request", reviewable: true, mine: false });
    const devView = (await inbox(devToken)).items.find((i) => i.id === `request:${pending.id}`);
    expect(devView).toMatchObject({ reviewable: false, mine: true });

    // A canary trip is critical and sorts first.
    const canary = await request(app).post("/api/canaries").set(as(ownerToken))
      .send({ projectId, environment: "dev", keyName: "P3_CANARY_KEY", autoKillSwitch: false }).expect(201);
    await request(app).get(new URL(canary.body.canaryUrl).pathname).expect(403);

    // A revocation the database hasn't confirmed.
    const lease = await request(app).post("/api/leases").set(as(ownerToken)).send({ projectId, environment: "dev", ttlSeconds: 120 }).expect(201);
    await prisma.lease.update({ where: { id: lease.body.lease.id }, data: { status: "REVOKING", cleanupRequestedAt: new Date() } });

    // A secret that exists in dev only.
    await request(app).post("/api/secrets").set(as(ownerToken)).send({ projectId, environment: "dev", key: "P3_ONLY_IN_DEV", value: "x" }).expect(201);

    const all = await inbox(ownerToken);
    expect(all.canReview).toBe(true);
    expect(all.items[0]).toMatchObject({ kind: "canary_trip", severity: "critical" });
    expect(all.items.find((i) => i.id === `cleanup:${lease.body.lease.id}`)).toMatchObject({ severity: "warning" });
    // The dev-only secret (and the canary planted in dev) are missing elsewhere.
    const drift = all.items.find((i) => i.kind === "secret_drift") as InboxItem & { missing: Record<string, number> };
    expect(drift).toMatchObject({ severity: "info" });
    expect(drift.missing.dev).toBe(0);
    expect(drift.missing.prod).toBeGreaterThanOrEqual(1);
    expect(drift.missing.staging).toBe(drift.missing.prod);
    expect(JSON.stringify(all)).not.toMatch(/tokenHash|connectionUrl|password/);

    await request(app).post(`/api/leases/${lease.body.lease.id}/revoke`).set(as(ownerToken)).send({}).expect(200);
    await review(pending.id, { decision: "DENIED" }).expect(200);
  });

  it("refuses canaries over real secrets, lists trips, clears handled trips and removes only its own decoy", async () => {
    // Planting over an existing key would replace a real value with the trap URL.
    await request(app).post("/api/secrets").set(as(ownerToken)).send({ projectId, environment: "dev", key: "P3_REAL_KEY", value: "real" }).expect(201);
    const clash = await request(app).post("/api/canaries").set(as(ownerToken))
      .send({ projectId, environment: "dev", keyName: "P3_REAL_KEY", autoKillSwitch: false }).expect(409);
    expect(clash.body.error).toBe("SECRET_EXISTS");
    const real = await prisma.secret.findFirstOrThrow({ where: { key: "P3_REAL_KEY", environment: { projectId } } });
    expect(real.currentVersion).toBe(1);

    const created = await request(app).post("/api/canaries").set(as(ownerToken))
      .send({ projectId, environment: "dev", keyName: "P3_TRIP_KEY", autoKillSwitch: false }).expect(201);
    const id: string = created.body.id;
    const path = new URL(created.body.canaryUrl).pathname;
    await request(app).get(path).set("User-Agent", "scanner/1.0").expect(403);

    const list = await request(app).get(`/api/projects/${projectId}/canaries`).set(as(devToken)).expect(200);
    expect(JSON.stringify(list.body)).not.toContain("tokenHash");
    const trips = await request(app).get(`/api/canaries/${id}/trips`).set(as(devToken)).expect(200);
    expect(trips.body.trips).toHaveLength(1);
    expect(trips.body.trips[0]).toMatchObject({ userAgent: "scanner/1.0", method: "GET", killSwitch: false });

    // Only admins mark trips handled; once handled, the trip leaves the Inbox until it trips again.
    await request(app).post(`/api/canaries/${id}/acknowledge`).set(as(devToken)).expect(403);
    await request(app).post(`/api/canaries/${id}/acknowledge`).set(as(ownerToken)).expect(200);
    await request(app).post(`/api/canaries/${id}/acknowledge`).set(as(ownerToken)).expect(409);
    expect((await inbox(ownerToken)).items.some((i) => i.id === `canary:${id}`)).toBe(false);
    await request(app).get(path).expect(403);
    expect((await inbox(ownerToken)).items.some((i) => i.id === `canary:${id}`)).toBe(true);

    // Removing deletes the decoy while it still holds the trap URL...
    const removed = await request(app).delete(`/api/canaries/${id}`).set(as(ownerToken)).expect(200);
    expect(removed.body).toMatchObject({ removed: true, decoyDeleted: true });
    expect(await prisma.secret.count({ where: { key: "P3_TRIP_KEY", environment: { projectId } } })).toBe(0);
    // ...and leaves a real value someone stored under the canary's key alone.
    const other = await request(app).post("/api/canaries").set(as(ownerToken))
      .send({ projectId, environment: "dev", keyName: "P3_REUSED_KEY", autoKillSwitch: false }).expect(201);
    await request(app).post("/api/secrets").set(as(ownerToken)).send({ projectId, environment: "dev", key: "P3_REUSED_KEY", value: "now-real" }).expect(201);
    const kept = await request(app).delete(`/api/canaries/${other.body.id}`).set(as(ownerToken)).expect(200);
    expect(kept.body.decoyDeleted).toBe(false);
    expect(await prisma.secret.count({ where: { key: "P3_REUSED_KEY", environment: { projectId } } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { projectId, action: { in: ["CANARY_ACKNOWLEDGED", "CANARY_REMOVED"] } } })).toBe(3);
  });

  it("lets developers revoke the non-production service tokens they created, and names revoked tokens in the audit log", async () => {
    const mint = (token: string, environment: string, name: string) =>
      request(app).post(`/api/projects/${projectId}/service-tokens`).set(as(token)).send({ environment, name }).expect(201);
    const own = (await mint(devToken, "dev", "dev-ci")).body;
    const prod = (await mint(ownerToken, "prod", "prod-deploy")).body;
    const ownersDev = (await mint(ownerToken, "dev", "owner-dev")).body;

    // The developer's own dev token, yes; the owner's tokens, no.
    await request(app).delete(`/api/projects/${projectId}/service-tokens/${own.id}`).set(as(devToken)).expect(200);
    await request(app).delete(`/api/projects/${projectId}/service-tokens/${own.id}`).set(as(devToken)).expect(409);
    await request(app).delete(`/api/projects/${projectId}/service-tokens/${prod.id}`).set(as(devToken)).expect(403);
    await request(app).delete(`/api/projects/${projectId}/service-tokens/${ownersDev.id}`).set(as(devToken)).expect(403);
    await request(app).delete(`/api/projects/${projectId}/service-tokens/${prod.id}`).set(as(ownerToken)).expect(200);

    // Service tokens can't manage service tokens at all.
    await request(app).delete(`/api/projects/${projectId}/service-tokens/${ownersDev.id}`).set(as(own.rawToken)).expect(403);

    const listed = await request(app).get(`/api/projects/${projectId}/service-tokens`).set(as(devToken)).expect(200);
    const mine = listed.body.serviceTokens.find((t: { id: string }) => t.id === own.id);
    expect(mine).toMatchObject({ createdBy: { email: devEmail } });
    expect(mine.revokedAt).not.toBeNull();
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "SERVICE_TOKEN_REVOKED", targetId: own.id } });
    expect(audit.metadata).toMatchObject({ name: "dev-ci", environment: "dev" });

    const pat = await request(app).post(`/api/orgs/${orgId}/tokens`).set(as(devToken)).send({ name: "laptop" }).expect(201);
    await request(app).delete(`/api/orgs/${orgId}/tokens/${pat.body.id}`).set(as(devToken)).expect(200);
    await request(app).delete(`/api/orgs/${orgId}/tokens/${pat.body.id}`).set(as(devToken)).expect(409);
    const patAudit = await prisma.auditLog.findFirstOrThrow({ where: { action: "API_TOKEN_REVOKED", targetId: pat.body.id } });
    expect(patAudit.metadata).toMatchObject({ name: "laptop" });
  });

  it("previews the kill switch by environment and holder without revoking anything", async () => {
    const a = await request(app).post("/api/leases").set(as(ownerToken)).send({ projectId, environment: "dev", ttlSeconds: 120 }).expect(201);
    const b = await request(app).post("/api/leases").set(as(devToken)).send({ projectId, environment: "dev", ttlSeconds: 120 }).expect(201);
    issued.push(a.body.lease.id, b.body.lease.id);

    const live = await prisma.lease.count({ where: { projectId, status: { in: ["ACTIVE", "PROVISIONING", "REVOKING", "EXPIRING"] } } });
    const preview = await request(app).get(`/api/projects/${projectId}/kill-switch/preview`).set(as(ownerToken)).expect(200);
    expect(preview.body.total).toBe(live);
    expect(preview.body.byEnvironment.dev.database).toBeGreaterThanOrEqual(2);
    expect(preview.body.holders.map((h: { holder: string }) => h.holder)).toEqual(expect.arrayContaining([devEmail]));
    expect(preview.body.canRun).toBe(true);

    const devPreview = await request(app).get(`/api/projects/${projectId}/kill-switch/preview`).set(as(devToken)).expect(200);
    expect(devPreview.body.canRun).toBe(false);
    expect(await prisma.lease.count({ where: { id: { in: [a.body.lease.id, b.body.lease.id] }, status: "ACTIVE" } })).toBe(2);
  });
});
