import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

describe("Named emergency approvers", () => {
  const run = randomUUID().slice(0, 8);
  const users: string[] = [];
  let organizationId = "";
  let projectId = "";
  let otherProjectId = "";

  async function register(role: string, owner = false) {
    const response = await request(app).post("/api/auth/register").send({
      email: `emergency-${role}-${run}@example.test`, password: "EmergencyTestOnly42!", name: role,
      ...(owner && { organizationName: `Emergency ${run}` }),
    }).expect(201);
    const { user, accessToken } = response.body;
    users.push(user.id);
    if (owner) organizationId = response.body.organization.id;
    return { id: user.id as string, auth: { Authorization: `Bearer ${accessToken}` } };
  }
  type Person = Awaited<ReturnType<typeof register>>;
  let owner: Person;
  let admin: Person;
  let developer: Person;
  let outsider: Person;

  const settings = () => `/api/projects/${projectId}/emergency-approvers`;
  const save = (who: Person, approverIds: string[]) => request(app).put(settings()).set(who.auth).send({ approverIds });
  const ask = async (who: Person, project = projectId) => (await request(app).post("/api/access-requests").set(who.auth)
    .send({ projectId: project, environment: "dev", leaseType: "STATIC_ENV_BUNDLE", scope: "READ_ONLY",
      requestedTtlSeconds: 300, reason: "Exercise the emergency review policy" }).expect(201)).body.id as string;
  const review = (who: Person, id: string) => request(app).post(`/api/access-requests/${id}/review`).set(who.auth).send({ decision: "APPROVED" });

  beforeAll(async () => {
    owner = await register("owner", true);
    admin = await register("admin");
    developer = await register("developer");
    outsider = await register("outsider");
    await prisma.organization.update({ where: { id: organizationId }, data: { planTier: "SHIELD" } });
    await prisma.orgMember.createMany({ data: [
      { organizationId, userId: admin.id, role: "ADMIN" },
      { organizationId, userId: developer.id, role: "DEVELOPER" },
    ] });
    const project = async (name: string) => (await request(app).post("/api/projects").set(owner.auth)
      .send({ organizationId, name }).expect(201)).body.id;
    projectId = await project("Payments");
    otherProjectId = await project("Reporting");
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("lets admins read and only owners change the list, and records the previous and new list", async () => {
    await request(app).get(settings()).set(developer.auth).expect(403);
    await save(developer, [admin.id]).expect(403);
    await save(outsider, [outsider.id]).expect(403);
    // An admin who could edit the list could name themselves and approve.
    await save(admin, [admin.id]).expect(403);
    expect((await request(app).get(settings()).set(admin.auth).expect(200)).body).toMatchObject({ approverIds: [], canEdit: false });
    await save(owner, [outsider.id]).expect(400);
    await save(owner, [developer.id]).expect(400);
    await save(owner, [admin.id, admin.id]).expect(400);
    await save(owner, [admin.id]).expect(200);
    const listed = await request(app).get(settings()).set(owner.auth).expect(200);
    expect(listed.body).toMatchObject({ approverIds: [admin.id], canEdit: true });
    expect(listed.body.candidates.map((candidate: { user: { id: string } }) => candidate.user.id).sort()).toEqual([admin.id, owner.id].sort());
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { projectId, action: "EMERGENCY_APPROVERS_UPDATED" } });
    expect(entry.metadata).toEqual({ previousApproverIds: [], approverIds: [admin.id] });
  });

  it("requires the named approver on this project and records their approval", async () => {
    const id = await ask(developer);
    const denied = await review(owner, id).expect(403);
    expect(denied.body.error).toBe("EMERGENCY_APPROVER_REQUIRED");
    expect(await prisma.lease.count({ where: { projectId } })).toBe(0);
    const queue = await request(app).get(`/api/projects/${projectId}/access-requests`).set(owner.auth).expect(200);
    expect(queue.body.requests).toContainEqual(expect.objectContaining({ id, canApprove: false, canDeny: true }));
    const inbox = await request(app).get(`/api/projects/${projectId}/inbox`).set(owner.auth).expect(200);
    expect(inbox.body.items).toContainEqual(expect.objectContaining({ id: `request:${id}`, reviewable: false, canApprove: false, canDeny: true }));

    const approved = await review(admin, id).expect(200);
    expect(approved.body).toMatchObject({ status: "APPROVED", reviewedByUserId: admin.id, approvedByNamedApprover: true });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { targetId: id, action: "ACCESS_REQUEST_APPROVED" } });
    expect(audit.metadata).toMatchObject({ namedApprover: true, issuedLeaseId: approved.body.issuedLeaseId });
    await request(app).post(`/api/access-requests/${id}/claim`).set(developer.auth).expect(200);
    await request(app).post(`/api/access-requests/${id}/claim`).set(developer.auth).expect(410);

    const other = await review(owner, await ask(developer, otherProjectId)).expect(200);
    expect(other.body.approvedByNamedApprover).toBe(false);
  });

  it("forbids self-approval once approvers are named and keeps today's rules on an empty list", async () => {
    await save(owner, [owner.id, admin.id]).expect(200);
    for (const who of [owner, admin]) {
      const result = await review(who, await ask(who)).expect(403);
      expect(result.body.error).toBe("SELF_APPROVAL_FORBIDDEN");
    }
    await save(owner, []).expect(200);
    const adminSelf = await review(admin, await ask(admin)).expect(403);
    expect(adminSelf.body.error).toBe("SELF_APPROVAL_FORBIDDEN");
    // With nobody named, an owner may still approve their own request, as before.
    const ownerSelf = await review(owner, await ask(owner)).expect(200);
    expect(ownerSelf.body.approvedByNamedApprover).toBe(false);
    const fallback = await review(owner, await ask(developer)).expect(200);
    expect(fallback.body.approvedByNamedApprover).toBe(false);
  });

  it("reads the committed approver list after a concurrent policy write", async () => {
    await save(owner, [admin.id]).expect(200);
    const id = await ask(developer);
    const before = await prisma.lease.count({ where: { projectId } });
    let approval: Promise<request.Response> | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.project.update({ where: { id: projectId }, data: { emergencyApproverIds: [owner.id] } });
      approval = review(admin, id).then((result) => result);
      // Wait for the review to reach the policy row before committing its removal.
      for (let attempt = 0; attempt < 60; attempt++) {
        const [scan] = await tx.$queryRaw<Array<{ waiting: boolean }>>`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity
            WHERE pid <> pg_backend_pid() AND wait_event_type = 'Lock'
              AND query LIKE '%SELECT "emergencyApproverIds"%FOR SHARE%') AS waiting
        `;
        if (scan?.waiting) return;
        await delay(50);
        await tx.$executeRaw`SELECT pg_stat_clear_snapshot()`;
      }
      throw new Error("Review did not wait for the project policy lock");
    });
    expect(await approval).toMatchObject({ status: 403, body: { error: "EMERGENCY_APPROVER_REQUIRED" } });
    expect(await prisma.lease.count({ where: { projectId } })).toBe(before);
  });
});
