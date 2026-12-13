import { fork } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { isLeaseRevokedInRedis, redis } from "../src/config/redis";
import { inspectLeaseTarget } from "../src/modules/leases/target-inventory";
import * as provisioner from "../src/modules/leases/pg-provisioner";
import { reapOrRevokeLease } from "../src/modules/leases/lease.service";
import {
  leaseReaperQueue,
  startLeaseReaperRuntime,
} from "../src/modules/reaper/reaper.queue";

const app = createApp();

describe("Phase 2 — Multi-Tenant Auth, RBAC, Dynamic Postgres Leases & BullMQ Reaper", () => {
  let reaperHandle: ReturnType<typeof startLeaseReaperRuntime>;
  const runSuffix = Date.now().toString(36);

  let ownerToken = "";
  let orgId = "";
  let devToken = "";
  let devPatToken = "";
  let readerToken = "";
  let readerPersonalOrgId = "";
  let projectId = "";

  beforeAll(async () => {
    // Seed a real demo table in the target Sandbox PostgreSQL (:5433)
    const adminClient = new Client({
      connectionString: env.SANDBOX_TARGET_DATABASE_URL,
    });
    await adminClient.connect();
    try {
      await adminClient.query(`
        CREATE TABLE IF NOT EXISTS sandbox_orders (
          id SERIAL PRIMARY KEY,
          order_code TEXT NOT NULL,
          amount_cents INTEGER NOT NULL
        );
        TRUNCATE TABLE sandbox_orders RESTART IDENTITY;
        INSERT INTO sandbox_orders (order_code, amount_cents)
        VALUES ('ORD-101', 4900), ('ORD-102', 12900);
      `);
    } finally {
      await adminClient.end();
    }

    reaperHandle = startLeaseReaperRuntime(reapOrRevokeLease, 1000);
  }, 20_000);

  afterAll(async () => {
    if (reaperHandle) {
      await reaperHandle.stop();
    }
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("enforces SPARK seat limits, upgrades to SHIELD, and scopes CLI PAT tokens per org", async () => {
    const ownerRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: `owner-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Acme Founder",
        organizationName: `Acme-${runSuffix}`,
      })
      .expect(201);

    ownerToken = ownerRes.body.accessToken;
    orgId = ownerRes.body.organization.id;
    expect(ownerRes.body.organization.planTier).toBe("SPARK");

    const devRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: `dev-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Aman Developer",
      })
      .expect(201);
    devToken = devRes.body.accessToken;

    const readerRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: `reader-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Riya Auditor",
      })
      .expect(201);
    readerToken = readerRes.body.accessToken;
    readerPersonalOrgId = readerRes.body.organization.id;

    const extraRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: `extra-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Noor Contractor",
      })
      .expect(201);
    expect(extraRes.body.accessToken).toBeTruthy();

    // SPARK includes 3 seats: the owner and two more. A fourth must fail with 403.
    await request(app)
      .post(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ email: `dev-${runSuffix}@aegislease.dev`, role: "DEVELOPER" })
      .expect(201);

    await request(app)
      .post(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ email: `reader-${runSuffix}@aegislease.dev`, role: "READER" })
      .expect(201);

    const sparkInvite = await request(app)
      .post(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ email: `extra-${runSuffix}@aegislease.dev`, role: "READER" })
      .expect(403);
    expect(sparkInvite.body.error).toBe("PLAN_QUOTA_EXCEEDED");

    // Upgrade organization to SHIELD tier (15 seats)
    await prisma.organization.update({
      where: { id: orgId },
      data: { planTier: "SHIELD" },
    });

    await request(app)
      .post(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ email: `extra-${runSuffix}@aegislease.dev`, role: "READER" })
      .expect(201);

    // Issue CLI Personal Access Token (agl_pat_...) for Developer
    const patRes = await request(app)
      .post(`/api/orgs/${orgId}/tokens`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ name: "aman-macbook-cli", expiresInDays: 30 })
      .expect(201);

    devPatToken = patRes.body.rawToken;
    expect(devPatToken.startsWith("agl_pat_")).toBe(true);

    const meRes = await request(app)
      .get("/api/auth/me")
      .set("x-api-key", devPatToken)
      .expect(200);
    expect(meRes.body.authType).toBe("API_TOKEN");
    expect(meRes.body.scopedOrgId).toBe(orgId);

    // Scoped CLI token must be blocked from touching another org
    await request(app)
      .post("/api/projects")
      .set("x-api-key", devPatToken)
      .send({
        organizationId: readerPersonalOrgId,
        name: "cross-tenant-attempt",
      })
      .expect(403);
  });

  it("registers an envelope-encrypted DB target, enforces RBAC scopes, and caps TTL by policy", async () => {
    const projRes = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        organizationId: orgId,
        name: `payments-${runSuffix}`,
        description: "Core billing service",
      })
      .expect(201);

    projectId = projRes.body.id;
    expect(projRes.body.environments).toHaveLength(3);

    const targetRes = await request(app)
      .post(`/api/projects/${projectId}/db-targets`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        name: "dev-postgres",
        environment: "dev",
        adminConnectionUrl: env.SANDBOX_TARGET_DATABASE_URL,
        defaultSchema: "public",
        maxLeaseTtlSeconds: 600,
      })
      .expect(201);

    expect(targetRes.body.ciphertext).toBeUndefined();
    expect(targetRes.body.adminConnectionUrl).toBeUndefined();

    const storedTarget = await prisma.databaseTarget.findUniqueOrThrow({
      where: { id: targetRes.body.id },
    });
    expect(storedTarget.ciphertext).not.toContain("aegis_admin_dev");

    await request(app).post(`/api/projects/${projectId}/db-targets`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ name: "staging-postgres", environment: "staging", adminConnectionUrl: env.SANDBOX_TARGET_DATABASE_URL })
      .expect(201);

    // READER cannot request READ_WRITE
    await request(app)
      .post("/api/leases")
      .set("Authorization", `Bearer ${readerToken}`)
      .send({
        projectId,
        environment: "dev",
        scope: "READ_WRITE",
        ttlSeconds: 60,
      })
      .expect(403);

    // DEVELOPER cannot request READ_WRITE in prod
    await request(app)
      .post("/api/leases")
      .set("x-api-key", devPatToken)
      .send({
        projectId,
        environment: "prod",
        scope: "READ_WRITE",
        ttlSeconds: 60,
      })
      .expect(403);

    // Requesting 3600s gets capped to target policy ceiling (600s)
    const cappedRes = await request(app)
      .post("/api/leases")
      .set("x-api-key", devPatToken)
      .send({
        projectId,
        environment: "dev",
        scope: "READ_ONLY",
        ttlSeconds: 3600,
      })
      .expect(201);

    expect(cappedRes.body.credentials.ttlSeconds).toBe(600);
    expect(cappedRes.body.credentials.cappedByPolicy).toBe(true);

    // Clean up this lease via self-revoke (simulating CLI Ctrl+C)
    await request(app)
      .post(`/api/leases/${cappedRes.body.lease.id}/revoke`)
      .set("x-api-key", devPatToken)
      .send({ reason: "cli_sigint_exit" })
      .expect(200);
  });

  it("enforces live PostgreSQL wire-level READ_ONLY vs READ_WRITE permissions", async () => {
    const roRes = await request(app)
      .post("/api/leases")
      .set("Authorization", `Bearer ${readerToken}`)
      .send({
        projectId,
        environment: "staging",
        scope: "READ_ONLY",
        ttlSeconds: 120,
      })
      .expect(201);

    const roClient = new Client({
      connectionString: roRes.body.credentials.connectionUrl,
    });
    await roClient.connect();
    try {
      const selectRes = await roClient.query(
        "SELECT order_code, amount_cents FROM sandbox_orders ORDER BY id ASC;"
      );
      expect(selectRes.rows).toHaveLength(2);
      expect(selectRes.rows[0]?.order_code).toBe("ORD-101");

      await expect(
        roClient.query(
          "INSERT INTO sandbox_orders (order_code, amount_cents) VALUES ('ORD-999', 100);"
        )
      ).rejects.toThrow(/permission denied/i);

      await expect(
        roClient.query("DROP TABLE sandbox_orders;")
      ).rejects.toThrow();
    } finally {
      await roClient.end().catch(() => undefined);
    }

    const rwRes = await request(app)
      .post("/api/leases")
      .set("x-api-key", devPatToken)
      .send({
        projectId,
        environment: "dev",
        scope: "READ_WRITE",
        ttlSeconds: 120,
      })
      .expect(201);

    const rwClient = new Client({
      connectionString: rwRes.body.credentials.connectionUrl,
    });
    await rwClient.connect();
    try {
      const ins = await rwClient.query(
        "INSERT INTO sandbox_orders (order_code, amount_cents) VALUES ('ORD-103', 8500) RETURNING id;"
      );
      expect(ins.rowCount).toBe(1);

      // Even READ_WRITE cannot DROP TABLE because role is not table owner/superuser
      await expect(
        rwClient.query("DROP TABLE sandbox_orders;")
      ).rejects.toThrow();
    } finally {
      await rwClient.end().catch(() => undefined);
    }
  });

  it("terminates live TCP sessions and drops all active roles on Emergency Kill Switch", async () => {
    const leaseRes = await request(app)
      .post("/api/leases")
      .set("x-api-key", devPatToken)
      .send({
        projectId,
        environment: "dev",
        scope: "READ_ONLY",
        ttlSeconds: 300,
      })
      .expect(201);

    const leaseId: string = leaseRes.body.lease.id;
    const connUrl: string = leaseRes.body.credentials.connectionUrl;

    const liveClient = new Client({ connectionString: connUrl });
    // Swallow expected fatal connection termination event emitted by pg_terminate_backend
    liveClient.on("error", () => undefined);
    await liveClient.connect();

    const okRes = await liveClient.query("SELECT 1 AS ok;");
    expect(okRes.rows[0]?.ok).toBe(1);

    const killRes = await request(app)
      .post(`/api/projects/${projectId}/kill-switch`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ reason: "suspected_credential_leak" })
      .expect(200);

    expect(killRes.body.revokedCount).toBeGreaterThanOrEqual(1);
    expect(await isLeaseRevokedInRedis(leaseId)).toBe(true);

    // Active connection must now be dead
    await expect(liveClient.query("SELECT 1;")).rejects.toThrow();
    await liveClient.end().catch(() => undefined);

    // Reconnecting with the leaked credentials must fail authentication immediately
    const reconnectClient = new Client({ connectionString: connUrl });
    await expect(reconnectClient.connect()).rejects.toThrow();
    await reconnectClient.end().catch(() => undefined);
  });

  it("automatically expires and drops dynamic Postgres roles via BullMQ delayed reaper", async () => {
    const shortRes = await request(app)
      .post("/api/leases")
      .set("x-api-key", devPatToken)
      .send({
        projectId,
        environment: "dev",
        scope: "READ_ONLY",
        ttlSeconds: 5,
      })
      .expect(201);

    const leaseId: string = shortRes.body.lease.id;
    const connUrl: string = shortRes.body.credentials.connectionUrl;

    // Works immediately at t = 0s
    const initialClient = new Client({ connectionString: connUrl });
    initialClient.on("error", () => undefined);
    await initialClient.connect();
    try {
      const countRes = await initialClient.query("SELECT COUNT(*)::int AS total FROM sandbox_orders");
      expect(countRes.rows[0]?.total).toBeGreaterThanOrEqual(2);
      await vi.waitFor(async () => {
        const lease = await prisma.lease.findUniqueOrThrow({ where: { id: leaseId } });
        expect(lease.status).toBe("EXPIRED");
      }, { timeout: 13000, interval: 100 });
      await expect(initialClient.query("SELECT 1")).rejects.toThrow();
    } finally {
      await initialClient.end().catch(() => undefined);
    }

    // Role is dropped in Postgres -> connection fails
    const expiredClient = new Client({ connectionString: connUrl });
    await expect(expiredClient.connect()).rejects.toThrow();
    await expiredClient.end().catch(() => undefined);

    // Verify SHA-256 audit log chain recorded LEASE_EXPIRED
    const expiryAudit = await prisma.auditLog.findFirst({
      where: { targetId: leaseId, action: "LEASE_EXPIRED" },
    });
    expect(expiryAudit).not.toBeNull();
    expect(expiryAudit?.entryHash).toHaveLength(64);
  }, 20_000);

  it("recovers a target role after the issuing process dies before activation", async () => {
    const target = await prisma.databaseTarget.findFirstOrThrow({ where: { projectId, environmentName: "dev" } });
    const environment = await prisma.environment.findFirstOrThrow({ where: { projectId, name: "dev" } });
    const issuedTo = "crash-fixture-" + runSuffix;
    const child = fork(join(__dirname, "fixtures", "interrupted-postgres-issuer.ts"), [JSON.stringify({
      organizationId: orgId, projectId, databaseTargetId: target.id, environmentId: environment.id, issuedTo,
    })], { execArgv: ["--import", "tsx"], stdio: ["ignore", "ignore", "inherit", "ipc"] });
    const exit = once(child, "exit");
    const ready = once(child, "message", { signal: AbortSignal.timeout(15000) });
    const db = new Client({ connectionString: env.SANDBOX_TARGET_DATABASE_URL });
    try {
      await db.connect();
      const message = await ready;
      expect(message[0]).toBe("target-committed");
      child.kill("SIGKILL");
      await exit;
      const intent = await prisma.lease.findFirstOrThrow({ where: { projectId, issuedTo } });
      expect(intent.status).toBe("PROVISIONING");
      const roles = await db.query("SELECT shobj_description(oid, 'pg_authid') AS marker FROM pg_roles WHERE rolname=$1", [intent.pgRoleName]);
      expect(roles.rows[0].marker).toBe(intent.pgOwnershipMarker);
      await reaperHandle.stop();
      await prisma.lease.update({ where: { id: intent.id }, data: { createdAt: new Date(Date.now() - 120000) } });
      reaperHandle = startLeaseReaperRuntime(reapOrRevokeLease, 1000);
      await vi.waitFor(async () => {
        expect((await prisma.lease.findUniqueOrThrow({ where: { id: intent.id } })).status).toBe("REVOKED");
      }, { timeout: 10000, interval: 100 });
      expect((await db.query("SELECT 1 FROM pg_roles WHERE rolname=$1", [intent.pgRoleName])).rowCount).toBe(0);
      await reapOrRevokeLease(intent.id, "REVOKED", "test:retry", "retry");
      expect(await prisma.auditLog.count({ where: { targetId: intent.id, action: "LEASE_REVOKED" } })).toBe(1);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await exit;
      await db.end().catch(() => undefined);
    }
  }, 35000);

  it("retains a failed cleanup decision across a target outage and finishes after recovery", async () => {
    const issued = await request(app).post("/api/leases").set("x-api-key", devPatToken)
      .send({ projectId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 120 }).expect(201);
    const id = issued.body.lease.id;
    await reaperHandle.stop();
    const original = provisioner.revokeDynamicPostgresRole;
    const fault = vi.spyOn(provisioner, "revokeDynamicPostgresRole").mockImplementationOnce(params =>
      original({ ...params, adminUrl: "postgresql://unused@127.0.0.1:1/unavailable" }));
    try {
      const pending = await request(app).post(`/api/leases/${id}/revoke`).set("x-api-key", devPatToken)
        .send({ reason: "incident" }).expect(202);
      expect(pending.body.verification).toMatchObject({ state: "PENDING", verifiedAt: null,
        requestedAt: expect.any(String), lastAttemptAt: expect.any(String) });
      expect(await prisma.lease.findUniqueOrThrow({ where: { id } })).toMatchObject({
        status: "REVOKING", cleanupActor: `dev-${runSuffix}@aegislease.dev`, revocationReason: "incident",
      });
      expect(await prisma.auditLog.count({ where: { targetId: id, action: "LEASE_REVOKED" } })).toBe(0);
    } finally {
      fault.mockRestore();
      reaperHandle = startLeaseReaperRuntime(reapOrRevokeLease, 1000);
    }
    await vi.waitFor(async () => {
      expect((await prisma.lease.findUniqueOrThrow({ where: { id } })).status).toBe("REVOKED");
    }, { timeout: 10000 });
    expect(await prisma.auditLog.count({ where: { targetId: id, action: "LEASE_REVOKED" } })).toBe(1);
  });

  it("leaves a role with a mismatched ownership marker untouched until ownership is verified", async () => {
    const issued = await request(app).post("/api/leases").set("x-api-key", devPatToken)
      .send({ projectId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 120 }).expect(201);
    const row = await prisma.lease.findUniqueOrThrow({ where: { id: issued.body.lease.id } });
    const name = provisioner.quoteIdent(row.pgRoleName!);
    const admin = new Client({ connectionString: env.SANDBOX_TARGET_DATABASE_URL });
    await admin.connect();
    try {
      await admin.query(`COMMENT ON ROLE ${name} IS 'aegislease:v1:different:lease'`);
      await expect(reapOrRevokeLease(row.id, "REVOKED", "test:operator", "manual_revoke"))
        .rejects.toThrow("ownership");
      expect((await admin.query("SELECT rolcanlogin FROM pg_roles WHERE rolname=$1", [row.pgRoleName])).rows[0].rolcanlogin).toBe(true);
      expect((await prisma.lease.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("REVOKING");
    } finally {
      await admin.query(`COMMENT ON ROLE ${name} IS ${provisioner.quoteLiteral(row.pgOwnershipMarker!)}`);
      await admin.end();
      await reapOrRevokeLease(row.id, "REVOKED", "test:retry", "retry");
    }
    expect(await prisma.auditLog.count({ where: { targetId: row.id, action: "LEASE_REVOKED" } })).toBe(1);
  });

  it("reports a role and its open connection when the isolated vault no longer has its lease", async () => {
    const issued = await request(app).post("/api/leases").set("x-api-key", devPatToken)
      .send({ projectId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 120 }).expect(201);
    const id = issued.body.lease.id;
    const held = new Client({ connectionString: issued.body.credentials.connectionUrl });
    held.on("error", () => undefined);
    await held.connect();
    // Remove only this synthetic lease to model independently restored databases.
    const row = await prisma.lease.delete({ where: { id } });
    try {
      const report = await inspectLeaseTarget(row.databaseTargetId!);
      expect(report.findings).toContainEqual({
        issue: "target_role_missing_lease", roleName: row.pgRoleName, leaseId: null, sessions: 1,
      });
      expect((await held.query("SELECT 1 AS alive")).rows[0].alive).toBe(1);
    } finally {
      await held.end();
      await prisma.lease.create({ data: row });
      await reapOrRevokeLease(id, "REVOKED", "test:operator", "fixture_complete");
    }
  });

  it("keeps a renewed lease active on a stale expiry job and makes revocation final", async () => {
    const issued = await request(app).post("/api/leases").set("x-api-key", devPatToken)
      .send({ projectId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 45 }).expect(201);
    const id = issued.body.lease.id;
    const renew = () => request(app).post(`/api/leases/${id}/renew`).set("x-api-key", devPatToken)
      .send({ additionalSeconds: 30 });
    await renew().expect(200);
    await expect(reapOrRevokeLease(id, "EXPIRED", "system:bullmq-reaper", "ttl_expired"))
      .resolves.toMatchObject({ stillActive: true });
    const db = new Client({ connectionString: issued.body.credentials.connectionUrl });
    db.on("error", () => undefined);
    await db.connect();
    try {
      const [renewal] = await Promise.all([renew(), reapOrRevokeLease(id, "REVOKED", "test:operator", "manual_revoke")]);
      expect([200, 409]).toContain(renewal.status);
      expect((await prisma.lease.findUniqueOrThrow({ where: { id } })).status).toBe("REVOKED");
      await expect(db.query("SELECT 1")).rejects.toThrow();
      await renew().expect(409);
    } finally {
      await db.end().catch(() => undefined);
    }
  });

  it("resumes offboarding one target and preserves its confirmed lease history", async () => {
    const registered = await request(app).post(`/api/projects/${projectId}/db-targets`)
      .set("Authorization", `Bearer ${ownerToken}`).send({ name: "retiring-target", environment: "dev",
        adminConnectionUrl: env.SANDBOX_TARGET_DATABASE_URL, defaultSchema: "public", maxLeaseTtlSeconds: 600 }).expect(201);
    const targetId = registered.body.id;
    const issue = () => request(app).post("/api/leases").set("x-api-key", devPatToken)
      .send({ projectId, databaseTargetId: targetId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 120 });
    const disconnect = (token: string) => request(app).post(`/api/projects/${projectId}/db-targets/${targetId}/disconnect`)
      .set("Authorization", `Bearer ${token}`);
    const lease = (await issue().expect(201)).body;
    const held = new Client({ connectionString: lease.credentials.connectionUrl });
    held.on("error", () => undefined);
    await held.connect();
    await reaperHandle.stop();
    try {
      await disconnect(readerToken).expect(403);
      const fault = vi.spyOn(provisioner, "revokeDynamicPostgresRole").mockRejectedValueOnce(new Error("offline"));
      try {
        expect((await disconnect(ownerToken).expect(202)).body.status).toBe("PENDING");
      } finally {
        fault.mockRestore();
      }
      expect(await prisma.databaseTarget.count({ where: { id: targetId } })).toBe(1);
      await issue().expect(409);
      await request(app).post(`/api/leases/${lease.lease.id}/renew`).set("x-api-key", devPatToken)
        .send({ additionalSeconds: 30 }).expect(409);
      const other = (await request(app).post("/api/leases").set("x-api-key", devPatToken)
        .send({ projectId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 120 }).expect(201)).body;
      expect(other.lease.databaseTargetId).not.toBe(targetId);
      await disconnect(ownerToken).expect(200);
      await disconnect(ownerToken).expect(200);
      await expect(held.query("SELECT 1")).rejects.toThrow();
      const fresh = new Client({ connectionString: lease.credentials.connectionUrl });
      await expect(fresh.connect()).rejects.toThrow();
      await fresh.end().catch(() => undefined);
      const listed = await request(app).get(`/api/projects/${projectId}/leases`)
        .set("Authorization", `Bearer ${ownerToken}`).expect(200);
      expect(listed.body.leases.find((row: { id: string }) => row.id === lease.lease.id).verification)
        .toMatchObject({ state: "CONFIRMED", targetId, verifiedAt: expect.any(String) });
      expect(await prisma.databaseTarget.count({ where: { id: targetId } })).toBe(0);
      expect(await prisma.auditLog.count({ where: { targetId, action: "DB_TARGET_DISCONNECTED" } })).toBe(1);
      await request(app).post(`/api/leases/${other.lease.id}/renew`).set("x-api-key", devPatToken)
        .send({ additionalSeconds: 30 }).expect(200);
      await reapOrRevokeLease(other.lease.id, "REVOKED", "test:operator", "fixture_complete");
    } finally {
      await held.end().catch(() => undefined);
      reaperHandle = startLeaseReaperRuntime(reapOrRevokeLease, 1000);
      await reaperHandle.worker.waitUntilReady();
    }
  }, 35000);

});
