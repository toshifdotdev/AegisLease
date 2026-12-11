import crypto from "node:crypto";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { alertStalledRevocations } from "../src/modules/leases/lease.service";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";
import { canonicalJsonStringify } from "../src/utils/canonical-json";

const app = createApp();

describe("Revocation receipts and stalled revocation alerts", () => {
  const s = Date.now().toString(36);
  let token = "";
  let orgId = "";
  let projectId = "";
  let outsiderToken = "";

  beforeAll(async () => {
    const owner = await request(app).post("/api/auth/register").send({
      email: `receipt-owner-${s}@aegislease.dev`, password: "ReceiptOwnerPass77!", name: "Receipt Owner", organizationName: `ReceiptOrg-${s}`,
    }).expect(201);
    token = owner.body.accessToken;
    orgId = owner.body.organization.id;
    const outsider = await request(app).post("/api/auth/register").send({
      email: `receipt-outsider-${s}@aegislease.dev`, password: "ReceiptOutsiderPass77!", name: "Receipt Outsider", organizationName: `ReceiptOther-${s}`,
    }).expect(201);
    outsiderToken = outsider.body.accessToken;
    const project = await request(app).post("/api/projects").set("Authorization", `Bearer ${token}`)
      .send({ organizationId: orgId, name: `receipts-${s}` }).expect(201);
    projectId = project.body.id;
    await request(app).post(`/api/projects/${projectId}/db-targets`).set("Authorization", `Bearer ${token}`)
      .send({ name: "dev-postgres", environment: "dev", adminConnectionUrl: env.SANDBOX_TARGET_DATABASE_URL }).expect(201);
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => undefined);
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  const issue = () => request(app).post("/api/leases").set("Authorization", `Bearer ${token}`)
    .send({ projectId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 300 }).expect(201);

  it("signs a receipt when the database confirms a revocation, and anyone can check it offline", async () => {
    const issued = await issue();
    const leaseId = issued.body.lease.id as string;
    const held = new Client({ connectionString: issued.body.credentials.connectionUrl });
    held.on("error", () => undefined);
    await held.connect();

    const revoked = await request(app).post(`/api/leases/${leaseId}/revoke`).set("Authorization", `Bearer ${token}`)
      .send({ reason: "console_manual_revoke" }).expect(200);
    expect(revoked.body.receiptId).toMatch(/^rcpt_/);
    await held.end().catch(() => undefined);

    const doc = (await request(app).get(`/api/leases/${leaseId}/revocation-receipt`).set("Authorization", `Bearer ${token}`).expect(200)).body;
    expect(doc.receipt).toMatchObject({
      type: "aegislease.revocation-receipt", version: 1, receiptId: revoked.body.receiptId, environment: "dev",
      lease: { id: leaseId, access: "READ_ONLY", roleName: issued.body.lease.pgRoleName },
      database: { name: "dev-postgres", databaseName: new URL(env.SANDBOX_TARGET_DATABASE_URL).pathname.slice(1) },
      revocation: { outcome: "revoked", reason: "console_manual_revoke", loginDisabledFirst: true, sessionsEnded: 1,
        sessionsRemaining: 0, roleRemoved: true, roleAbsentAtCheck: true },
    });
    expect(doc.receipt.database.serverVersion).toMatch(/^\d+/);
    expect(doc.signature).toMatchObject({ alg: "Ed25519", keyId: expect.any(String), value: expect.any(String) });

    // Offline check with the public key alone, the way an auditor would.
    const keys = (await request(app).get("/api/revocation-receipts/keys").expect(200)).body.keys as Array<{ keyId: string; pem: string }>;
    const key = keys.find((k) => k.keyId === doc.signature.keyId)!;
    const bytes = Buffer.from(canonicalJsonStringify(doc.receipt));
    expect(crypto.verify(null, bytes, crypto.createPublicKey(key.pem), Buffer.from(doc.signature.value, "base64"))).toBe(true);
    expect(crypto.createHash("sha256").update(bytes).digest("hex")).toBe(doc.sha256);

    // The receipt's hash is in the audit chain.
    expect(doc.auditEntry?.entryHash).toMatch(/^[0-9a-f]{64}$/);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { organizationId: orgId, action: "REVOCATION_RECEIPT_ISSUED", targetId: leaseId } });
    expect(entry.metadata).toMatchObject({ receiptId: revoked.body.receiptId, sha256: doc.sha256 });
    const chain = await request(app).get(`/api/orgs/${orgId}/audit/verify`).set("Authorization", `Bearer ${token}`).expect(200);
    expect(chain.body.valid).toBe(true);

    // The API's own check agrees, and catches an edited receipt.
    const ok = await request(app).post("/api/revocation-receipts/verify").set("Authorization", `Bearer ${token}`).send({ document: doc }).expect(200);
    expect(ok.body).toMatchObject({ valid: true, onRecord: true });
    const edited = structuredClone(doc);
    edited.receipt.revocation.sessionsEnded = 0;
    const bad = await request(app).post("/api/revocation-receipts/verify").set("Authorization", `Bearer ${token}`).send({ document: edited }).expect(200);
    expect(bad.body).toMatchObject({ valid: false, reason: "BAD_SIGNATURE" });

    // Receipts belong to the workspace.
    await request(app).get(`/api/leases/${leaseId}/revocation-receipt`).set("Authorization", `Bearer ${outsiderToken}`).expect(403);
    const list = await request(app).get(`/api/projects/${projectId}/leases`).set("Authorization", `Bearer ${token}`).expect(200);
    expect(list.body.leases.find((l: { id: string }) => l.id === leaseId).receipt.id).toBe(revoked.body.receiptId);
  });

  it("alerts once when a revocation stays unconfirmed, and makes it critical in the Inbox", async () => {
    const issued = await issue();
    const leaseId = issued.body.lease.id as string;
    // Simulate a revocation that was asked for 20 minutes ago and never confirmed.
    await prisma.lease.update({ where: { id: leaseId }, data: {
      status: "REVOKING", revocationReason: "incident", cleanupActor: "ops@example.test",
      cleanupRequestedAt: new Date(Date.now() - 20 * 60_000), cleanupAttemptedAt: new Date(Date.now() - 60_000),
    } });
    await request(app).get(`/api/leases/${leaseId}/revocation-receipt`).set("Authorization", `Bearer ${token}`).expect(404)
      .expect((r) => expect(r.body.error).toBe("RECEIPT_PENDING"));

    expect(await alertStalledRevocations()).toBeGreaterThanOrEqual(1);
    expect(await alertStalledRevocations()).toBe(0);
    const alerts = await prisma.auditLog.findMany({ where: { action: "LEASE_REVOCATION_STALLED", targetId: leaseId } });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.metadata).toMatchObject({ reason: "incident", environment: "dev", minutesPending: 20 });

    const inbox = await request(app).get(`/api/projects/${projectId}/inbox`).set("Authorization", `Bearer ${token}`).expect(200);
    const item = inbox.body.items.find((i: { id: string }) => i.id === `cleanup:${leaseId}`);
    expect(item).toMatchObject({ kind: "unconfirmed_revocation", severity: "critical", stalled: true });

    // Once it is confirmed, the receipt records how long it took.
    await request(app).post(`/api/leases/${leaseId}/revoke`).set("Authorization", `Bearer ${token}`).send({}).expect(200);
    const doc = (await request(app).get(`/api/leases/${leaseId}/revocation-receipt`).set("Authorization", `Bearer ${token}`).expect(200)).body;
    expect(doc.receipt.revocation.secondsToConfirm).toBeGreaterThanOrEqual(20 * 60 - 5);
    expect(doc.receipt.revocation.requestedBy).toBe("ops@example.test");
  });
});
