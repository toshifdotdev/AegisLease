import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { canonicalJsonStringify, computeAuditEntryHash, GENESIS_AUDIT_HASH, verifyOrganizationAuditChain } from "../src/modules/audit/audit.service";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();
const password = "LifecycleTestOnly42!";
const orgs: string[] = [];
const users: string[] = [];

async function register() {
  const email = `lifecycle-${randomUUID()}@example.test`;
  const { body } = await request(app).post("/api/auth/register").send({
    email, password, name: "Owner", organizationName: `Lab ${randomUUID().slice(0, 8)}`,
  }).expect(201);
  const organizationId: string = body.organization.id;
  const userId: string = body.user.id;
  orgs.push(organizationId);
  users.push(userId);
  const auth = { Authorization: `Bearer ${body.accessToken}` };
  const verify = () => verifyOrganizationAuditChain({ userId, email, authType: "JWT", name: "Owner" }, organizationId);
  return { userId, email, auth, organizationId, verify };
}

afterAll(async () => {
  await prisma.auditLog.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await leaseReaperQueue.close();
  await redis.quit();
  await prisma.$disconnect();
});

it("keeps signed project IDs intact and refuses deletion until all blockers clear", async () => {
  const { organizationId, userId, auth, verify } = await register();
  const { id: projectId, environments: [dev] } = await prisma.project.create({
    data: { organizationId, name: "Before", environments: { create: { name: "dev" } } }, include: { environments: true },
  });
  const url = `/api/projects/${projectId}`;
  const outsider = await register();
  await request(app).delete(url).set(outsider.auth).expect(403);
  await request(app).patch(url).set(auth).send({ name: "After" }).expect(200);
  const lease = await prisma.lease.create({ data: {
    organizationId, projectId, environmentId: dev!.id, type: "STATIC_ENV_BUNDLE", issuedTo: userId,
    ttlSeconds: 300, expiresAt: new Date(Date.now() + 300000),
  } });
  const pending = await prisma.accessRequest.create({ data: {
    organizationId, projectId, environmentName: "dev", requestedByUserId: userId, requestedTtlSeconds: 300, reason: "Synthetic request",
  } });
  const target = await prisma.databaseTarget.create({ data: {
    projectId, name: "Test", ciphertext: "", iv: "", authTag: "", encryptedDek: "", dekIv: "", dekAuthTag: "",
  } });
  const blocked = await request(app).delete(url).set(auth).expect(409);
  expect(blocked.body.blockers).toHaveLength(3);
  await prisma.databaseTarget.delete({ where: { id: target.id } });
  await prisma.accessRequest.update({ where: { id: pending.id }, data: { status: "DENIED" } });
  await prisma.lease.update({ where: { id: lease.id }, data: { status: "REVOKED" } });
  await request(app).delete(url).set(auth).expect(200);
  expect(await prisma.auditLog.count({ where: { projectId, action: { in: ["PROJECT_RENAMED", "PROJECT_DELETED"] } } })).toBe(2);
  expect((await verify()).valid).toBe(true);
});

it("serializes simultaneous departures and revokes credentials only in the workspace left", async () => {
  const a = await register();
  const b = await register();
  const organizationId = a.organizationId;
  const url = `/api/orgs/${organizationId}/leave`;
  await request(app).post(url).set(a.auth).expect(409);
  await prisma.orgMember.create({ data: { organizationId, userId: b.userId, role: "OWNER" } });
  const project = await prisma.project.create({ data: { organizationId, name: "CI" } });
  for (const { userId } of [a, b]) {
    const data = { organizationId, expiresAt: new Date(Date.now() + 60000), name: "CI", tokenPrefix: "test" };
    await prisma.apiToken.create({ data: { ...data, userId, tokenHash: randomUUID() } });
    await prisma.serviceToken.create({ data: { ...data, createdByUserId: userId, projectId: project.id, environmentName: "dev", tokenHash: randomUUID() } });
  }
  const results = await Promise.all([a, b].map(u => request(app).post(url).set(u.auth)));
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const left = results[0]!.status === 200 ? a : b;
  expect(await prisma.apiToken.count({ where: { organizationId, userId: left.userId, revokedAt: null } })).toBe(0);
  expect(await prisma.serviceToken.count({ where: { organizationId, createdByUserId: left.userId, revokedAt: null } })).toBe(0);
  expect(await prisma.apiToken.count({ where: { organizationId, revokedAt: null } })).toBe(1);
  await request(app).get(`/api/orgs/${organizationId}`).set(left.auth).expect(403);
  await request(app).get(`/api/orgs/${b.organizationId}`).set(b.auth).expect(200);
  expect(await prisma.auditLog.count({ where: { organizationId, action: "MEMBER_LEFT" } })).toBe(1);
});

