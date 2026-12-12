import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { reapOrRevokeLease } from "../src/modules/leases/lease.service";
import * as provisioner from "../src/modules/leases/pg-provisioner";
import { runDueRevocationDrills } from "../src/modules/leases/revocation-drill";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

async function roleExists(name: string) {
  const c = new Client({ connectionString: env.SANDBOX_TARGET_DATABASE_URL });
  await c.connect();
  try { return Boolean((await c.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [name])).rowCount); } finally { await c.end(); }
}

describe("Revocation drills", () => {
  const s = Date.now().toString(36);
  let token = "";
  let orgId = "";
  let projectId = "";
  let targetId = "";
  let readerToken = "";

  beforeAll(async () => {
    const owner = await request(app).post("/api/auth/register").send({
      email: `drill-owner-${s}@aegislease.dev`, password: "DrillOwnerPass77!", name: "Drill Owner", organizationName: `DrillOrg-${s}`,
    }).expect(201);
    token = owner.body.accessToken;
    orgId = owner.body.organization.id;
    await prisma.organization.update({ where: { id: orgId }, data: { planTier: "SHIELD" } });
    const reader = await request(app).post("/api/auth/register").send({
      email: `drill-reader-${s}@aegislease.dev`, password: "DrillReaderPass77!", name: "Drill Reader",
    }).expect(201);
    readerToken = reader.body.accessToken;
    await request(app).post(`/api/orgs/${orgId}/members`).set("Authorization", `Bearer ${token}`)
      .send({ email: `drill-reader-${s}@aegislease.dev`, role: "READER" }).expect(201);
    const project = await request(app).post("/api/projects").set("Authorization", `Bearer ${token}`)
      .send({ organizationId: orgId, name: `drills-${s}` }).expect(201);
    projectId = project.body.id;
    const target = await request(app).post(`/api/projects/${projectId}/db-targets`).set("Authorization", `Bearer ${token}`)
      .send({ name: "dev-postgres", environment: "dev", adminConnectionUrl: env.SANDBOX_TARGET_DATABASE_URL }).expect(201);
    targetId = target.body.id;
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => undefined);
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  const base = () => `/api/projects/${projectId}/db-targets/${targetId}`;

  it("runs a drill that opens a session, revokes it, and proves the login stopped working", async () => {
    await request(app).post(`${base()}/drills`).set("Authorization", `Bearer ${readerToken}`).expect(403);
    const drill = (await request(app).post(`${base()}/drills`).set("Authorization", `Bearer ${token}`).expect(201)).body;
    expect(drill).toMatchObject({ ok: true, failedStep: null, error: null, trigger: "manual", sessionsEnded: 1 });
    expect(drill.receiptId).toMatch(/^rcpt_/);

    const lease = await prisma.lease.findUniqueOrThrow({ where: { id: drill.leaseId } });
    expect(lease).toMatchObject({ status: "REVOKED", issuedTo: "system:revocation-drill", revocationReason: "revocation_drill", scope: "READ_ONLY" });
    expect(await roleExists(lease.pgRoleName!)).toBe(false);

    const list = (await request(app).get(`${base()}/drills`).set("Authorization", `Bearer ${readerToken}`).expect(200)).body;
    expect(list.settings).toMatchObject({ enabled: false, lastOk: true, running: false });
    expect(list.drills[0].id).toBe(drill.id);
    expect(await prisma.auditLog.count({ where: { organizationId: orgId, action: "REVOCATION_DRILL_PASSED", targetId } })).toBe(1);
    // Drill logins don't fire LEASE_REVOKED webhooks, but still get a receipt.
    expect(await prisma.revocationReceipt.count({ where: { leaseId: drill.leaseId } })).toBe(1);
  });

  it("runs on schedule only when enabled and due", async () => {
    await request(app).put(`${base()}/drill-settings`).set("Authorization", `Bearer ${readerToken}`).send({ enabled: true }).expect(403);
    await request(app).put(`${base()}/drill-settings`).set("Authorization", `Bearer ${token}`).send({ enabled: true, intervalHours: 5 }).expect(400);
    const settings = (await request(app).put(`${base()}/drill-settings`).set("Authorization", `Bearer ${token}`)
      .send({ enabled: true, intervalHours: 24, blocksLeases: true }).expect(200)).body;
    expect(settings).toMatchObject({ enabled: true, intervalHours: 24, blocksLeases: true });

    // The manual drill a moment ago counts, so nothing is due yet.
    const before = await prisma.revocationDrill.count({ where: { databaseTargetId: targetId } });
    await runDueRevocationDrills();
    expect(await prisma.revocationDrill.count({ where: { databaseTargetId: targetId } })).toBe(before);

    await prisma.databaseTarget.update({ where: { id: targetId }, data: { drillLastRunAt: new Date(Date.now() - 25 * 3_600_000) } });
    await runDueRevocationDrills();
    const latest = await prisma.revocationDrill.findFirstOrThrow({ where: { databaseTargetId: targetId }, orderBy: { startedAt: "desc" } });
    expect(latest).toMatchObject({ trigger: "schedule", ok: true });
  });

  it("records a failed revoke, alerts, and pauses new leases until a drill passes again", async () => {
    const fault = vi.spyOn(provisioner, "revokeDynamicPostgresRole").mockImplementationOnce(async () => {
      throw new Error("Lease sessions have not drained");
    });
    let drill: { ok: boolean; failedStep: string; error: string; leaseId: string };
    try {
      drill = (await request(app).post(`${base()}/drills`).set("Authorization", `Bearer ${token}`).expect(201)).body;
    } finally {
      fault.mockRestore();
    }
    expect(drill).toMatchObject({ ok: false, failedStep: "revoke" });
    expect(drill.error).toMatch(/pg_signal_backend/);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { organizationId: orgId, action: "REVOCATION_DRILL_FAILED", targetId } });
    expect(audit.metadata).toMatchObject({ failedStep: "revoke", targetName: "dev-postgres" });
    const inbox = (await request(app).get(`/api/projects/${projectId}/inbox`).set("Authorization", `Bearer ${token}`).expect(200)).body;
    expect(inbox.items.find((i: { id: string }) => i.id === `drill:${targetId}`)).toMatchObject({ kind: "drill_failed", severity: "critical" });

    const blocked = await request(app).post("/api/leases").set("Authorization", `Bearer ${token}`)
      .send({ projectId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 120 }).expect(409);
    expect(blocked.body.error).toBe("DRILL_FAILED");

    // The test login is still pending cleanup; the reaper would finish it. Do that, then pass a drill again.
    await reapOrRevokeLease(drill.leaseId, "REVOKED", "test:cleanup", "revocation_drill");
    await request(app).post(`${base()}/drills`).set("Authorization", `Bearer ${token}`).expect(201)
      .expect((r) => expect(r.body.ok).toBe(true));
    await request(app).post("/api/leases").set("Authorization", `Bearer ${token}`)
      .send({ projectId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 120 }).expect(201);
  });
});
