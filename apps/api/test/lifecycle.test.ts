import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { verifyOrganizationAuditChain } from "../src/modules/audit/audit.service";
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
