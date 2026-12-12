import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

/** Runs statements on the sandbox target as its admin (the connector role). */
async function asAdmin<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: env.SANDBOX_TARGET_DATABASE_URL });
  await c.connect();
  try { return await fn(c); } finally { await c.end().catch(() => undefined); }
}

describe("Agent-safe queries, kept objects on revoke, and existing-role leases", () => {
  const s = Date.now().toString(36);
  const table = `query_orders_${s}`;
  const schema = `reporting_${s}`;
  const roRole = `reporting_ro_${s}`;
  const rwRole = `reporting_rw_${s}`;
  const adminRole = `reporting_admin_${s}`;
  const keptTable = `lease_made_${s}`;
  let ownerToken = "";
  let readerToken = "";
  let orgId = "";
  let projectId = "";
  let targetId = "";

  beforeAll(async () => {
    await asAdmin(async (c) => {
      await c.query(`CREATE TABLE ${table} (id SERIAL PRIMARY KEY, code TEXT NOT NULL)`);
      await c.query(`INSERT INTO ${table} (code) VALUES ('A-1'), ('A-2'), ('A-3')`);
      await c.query(`CREATE SCHEMA ${schema}`);
      await c.query(`CREATE TABLE ${schema}.metrics (name TEXT, value INT)`);
      await c.query(`INSERT INTO ${schema}.metrics VALUES ('signups', 42)`);
      await c.query(`CREATE ROLE ${roRole} NOLOGIN`);
      await c.query(`GRANT USAGE ON SCHEMA ${schema} TO ${roRole}`);
      await c.query(`GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ${roRole}`);
      await c.query(`CREATE ROLE ${rwRole} NOLOGIN`);
      await c.query(`GRANT USAGE ON SCHEMA ${schema} TO ${rwRole}`);
      await c.query(`GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA ${schema} TO ${rwRole}`);
      await c.query(`CREATE ROLE ${adminRole} NOLOGIN CREATEROLE`);
    });

    const owner = await request(app).post("/api/auth/register").send({
      email: `query-owner-${s}@aegislease.dev`, password: "QueryOwnerPass77!", name: "Query Owner", organizationName: `QueryOrg-${s}`,
    }).expect(201);
    ownerToken = owner.body.accessToken;
    orgId = owner.body.organization.id;
    await prisma.organization.update({ where: { id: orgId }, data: { planTier: "SHIELD" } });

    const reader = await request(app).post("/api/auth/register").send({
      email: `query-reader-${s}@aegislease.dev`, password: "QueryReaderPass77!", name: "Query Reader",
    }).expect(201);
    readerToken = reader.body.accessToken;
    await request(app).post(`/api/orgs/${orgId}/members`).set("Authorization", `Bearer ${ownerToken}`)
      .send({ email: `query-reader-${s}@aegislease.dev`, role: "READER" }).expect(201);

    const project = await request(app).post("/api/projects").set("Authorization", `Bearer ${ownerToken}`)
      .send({ organizationId: orgId, name: `query-${s}` }).expect(201);
    projectId = project.body.id;
    const target = await request(app).post(`/api/projects/${projectId}/db-targets`).set("Authorization", `Bearer ${ownerToken}`)
      .send({ name: "dev-postgres", environment: "dev", adminConnectionUrl: env.SANDBOX_TARGET_DATABASE_URL }).expect(201);
    targetId = target.body.id;
  });

  afterAll(async () => {
    await asAdmin(async (c) => {
      await c.query(`DROP TABLE IF EXISTS ${table}, ${keptTable}`);
      await c.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      for (const role of [roRole, rwRole, adminRole]) await c.query(`DROP ROLE IF EXISTS ${role}`);
    }).catch(() => undefined);
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  const query = (body: Record<string, unknown>, token = ownerToken) =>
    request(app).post("/api/leases/query").set("Authorization", `Bearer ${token}`).send({ projectId, environment: "dev", ...body });

  it("returns rows without any credential and confirms the temporary login is gone", async () => {
    const res = await query({ sql: `SELECT id, code FROM ${table} ORDER BY id;`, maxRows: 2 }).expect(200);
    expect(res.body.columns).toEqual(["id", "code"]);
    expect(res.body.rows).toEqual([[1, "A-1"], [2, "A-2"]]);
    expect(res.body.truncated).toBe(true);
    expect(res.body.revocation.state).toBe("CONFIRMED");
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/password|postgres(ql)?:\/\//i);

    const lease = await prisma.lease.findUniqueOrThrow({ where: { id: res.body.leaseId } });
    expect(lease.status).toBe("REVOKED");
    expect(lease.scope).toBe("READ_ONLY");
    expect(lease.cleanupVerifiedAt).not.toBeNull();
    const left = await asAdmin((c) => c.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [lease.pgRoleName]));
    expect(left.rowCount).toBe(0);

    const audit = await prisma.auditLog.findFirst({ where: { action: "LEASE_QUERY_EXECUTED", targetId: lease.id } });
    expect(audit?.metadata).toMatchObject({ ok: true, rowCount: 2, truncated: true, revocation: "CONFIRMED" });
  });

  it("refuses writes, data-modifying CTEs and a second statement", async () => {
    for (const sql of [
      `INSERT INTO ${table} (code) VALUES ('X')`,
      `WITH d AS (DELETE FROM ${table} RETURNING *) SELECT * FROM d`,
      `SELECT 1; DELETE FROM ${table}`,
    ]) {
      const res = await query({ sql }).expect(422);
      expect(res.body.error).toBe("QUERY_FAILED");
    }
    const count = await asAdmin((c) => c.query(`SELECT count(*)::int AS n FROM ${table}`));
    expect(count.rows[0].n).toBe(3);
    // Every attempt still ended its lease.
    const open = await prisma.lease.count({ where: { projectId, status: { in: ["ACTIVE", "PROVISIONING", "REVOKING"] } } });
    expect(open).toBe(0);
  });

  it("stops reading a result too large to hold, and still ends the lease", async () => {
    const res = await query({ sql: "SELECT repeat('x', 12000000) AS big" }).expect(422);
    expect(res.body.message).toContain("RESULT_TOO_LARGE");
    const open = await prisma.lease.count({ where: { projectId, status: { in: ["ACTIVE", "PROVISIONING", "REVOKING"] } } });
    expect(open).toBe(0);
  });

  it("keeps objects a lease created instead of dropping them on revoke", async () => {
    const issued = await request(app).post("/api/leases").set("Authorization", `Bearer ${ownerToken}`)
      .send({ projectId, environment: "dev", scope: "READ_WRITE", ttlSeconds: 120 }).expect(201);
    const role = issued.body.credentials.username as string;
    await asAdmin((c) => c.query(`GRANT CREATE ON SCHEMA public TO ${role}`));
    const lease = new Client({ connectionString: issued.body.credentials.connectionUrl });
    await lease.connect();
    try {
      await lease.query(`CREATE TABLE ${keptTable} (id INT)`);
      await lease.query(`INSERT INTO ${keptTable} VALUES (7)`);
    } finally {
      await lease.end();
    }

    await request(app).post(`/api/leases/${issued.body.lease.id}/revoke`).set("Authorization", `Bearer ${ownerToken}`)
      .send({ reason: "test_kept_objects" }).expect(200);

    const kept = await asAdmin((c) => c.query(
      `SELECT pg_get_userbyid(c.relowner) AS owner, (SELECT count(*)::int FROM ${keptTable}) AS n
         FROM pg_class c WHERE c.relname = $1`, [keptTable]));
    expect(kept.rows[0]).toMatchObject({ owner: "aegis_admin", n: 1 });
    const audit = await prisma.auditLog.findFirst({ where: { action: "LEASE_REVOKED", targetId: issued.body.lease.id } });
    expect((audit?.metadata as { keptObjects?: number }).keptObjects).toBeGreaterThanOrEqual(1);
  });

  it("only approves existing roles that exist, carry no admin powers and can be granted", async () => {
    const put = (roles: unknown[]) => request(app).put(`/api/projects/${projectId}/db-targets/${targetId}/roles`)
      .set("Authorization", `Bearer ${ownerToken}`).send({ roles });

    const missing = await put([{ roleName: `nobody_${s}`, access: "READ_ONLY" }]).expect(400);
    expect(missing.body.error).toBe("ROLE_NOT_GRANTABLE");
    expect(missing.body.message).toContain("does not exist");
    const powerful = await put([{ roleName: adminRole, access: "READ_ONLY" }]).expect(400);
    expect(powerful.body.message).toContain("CREATEROLE");
    const superuser = await put([{ roleName: "aegis_admin", access: "READ_WRITE" }]).expect(400);
    expect(superuser.body.error).toBe("ROLE_NOT_GRANTABLE");

    await request(app).put(`/api/projects/${projectId}/db-targets/${targetId}/roles`)
      .set("Authorization", `Bearer ${readerToken}`).send({ roles: [{ roleName: roRole, access: "READ_ONLY" }] }).expect(403);

    const ok = await put([
      { roleName: roRole, access: "READ_ONLY", description: "Reporting dashboards" },
      { roleName: rwRole, access: "READ_WRITE" },
    ]).expect(200);
    expect(ok.body.roles.map((r: { roleName: string }) => r.roleName)).toEqual([roRole, rwRole].sort());

    const projects = await request(app).get(`/api/orgs/${orgId}/projects`).set("Authorization", `Bearer ${readerToken}`).expect(200);
    const listed = projects.body.projects.find((p: { id: string }) => p.id === projectId).databaseTargets[0];
    expect(listed.roles).toEqual(expect.arrayContaining([{ roleName: roRole, access: "READ_ONLY", description: "Reporting dashboards" }]));
  });

  it("issues a lease that inherits an approved role, and removes it cleanly on revoke", async () => {
    const issued = await request(app).post("/api/leases").set("Authorization", `Bearer ${readerToken}`)
      .send({ projectId, environment: "dev", grantRole: roRole, ttlSeconds: 120 }).expect(201);
    expect(issued.body.lease.grantedRole).toBe(roRole);
    expect(issued.body.lease.scope).toBe("READ_ONLY");
    const leaseRole = issued.body.credentials.username as string;

    const lease = new Client({ connectionString: issued.body.credentials.connectionUrl });
    await lease.connect();
    try {
      const rows = await lease.query(`SELECT value FROM ${schema}.metrics WHERE name = 'signups'`);
      expect(rows.rows[0].value).toBe(42);
      await expect(lease.query(`INSERT INTO ${schema}.metrics VALUES ('x', 1)`)).rejects.toThrow(/permission denied/i);
      // PostgreSQL 16+: the privileges are inherited, but the lease cannot become the role.
      await expect(lease.query(`SET ROLE ${roRole}`)).rejects.toThrow();
    } finally {
      await lease.end();
    }

    await request(app).post(`/api/leases/${issued.body.lease.id}/revoke`).set("Authorization", `Bearer ${readerToken}`)
      .send({}).expect(200);
    const left = await asAdmin((c) => c.query(
      `SELECT (SELECT count(*)::int FROM pg_roles WHERE rolname = $1) AS roles,
              (SELECT count(*)::int FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE r.rolname = $1) AS grants`,
      [leaseRole]));
    expect(left.rows[0]).toEqual({ roles: 0, grants: 0 });
  });

  it("applies RBAC to the role's declared access and rejects unapproved roles", async () => {
    const rw = await request(app).post("/api/leases").set("Authorization", `Bearer ${readerToken}`)
      .send({ projectId, environment: "dev", grantRole: rwRole, ttlSeconds: 60 }).expect(403);
    expect(rw.body.error).toBe("INSUFFICIENT_ROLE");

    const unapproved = await request(app).post("/api/leases").set("Authorization", `Bearer ${ownerToken}`)
      .send({ projectId, environment: "dev", grantRole: adminRole, ttlSeconds: 60 }).expect(400);
    expect(unapproved.body.error).toBe("ROLE_NOT_APPROVED");
  });

  it("queries through an approved role, so tables outside the default schema are readable", async () => {
    const res = await query({ sql: `SELECT name, value FROM ${schema}.metrics`, grantRole: roRole }, readerToken).expect(200);
    expect(res.body.rows).toEqual([["signups", 42]]);
    expect(res.body.revocation.state).toBe("CONFIRMED");
  });
});
