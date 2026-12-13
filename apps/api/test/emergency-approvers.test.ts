import { randomUUID } from "node:crypto";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";
import { approveFixtureHttpDestination } from "./fixtures/http-egress";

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
  let admin2: Person;
  let developer: Person;
  let outsider: Person;

  const settings = () => `/api/projects/${projectId}/emergency-approvers`;
  const save = (who: Person, approverIds: string[]) => request(app).put(settings()).set(who.auth).send({ approverIds });
  const ask = async (who: Person, project = projectId, environment = "dev") => (await request(app).post("/api/access-requests").set(who.auth)
    .send({ projectId: project, environment, leaseType: "STATIC_ENV_BUNDLE", scope: "READ_ONLY",
      requestedTtlSeconds: 300, reason: "Exercise the emergency review policy" }).expect(201)).body.id as string;
  const review = (who: Person, id: string, approvedTtlSeconds?: number) => request(app).post(`/api/access-requests/${id}/review`).set(who.auth)
    .send({ decision: "APPROVED", approvedTtlSeconds });
  const requireTwo = (who: Person, prodRequiresTwoApprovals: boolean) => request(app).put(settings()).set(who.auth)
    .send({ prodRequiresTwoApprovals });

  beforeAll(async () => {
    owner = await register("owner", true);
    admin = await register("admin");
    admin2 = await register("admin2");
    developer = await register("developer");
    outsider = await register("outsider");
    await prisma.organization.update({ where: { id: organizationId }, data: { planTier: "SHIELD" } });
    await prisma.orgMember.createMany({ data: [
      { organizationId, userId: admin.id, role: "ADMIN" },
      { organizationId, userId: admin2.id, role: "ADMIN" },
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
    expect(listed.body.candidates.map((candidate: { user: { id: string } }) => candidate.user.id).sort()).toEqual([admin.id, admin2.id, owner.id].sort());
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
    // With nobody named, an owner's own request still needs the admin, who is here to approve it.
    const ownRequest = await ask(owner);
    expect((await review(owner, ownRequest).expect(403)).body.error).toBe("SELF_APPROVAL_FORBIDDEN");
    const ownerSelf = await review(admin, ownRequest).expect(200);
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

  it("gates the production setting to owners and issues only after two distinct approvals", async () => {
    const config = await request(app).get(settings()).set(admin.auth).expect(200);
    expect(config.body.prodRequiresTwoApprovals).toBe(false);
    await requireTwo(admin, true).expect(403);
    await save(owner, []).expect(200);
    expect((await requireTwo(owner, true).expect(200)).body.prodRequiresTwoApprovals).toBe(true);
    const change = await prisma.auditLog.findFirstOrThrow({ where: { projectId, action: "PROD_APPROVAL_POLICY_UPDATED" } });
    expect(change.metadata).toEqual({ prodRequiresTwoApprovals: true });

    const id = await ask(developer, projectId, "prod");
    const before = await prisma.lease.count({ where: { projectId } });
    const first = await review(admin, id, 120).expect(200);
    expect(first.body).toMatchObject({ status: "PENDING", approvalsRequired: 2, approvalsReceived: 1,
      firstApprovedByUserId: admin.id, issuedLeaseId: null, firstApprovedTtlSeconds: 120 });
    expect(await prisma.lease.count({ where: { projectId } })).toBe(before);
    await request(app).post(`/api/access-requests/${id}/claim`).set(developer.auth).expect(409);
    expect((await review(admin, id).expect(409)).body.error).toBe("ALREADY_APPROVED");
    const inbox = await request(app).get(`/api/projects/${projectId}/inbox`).set(admin.auth).expect(200);
    expect(inbox.body.items).toContainEqual(expect.objectContaining({
      id: `request:${id}`, canApprove: false, canDeny: true,
      request: expect.objectContaining({ approvalsRequired: 2, approvalsReceived: 1, firstApprovedBy: { id: admin.id, name: "admin" } }),
    }));
    const list = await request(app).get(`/api/projects/${projectId}/access-requests`).set(owner.auth).expect(200);
    expect(list.body.requests).toContainEqual(expect.objectContaining({ id, canApprove: true, approvalsRequired: 2, approvalsReceived: 1 }));

    const second = await review(owner, id, 240).expect(200);
    expect(second.body).toMatchObject({ status: "APPROVED", approvalsRequired: 2, approvalsReceived: 2, approvedTtlSeconds: 120 });
    const lease = await prisma.lease.findUniqueOrThrow({ where: { id: second.body.issuedLeaseId } });
    expect(lease.ttlSeconds).toBe(120);
    expect(await prisma.lease.count({ where: { projectId } })).toBe(before + 1);
    const audits = await prisma.auditLog.findMany({
      where: { targetId: id, action: { in: ["ACCESS_REQUEST_FIRST_APPROVAL", "ACCESS_REQUEST_APPROVED"] } }, orderBy: { sequence: "asc" },
    });
    expect(audits.map((entry) => entry.action)).toEqual(["ACCESS_REQUEST_FIRST_APPROVAL", "ACCESS_REQUEST_APPROVED"]);
    expect(audits[0]?.metadata).toMatchObject({ approvedTtlSeconds: 120, namedApprover: false });
    expect(audits[1]?.metadata).toMatchObject({ approvalsRequired: 2, issuedLeaseId: lease.id });
    await request(app).post(`/api/access-requests/${id}/claim`).set(developer.auth).expect(200);
  });

  it("excludes the requester and enforces the named list on both approvals, while a denial ends the request", async () => {
    // One named approver could never give both approvals.
    expect((await save(owner, [admin.id]).expect(400)).body.error).toBe("TOO_FEW_EMERGENCY_APPROVERS");
    await save(owner, [admin.id, admin2.id]).expect(200);
    expect((await review(owner, await ask(owner, projectId, "prod")).expect(403)).body.error).toBe("SELF_APPROVAL_FORBIDDEN");
    const id = await ask(developer, projectId, "prod");
    const before = await prisma.lease.count({ where: { projectId } });
    expect((await review(owner, id).expect(403)).body.error).toBe("EMERGENCY_APPROVER_REQUIRED");
    await review(admin, id).expect(200);
    expect((await review(owner, id).expect(403)).body.error).toBe("EMERGENCY_APPROVER_REQUIRED");
    await request(app).post(`/api/access-requests/${id}/review`).set(owner.auth).send({ decision: "DENIED" }).expect(200);
    await review(admin2, id).expect(409);
    expect(await prisma.lease.count({ where: { projectId } })).toBe(before);
  });

  it("keeps non-production at one approval and serializes concurrent production reviews", async () => {
    await save(owner, []).expect(200);
    const own = await ask(owner, projectId, "prod");
    expect((await review(owner, own).expect(403)).body.error).toBe("SELF_APPROVAL_FORBIDDEN");
    await review(admin, own).expect(200);
    expect((await review(owner, own).expect(403)).body.error).toBe("SELF_APPROVAL_FORBIDDEN");
    for (const environment of ["dev", "staging"]) {
      const once = await review(owner, await ask(developer, projectId, environment)).expect(200);
      expect(once.body).toMatchObject({ status: "APPROVED", approvalsRequired: 1, approvalsReceived: 1 });
    }
    const id = await ask(developer, projectId, "prod");
    const before = await prisma.lease.count({ where: { projectId } });
    const results = await Promise.all([review(owner, id), review(admin, id)]);
    expect(results.map((result) => result.status)).toEqual([200, 200]);
    expect(results.map((result) => result.body.status).sort()).toEqual(["APPROVED", "PENDING"]);
    expect(await prisma.lease.count({ where: { projectId } })).toBe(before + 1);

    const waiting = await ask(developer, projectId, "prod");
    await review(admin, waiting).expect(200);
    await requireTwo(owner, false).expect(200);
    await review(admin, waiting).expect(409);
    expect((await review(owner, waiting).expect(200)).body.approvalsRequired).toBe(2);
    // The owner's own request needs another reviewer while one exists; it needs only one.
    const ownProd = await ask(owner, projectId, "prod");
    expect((await review(owner, ownProd).expect(403)).body.error).toBe("SELF_APPROVAL_FORBIDDEN");
    expect((await review(admin, ownProd).expect(200)).body.approvalsRequired).toBe(1);
  });

  it("drops a first approval whose reviewer can no longer approve", async () => {
    await save(owner, []).expect(200);
    await requireTwo(owner, true).expect(200);
    const id = await ask(developer, projectId, "prod");
    await review(admin2, id).expect(200);
    await prisma.orgMember.update({ where: { organizationId_userId: { organizationId, userId: admin2.id } }, data: { role: "DEVELOPER" } });
    // The demoted admin's vote no longer counts, so this approval becomes the first one.
    const restarted = await review(owner, id).expect(200);
    expect(restarted.body).toMatchObject({ status: "PENDING", approvalsReceived: 1, firstApprovedByUserId: owner.id });
    const firsts = await prisma.auditLog.findMany({ where: { targetId: id, action: "ACCESS_REQUEST_FIRST_APPROVAL" }, orderBy: { sequence: "asc" } });
    expect(firsts.map((entry) => entry.metadata)).toEqual([
      expect.not.objectContaining({ replacedFirstApproverId: expect.anything() }),
      expect.objectContaining({ replacedFirstApproverId: admin2.id }),
    ]);
    expect((await review(admin, id).expect(200)).body.status).toBe("APPROVED");
  });

  it("sends review links for creation and the first vote through the approved webhook route", async () => {
    const received: Array<{ event: string; data: { reviewUrl: string } }> = [];
    const receiver = http.createServer((req, res) => {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        received.push(JSON.parse(body));
        res.writeHead(204).end();
      });
    });
    await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
    try {
      const url = `http://127.0.0.1:${(receiver.address() as { port: number }).port}/review`;
      approveFixtureHttpDestination(projectId, url, { kind: "webhook" });
      await request(app).post(`/api/projects/${projectId}/webhooks`).set(owner.auth).send({
        name: "Review fixture", url, events: ["ACCESS_REQUEST_CREATED", "ACCESS_REQUEST_FIRST_APPROVAL"],
      }).expect(201);
      await requireTwo(owner, true).expect(200);
      const id = await ask(developer, projectId, "prod");
      await review(admin, id, 120).expect(200);
      await vi.waitFor(() => expect(received).toHaveLength(2));
      expect(received.map((entry) => entry.event).sort()).toEqual(["ACCESS_REQUEST_CREATED", "ACCESS_REQUEST_FIRST_APPROVAL"]);
      for (const event of received) {
        const link = new URL(event.data.reviewUrl);
        expect(link.pathname).toBe("/dashboard/access-requests");
        expect([...link.searchParams.entries()]).toEqual([["request", id]]);
        expect(event.data).toMatchObject({ requestId: id, environment: "prod", requester: expect.any(String) });
      }
      await request(app).get(`/api/access-requests/${id}`).expect(401);
      await request(app).get(`/api/access-requests/${id}`).set(outsider.auth).expect(403);
      const linked = await request(app).get(`/api/access-requests/${id}`).set(owner.auth).expect(200);
      expect(linked.body).toMatchObject({ id, status: "PENDING", canApprove: true, approvalsReceived: 1 });
    } finally {
      await new Promise<void>((resolve) => receiver.close(() => resolve()));
      vi.unstubAllEnvs();
    }
  });
});
