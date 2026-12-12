import { lookup } from "node:dns/promises";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const secondTargetUrl = process.env.AEGIS_SECOND_POSTGRES_TARGET_URL;

describe.runIf(Boolean(secondTargetUrl))("PostgreSQL target environment binding", () => {
  const app = createApp();
  const originalRoutes = env.AEGIS_PG_TARGET_ROUTES;
  let orgId: string;
  let projectId: string;
  let reader: string;
  let owner: string;
  let devTarget: string;
  let prodTarget: string;

  const registerTarget = (name: string, adminConnectionUrl: string, environment?: string) =>
    request(app).post(`/api/projects/${projectId}/db-targets`).set("Authorization", owner)
      .send({ name, adminConnectionUrl, environment });
  const issue = (environment: string, databaseTargetId?: string) =>
    request(app).post("/api/leases").set("Authorization", owner)
      .send({ projectId, environment, databaseTargetId, scope: "READ_ONLY", ttlSeconds: 120, heartbeatIntervalSeconds: 30 });
  const assign = (targetId: string, environment: string, authorization = owner) =>
    request(app).post(`/api/projects/${projectId}/db-targets/${targetId}/assign-environment`)
      .set("Authorization", authorization).send({ environment });
  const revoke = (leaseId: string) => request(app).post(`/api/leases/${leaseId}/revoke`).set("Authorization", owner).expect(200);
  const renew = (leaseId: string) => request(app).post(`/api/leases/${leaseId}/renew`).set("Authorization", owner)
    .send({ additionalSeconds: 30 });

  beforeAll(async () => {
    const prod = new URL(secondTargetUrl!);
    const { address } = await lookup(prod.hostname, { family: 4 });
    env.AEGIS_PG_TARGET_ROUTES = JSON.stringify({ [`${prod.hostname}:${prod.port || "5432"}`]: address });

    const ownerResult = await request(app).post("/api/auth/register").send({
      email: "environment-owner@example.test", password: "FixtureOwnerPass123!", name: "Fixture Owner",
    }).expect(201);
    orgId = ownerResult.body.organization.id;
    owner = `Bearer ${ownerResult.body.accessToken}`;
    await prisma.organization.update({ where: { id: orgId }, data: { planTier: "SHIELD" } });

    const readerResult = await request(app).post("/api/auth/register").send({
      email: "environment-reader@example.test", password: "FixtureReaderPass123!", name: "Fixture Reader",
    }).expect(201);
    reader = `Bearer ${readerResult.body.accessToken}`;
    await request(app).post(`/api/orgs/${orgId}/members`).set("Authorization", owner)
      .send({ email: "environment-reader@example.test", role: "READER" }).expect(201);

    const project = await request(app).post("/api/projects").set("Authorization", owner)
      .send({ organizationId: orgId, name: "environment-fixture" }).expect(201);
    projectId = project.body.id;
    await registerTarget("unspecified", env.SANDBOX_TARGET_DATABASE_URL).expect(400);
    const dev = await registerTarget("dev-connector", env.SANDBOX_TARGET_DATABASE_URL, "dev").expect(201);
    const production = await registerTarget("prod-connector", prod.href, "prod").expect(201);
    expect(dev.body.environmentName).toBe("dev");
    expect(production.body.environmentName).toBe("prod");
    devTarget = dev.body.id;
    prodTarget = production.body.id;
  });

  afterAll(async () => {
    env.AEGIS_PG_TARGET_ROUTES = originalRoutes;
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("issues only against the selected environment and connects to two distinct PostgreSQL targets", async () => {
    const dev = (await issue("dev").expect(201)).body;
    const prod = (await issue("prod", prodTarget).expect(201)).body;
    expect(dev.lease.databaseTargetId).toBe(devTarget);
    expect(prod.lease.databaseTargetId).toBe(prodTarget);
    const devSession = new Client({ connectionString: dev.credentials.connectionUrl });
    const prodSession = new Client({ connectionString: prod.credentials.connectionUrl });
    try {
      await Promise.all([devSession.connect(), prodSession.connect()]);
      const [devDb, prodDb] = await Promise.all([
        devSession.query("SELECT current_database() AS name"), prodSession.query("SELECT current_database() AS name"),
      ]);
      expect(devDb.rows[0].name).toBe(new URL(env.SANDBOX_TARGET_DATABASE_URL).pathname.slice(1));
      expect(prodDb.rows[0].name).toBe(new URL(secondTargetUrl!).pathname.slice(1));
      expect(devDb.rows[0].name).not.toBe(prodDb.rows[0].name);
      await renew(prod.lease.id).expect(200);

      const issuedCount = await prisma.lease.count({ where: { projectId } });
      for (const [environment, target] of [["dev", prodTarget], ["prod", devTarget]] as const) {
        const denied = await issue(environment, target).expect(403);
        expect(denied.body.error).toBe("DB_TARGET_ENVIRONMENT_MISMATCH");
      }
      await issue("staging").expect(400);
      const deniedJit = await request(app).post("/api/access-requests").set("Authorization", reader).send({
        projectId, environment: "dev", leaseType: "POSTGRES_DYNAMIC", databaseTargetId: prodTarget,
        reason: "Synthetic environment validation",
      }).expect(403);
      expect(deniedJit.body.error).toBe("DB_TARGET_ENVIRONMENT_MISMATCH");
      expect(await prisma.lease.count({ where: { projectId } })).toBe(issuedCount);
    } finally {
      await Promise.all([devSession.end(), prodSession.end()]);
      await Promise.all([revoke(dev.lease.id), revoke(prod.lease.id)]);
    }
  });

  it("lists only the machine token's environment and refuses an out-of-environment target ID", async () => {
    const token = await request(app).post(`/api/projects/${projectId}/service-tokens`).set("Authorization", owner)
      .send({ name: "Fixture CI", environment: "dev", allowDynamicDb: true, expiresInDays: 7 }).expect(201);
    const listed = await request(app).get(`/api/orgs/${orgId}/projects`).set("x-api-key", token.body.rawToken).expect(200);
    expect(listed.body.projects[0].databaseTargets.map((target: { id: string }) => target.id)).toEqual([devTarget]);
    expect(listed.body.projects[0]._count.databaseTargets).toBe(1);
    const denied = await request(app).post("/api/leases").set("x-api-key", token.body.rawToken)
      .send({ projectId, environment: "dev", databaseTargetId: prodTarget, scope: "READ_ONLY", ttlSeconds: 60 }).expect(403);
    expect(denied.body.error).toBe("DB_TARGET_ENVIRONMENT_MISMATCH");
  });

  it("leaves legacy grants revocable and requires an explicit, audited admin assignment", async () => {
    const target = (await registerTarget("legacy-fixture", env.SANDBOX_TARGET_DATABASE_URL, "staging").expect(201)).body;
    const granted = (await issue("staging", target.id).expect(201)).body;
    const access = (await request(app).post("/api/access-requests").set("Authorization", reader).send({
      projectId, environment: "staging", leaseType: "POSTGRES_DYNAMIC", databaseTargetId: target.id,
      reason: "Synthetic legacy credential claim",
    }).expect(201)).body;
    const approved = (await request(app).post(`/api/access-requests/${access.id}/review`).set("Authorization", owner)
      .send({ decision: "APPROVED" }).expect(200)).body;
    const claim = () => request(app).post(`/api/access-requests/${access.id}/claim`).set("Authorization", reader);
    const session = new Client({ connectionString: granted.credentials.connectionUrl });
    const sessionErrors: Error[] = [];
    session.on("error", (error) => sessionErrors.push(error));
    await session.connect();
    try {
      // Re-create the metadata shape of a target and lease carried over from the old schema.
      await prisma.databaseTarget.update({ where: { id: target.id }, data: { environmentName: null } });
      expect((await issue("staging", target.id).expect(409)).body.error).toBe("DB_TARGET_UNASSIGNED");
      expect((await issue("staging").expect(400)).body.error).toBe("NO_DB_TARGET");
      expect((await renew(granted.lease.id).expect(409)).body.error).toBe("DB_TARGET_UNASSIGNED");
      await request(app).post(`/api/leases/${granted.lease.id}/heartbeat`).set("Authorization", owner).expect(409);
      expect((await claim().expect(410)).body.error).toBe("JIT_LEASE_UNAVAILABLE");
      await expect(session.query("SELECT 1")).resolves.toMatchObject({ rowCount: 1 });
      await assign(target.id, "prod", reader).expect(403);
      expect((await prisma.databaseTarget.findUniqueOrThrow({ where: { id: target.id } })).environmentName).toBeNull();

      await assign(target.id, "dev").expect(200);
      await assign(target.id, "dev").expect(200);
      expect((await assign(target.id, "prod").expect(409)).body.error).toBe("DB_TARGET_ALREADY_ASSIGNED");
      expect(await prisma.auditLog.count({ where: { projectId, targetId: target.id, action: "DB_TARGET_ENVIRONMENT_ASSIGNED" } })).toBe(1);
      expect((await renew(granted.lease.id).expect(403)).body.error).toBe("DB_TARGET_ENVIRONMENT_MISMATCH");
      expect((await claim().expect(410)).body.error).toBe("JIT_LEASE_UNAVAILABLE");
      await revoke(granted.lease.id);
      await vi.waitFor(() => expect(sessionErrors).toContainEqual(expect.objectContaining({ code: "57P01" })));
      await expect(session.query("SELECT 1")).rejects.toThrow();
      await revoke(approved.issuedLeaseId);
      const assigned = (await issue("dev", target.id).expect(201)).body;
      expect(assigned.lease.databaseTargetId).toBe(target.id);
      await revoke(assigned.lease.id);

      await prisma.databaseTarget.update({ where: { id: target.id }, data: { environmentName: null } });
      const disconnected = await request(app).post(`/api/projects/${projectId}/db-targets/${target.id}/disconnect`)
        .set("Authorization", owner).expect(200);
      expect(disconnected.body.status).toBe("DISCONNECTED");
    } finally {
      await session.end().catch(() => undefined);
    }
  });
});
