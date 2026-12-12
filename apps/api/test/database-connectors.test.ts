import crypto, { randomUUID } from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CONNECTOR_PROTOCOL_VERSION, enrollConnector, requestSigningInput, signJob, startConnector, type ConnectorConfig,
} from "@aegislease/connector";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { queueKey } from "../src/modules/connectors/connector-dispatch";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

/** A connector, running in-process against the CI target database, exercises the full protocol. */
describe("Database connectors", () => {
  const run = randomUUID().slice(0, 8);
  const statePath = path.join(os.tmpdir(), `aegis-connector-${run}.json`);
  let server: ReturnType<typeof app.listen>;
  let config: ConnectorConfig;
  let auth: { Authorization: string };
  let userId = "";
  let organizationId = "";
  let projectId = "";
  let connectorId = "";
  let targetId = "";
  let connector: ReturnType<typeof startConnector> | undefined;

  const online = async () => {
    for (let i = 0; i < 100; i++) {
      const list = await request(app).get(`/api/projects/${projectId}/connectors`).set(auth).expect(200);
      if (list.body.connectors.find((c: { id: string }) => c.id === connectorId)?.status === "ONLINE") return;
      await delay(100);
    }
    throw new Error("connector never came online");
  };
  const issue = () => request(app).post("/api/leases").set(auth)
    .send({ projectId, databaseTargetId: targetId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 120 });
  const roleExists = async (name: string) => {
    const admin = new Client({ connectionString: env.SANDBOX_TARGET_DATABASE_URL });
    await admin.connect();
    try {
      return Boolean((await admin.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [name])).rowCount);
    } finally {
      await admin.end();
    }
  };

  beforeAll(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const reg = await request(app).post("/api/auth/register").send({
      email: `connector-owner-${run}@example.test`, password: "ConnectorTestOnly42!", name: "Owner", organizationName: `Connector ${run}`,
    }).expect(201);
    userId = reg.body.user.id;
    organizationId = reg.body.organization.id;
    auth = { Authorization: `Bearer ${reg.body.accessToken}` };
    await prisma.organization.update({ where: { id: organizationId }, data: { planTier: "SHIELD" } });
    projectId = (await request(app).post("/api/projects").set(auth).send({ organizationId, name: "Private" }).expect(201)).body.id;
    config = { apiUrl: `http://127.0.0.1:${port}`, statePath, databases: { sandbox: { url: env.SANDBOX_TARGET_DATABASE_URL } }, log: () => undefined };
  });

  afterAll(async () => {
    await connector?.stop();
    fs.rmSync(statePath, { force: true });
    await prisma.databaseTarget.deleteMany({ where: { projectId } });
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await new Promise((resolve) => server.close(resolve));
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("enrolls once with its token and keeps the admin password out of AegisLease", async () => {
    const created = await request(app).post(`/api/projects/${projectId}/connectors`).set(auth).send({ name: "vpc-east" }).expect(201);
    connectorId = created.body.connector.id;
    expect(created.body.connector.status).toBe("AWAITING_ENROLLMENT");
    const token = created.body.enrollmentToken as string;
    expect(token).toMatch(/^agl_cn_/);
    await enrollConnector(config, token);
    // A used token never works again.
    await expect(enrollConnector({ ...config, statePath: `${statePath}.second` }, token)).rejects.toMatchObject({ code: "CONNECTOR_TOKEN_INVALID" });
    connector = startConnector(config);
    await online();

    const registered = await request(app).post(`/api/projects/${projectId}/db-targets`).set(auth)
      .send({ name: "private-orders", environment: "dev", connectorId, connectorDatabase: "sandbox", maxLeaseTtlSeconds: 600 }).expect(201);
    targetId = registered.body.id;
    expect(registered.body).toMatchObject({ connectorId, connectorDatabase: "sandbox" });
    const row = await prisma.databaseTarget.findUniqueOrThrow({ where: { id: targetId } });
    const adminPassword = new URL(env.SANDBOX_TARGET_DATABASE_URL).password;
    expect(JSON.stringify(row)).not.toContain(adminPassword);
    const stored = await prisma.databaseConnector.findUniqueOrThrow({ where: { id: connectorId } });
    expect(JSON.stringify(stored)).not.toContain(adminPassword);
    await request(app).post(`/api/projects/${projectId}/db-targets`).set(auth)
      .send({ name: "missing", environment: "dev", connectorId, connectorDatabase: "nope" }).expect(400);
    // Rotation needs the admin password, which only the connector holds.
    expect((await request(app).post(`/api/projects/${projectId}/db-targets/${targetId}/rotate`).set(auth).expect(409)).body.error).toBe("CONNECTOR_TARGET");
  });

  it("issues, queries and revokes through the connector, with a confirmed receipt", async () => {
    const issued = (await issue().expect(201)).body;
    const login = new Client({ connectionString: issued.credentials.connectionUrl });
    await login.connect();
    expect((await login.query("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
    await login.end();

    await request(app).post(`/api/leases/${issued.lease.id}/renew`).set(auth).send({ additionalSeconds: 30 }).expect(200);

    const query = await request(app).post("/api/leases/query").set(auth)
      .send({ projectId, environment: "dev", databaseTargetId: targetId, sql: "SELECT 41 + 1 AS answer", maxRows: 5 }).expect(200);
    expect(query.body).toMatchObject({ columns: ["answer"], rows: [[42]] });
    const refused = await request(app).post("/api/leases/query").set(auth)
      .send({ projectId, environment: "dev", databaseTargetId: targetId, sql: "SELECT * FROM no_such_table", maxRows: 5 }).expect(422);
    expect(refused.body.message).toContain("42P01");

    const revoked = await request(app).post(`/api/leases/${issued.lease.id}/revoke`).set(auth).send({}).expect(200);
    expect(revoked.body.status).toBe("REVOKED");
    expect(revoked.body.receiptId).toBeTruthy();
    expect(await roleExists(issued.lease.pgRoleName)).toBe(false);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { targetId: issued.lease.id, action: "LEASE_REVOKED" } });
    expect(audit.metadata).toMatchObject({ verifiedVia: "connector", connectorId });
  });

  it("refuses jobs that weren't signed by the API, and replayed requests", async () => {
    const roleName = `lease_${crypto.randomBytes(6).toString("hex")}`;
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    const forged = signJob({
      v: CONNECTOR_PROTOCOL_VERSION, id: randomUUID(), connectorId, database: "sandbox", issuedAt: Date.now(), notAfter: Date.now() + 20_000,
      op: { op: "provision", roleName, password: crypto.randomBytes(24).toString("base64url"), scope: "READ_WRITE",
        expiresAt: new Date(Date.now() + 60_000).toISOString(), defaultSchema: "public", ownershipMarker: null, grantRole: null },
    }, privateKey, "forged");
    // Someone with write access to Redis, but not the API's key, queues a job.
    await redis.rpush(queueKey(connectorId), JSON.stringify(forged));
    await delay(1500);
    expect(await roleExists(roleName)).toBe(false);

    const state = JSON.parse(fs.readFileSync(statePath, "utf8")) as { connectorId: string; privateKeyPem: string };
    const body = JSON.stringify({ results: [] });
    const timestamp = String(Date.now());
    const nonce = crypto.randomBytes(16).toString("hex");
    const signature = crypto.sign(null, requestSigningInput("POST", "/api/connector/results", timestamp, nonce, body),
      crypto.createPrivateKey(state.privateKeyPem)).toString("base64");
    const send = () => request(app).post("/api/connector/results").set("content-type", "application/json")
      .set({ "x-aegis-connector": state.connectorId, "x-aegis-timestamp": timestamp, "x-aegis-nonce": nonce, "x-aegis-signature": signature }).send(body);
    await send().expect(200);
    expect((await send().expect(401)).body.error).toBe("CONNECTOR_UNAUTHENTICATED");
    // A different body under the same signature fails too.
    const tampered = await request(app).post("/api/connector/results").set("content-type", "application/json")
      .set({ "x-aegis-connector": state.connectorId, "x-aegis-timestamp": timestamp, "x-aegis-nonce": crypto.randomBytes(16).toString("hex"), "x-aegis-signature": signature })
      .send(JSON.stringify({ results: [{}] }));
    expect(tampered.status).toBe(401);
  });

  it("keeps a revocation pending while the connector is offline and finishes it on reconnect", async () => {
    const issued = (await issue().expect(201)).body;
    await connector!.stop();
    connector = undefined;
    await prisma.databaseConnector.update({ where: { id: connectorId }, data: { lastSeenAt: new Date(Date.now() - 120_000) } });
    expect((await issue().expect(503)).body.error).toBe("CONNECTOR_OFFLINE");

    const pending = await request(app).post(`/api/leases/${issued.lease.id}/revoke`).set(auth).send({});
    expect(pending.body.status).toBe("REVOKING");
    expect(await roleExists(issued.lease.pgRoleName)).toBe(true);

    connector = startConnector(config);
    for (let i = 0; i < 100; i++) {
      if ((await prisma.lease.findUniqueOrThrow({ where: { id: issued.lease.id } })).status === "REVOKED") break;
      await delay(200);
    }
    expect((await prisma.lease.findUniqueOrThrow({ where: { id: issued.lease.id } })).status).toBe("REVOKED");
    expect(await roleExists(issued.lease.pgRoleName)).toBe(false);
  }, 45_000);

  it("won't remove a connector that databases still depend on", async () => {
    const res = await request(app).delete(`/api/projects/${projectId}/connectors/${connectorId}`).set(auth).expect(409);
    expect(res.body.error).toBe("CONNECTOR_IN_USE");
  });

  it("warns about registered databases after five minutes without a poll and clears on the next poll", async () => {
    await connector!.stop();
    connector = undefined;
    const inbox = async () => {
      const res = await request(app).get(`/api/projects/${projectId}/inbox`).set(auth).expect(200);
      return res.body.items.filter((item: { kind: string }) => item.kind === "connector_offline");
    };
    const staleAt = new Date(Date.now() - 301_000);
    await prisma.databaseConnector.create({
      data: { projectId, organizationId, name: "unused-connector", enrolledAt: staleAt, lastSeenAt: staleAt },
    });
    await prisma.databaseConnector.update({
      where: { id: connectorId }, data: { lastSeenAt: new Date(Date.now() - 240_000) },
    });
    expect(await inbox()).toEqual([]);

    await prisma.databaseConnector.update({ where: { id: connectorId }, data: { lastSeenAt: staleAt } });
    expect(await inbox()).toEqual([{
      id: `connector:${connectorId}`, kind: "connector_offline", severity: "warning", at: staleAt.toISOString(),
      connector: { id: connectorId, name: "vpc-east", targets: [{ id: targetId, name: "private-orders" }] },
    }]);

    connector = startConnector(config);
    await online();
    expect(await inbox()).toEqual([]);
  });
});
