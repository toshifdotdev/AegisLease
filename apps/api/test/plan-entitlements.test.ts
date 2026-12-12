import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, expect, it } from "vitest";
import { PLAN_QUOTAS } from "@aegislease/shared";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";
import { dispatchProjectWebhooks } from "../src/modules/webhooks/webhook.service";

const app = createApp();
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

async function freeWorkspace() {
  const { body } = await request(app).post("/api/auth/register").send({
    email: `plans-${randomUUID()}@example.test`, password: "PlanGateTestOnly42!", name: "Owner",
    organizationName: `Plans ${randomUUID().slice(0, 8)}`,
  }).expect(201);
  orgs.push(body.organization.id);
  users.push(body.user.id);
  const organizationId: string = body.organization.id;
  const { id: projectId } = await prisma.project.create({
    data: { organizationId, name: "Gates", environments: { create: [{ name: "dev" }, { name: "prod" }] } },
  });
  const setPlan = (planTier: "SPARK" | "SHIELD") => prisma.organization.update({ where: { id: organizationId }, data: { planTier } });
  return { organizationId, projectId, auth: { Authorization: `Bearer ${body.accessToken}` }, setPlan };
}

const refused = (res: request.Response) => {
  expect(res.status).toBe(403);
  expect(res.body.error).toBe("PLAN_QUOTA_EXCEEDED");
};

it("keeps paid features off the free plan and lets a downgraded workspace switch them off", async () => {
  const { organizationId, projectId, auth, setPlan } = await freeWorkspace();

  refused(await request(app).post(`/api/projects/${projectId}/webhooks`).set(auth)
    .send({ url: "https://hooks.example.test/aegis", events: ["SECRET_CREATED"] }));

  refused(await request(app).put(`/api/projects/${projectId}/emergency-approvers`).set(auth).send({ prodRequiresTwoApprovals: true }));

  refused(await request(app).patch(`/api/orgs/${organizationId}/audit/retention`).set(auth).send({ auditRetentionDays: 730 }));
  await request(app).patch(`/api/orgs/${organizationId}/audit/retention`).set(auth).send({ auditRetentionDays: 30 }).expect(200);

  const target = await prisma.databaseTarget.create({ data: { projectId, name: "Drills", environmentName: "dev", ...envelope } });
  const drills = `/api/projects/${projectId}/db-targets/${target.id}/drill-settings`;
  refused(await request(app).put(drills).set(auth).send({ enabled: true, intervalHours: 24 }));
  await request(app).put(drills).set(auth).send({ enabled: false }).expect(200);

  await setPlan("SHIELD");
  await request(app).put(drills).set(auth).send({ enabled: true, intervalHours: 24 }).expect(200);
  await request(app).patch(`/api/orgs/${organizationId}/audit/retention`).set(auth).send({ auditRetentionDays: 1095 }).expect(200);

  // After a downgrade the saved schedule and retention stay; only extending them needs the plan again.
  await setPlan("SPARK");
  await request(app).put(drills).set(auth).send({ enabled: true, intervalHours: 24, blocksLeases: true }).expect(200);
  refused(await request(app).put(drills).set(auth).send({ enabled: true, intervalHours: 6 }));
  await request(app).put(drills).set(auth).send({ enabled: false }).expect(200);
  expect((await prisma.organization.findUniqueOrThrow({ where: { id: organizationId } })).auditRetentionDays).toBe(1095);

  // Webhooks saved on a paid plan send nothing below Ward.
  await prisma.projectWebhook.create({ data: { organizationId, projectId, url: "https://hooks.example.test/aegis", events: ["SECRET_CREATED"], ...envelope } });
  expect(await dispatchProjectWebhooks(projectId, "SECRET_CREATED", {})).toBe(0);
});

it("counts canary keys across every project in the workspace", async () => {
  const { organizationId, projectId, auth } = await freeWorkspace();
  const { id: otherProject } = await prisma.project.create({
    data: { organizationId, name: "Second", environments: { create: [{ name: "dev" }] } },
  });
  expect(PLAN_QUOTAS.SPARK.maxCanaries).toBe(1);
  await request(app).post("/api/canaries").set(auth)
    .send({ projectId, environment: "dev", keyName: "PLAN_CANARY_ONE", autoKillSwitch: false }).expect(201);
  refused(await request(app).post("/api/canaries").set(auth)
    .send({ projectId: otherProject, environment: "dev", keyName: "PLAN_CANARY_TWO", autoKillSwitch: false }));
  // A refused canary leaves no decoy secret behind.
  expect(await prisma.secret.count({ where: { key: "PLAN_CANARY_TWO", environment: { projectId: otherProject } } })).toBe(0);
});