it("protects workspace deletion and records it only on the platform chain", async () => {
  const { organizationId, auth, email } = await register();
  const url = `/api/orgs/${organizationId}`;
  const project = await prisma.project.create({ data: { organizationId, name: "Lab" } });
  const connector = await prisma.databaseConnector.create({ data: { projectId: project.id, organizationId, name: "Private" } });
  await prisma.organization.update({ where: { id: organizationId }, data: { orgKekEnvelope: "synthetic", planTier: "WARD", subscriptionStatus: "active" } });
  await request(app).delete(url).set(auth).send({ password: "wrong" }).expect(403);
  const blocked = await request(app).delete(url).set(auth).send({ password }).expect(409);
  expect(blocked.body.blockers).toHaveLength(2);
  expect((await prisma.organization.findUniqueOrThrow({ where: { id: organizationId } })).orgKekEnvelope).toBe("synthetic");
  await prisma.databaseConnector.update({ where: { id: connector.id }, data: { revokedAt: new Date() } });
  await prisma.organization.update({ where: { id: organizationId }, data: { subscriptionStatus: "cancelled" } });
  await request(app).delete(url).set(auth).send({ password }).expect(200);
  expect(await prisma.organization.findUnique({ where: { id: organizationId } })).toBeNull();
  expect(await prisma.auditLog.count({ where: { organizationId } })).toBe(0);
  expect(await prisma.auditLog.count({ where: { actor: email, action: "ORG_CREATED" } })).toBe(0);
  await verifyPlatformEntry(organizationId, "ORG_DELETED");
});

async function verifyPlatformEntry(targetId: string, action: "ORG_DELETED" | "ACCOUNT_DELETED" | "ACCOUNT_DATA_EXPORTED") {
  const row = await prisma.auditLog.findFirstOrThrow({ where: { targetId, action, organizationId: null } });
  const previous = await prisma.auditLog.findFirst({ where: { organizationId: null, sequence: { lt: row.sequence } }, orderBy: { sequence: "desc" } });
  expect(row.prevHash).toBe(previous?.entryHash ?? GENESIS_AUDIT_HASH);
  expect(row.entryHash).toBe(computeAuditEntryHash({ ...row, canonicalMetadataJson: canonicalJsonStringify(row.metadata), createdAtIso: row.createdAt.toISOString() }));
}

it("exports only personal metadata and preserves workspace history when deleting a co-owner", async () => {
  const { auth, userId, organizationId, email } = await register();
  const coOwner = await register();
  const { environments } = await prisma.project.create({
    data: { organizationId, name: "Testing", environments: { create: { name: "dev" } } }, include: { environments: true },
  });
  await prisma.personalSecretOverride.create({ data: {
    environmentId: environments[0]!.id, userId, key: "DB_URL", ciphertext: "hidden", iv: "", authTag: "", encryptedDek: "hidden", dekIv: "", dekAuthTag: "",
  } });
  const download = await request(app).get("/api/auth/me/export").set(auth).expect(200);
  expect(download.headers["content-disposition"]).toContain("attachment");
  expect(download.body.personalOverrides[0].key).toBe("DB_URL");
  expect(download.body.auditEntries.some((e: { actor: string }) => e.actor === email)).toBe(true);
  expect(download.text).not.toMatch(/hidden|passwordHash|twoFactorSecret|twoFactorRecoveryCodes|tokenHash|encryptedDek|ciphertext|orgKekEnvelope/);
  await verifyPlatformEntry(userId, "ACCOUNT_DATA_EXPORTED");
  const blocked = await request(app).delete("/api/auth/me").set(auth).send({ password }).expect(409);
  expect(blocked.body.blockers[0].id).toBe(organizationId);
  await prisma.orgMember.create({ data: { organizationId, role: "OWNER", userId: coOwner.userId } });
  await request(app).delete("/api/auth/me").set(auth).send({ code: "123456" }).expect(403);
  await request(app).delete("/api/auth/me").set(auth).send({ password }).expect(200);
  await request(app).get("/api/auth/me").set(auth).expect(401);
  expect(await prisma.refreshSession.count({ where: { userId } })).toBe(0);
  expect(await prisma.personalSecretOverride.count({ where: { userId } })).toBe(0);
  const report = await request(app).get(`/api/orgs/${organizationId}/audit/verify`).set(coOwner.auth).expect(200);
  expect(report.body.valid).toBe(true);
  await verifyPlatformEntry(userId, "ACCOUNT_DELETED");
});
