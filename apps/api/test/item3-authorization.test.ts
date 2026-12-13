import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { assertOrgRole, assertServiceTokenScope, type AuthenticatedPrincipal } from "../src/modules/auth/auth.middleware";
import { claimApprovedAccessRequestCredentials, reviewAccessRequest } from "../src/modules/jit/jit.service";
import { consumeAndForwardScopedProxy, issueScopedProxyLease } from "../src/modules/proxy/proxy.service";
import { deletePersonalSecretOverride, upsertPersonalSecretOverride } from "../src/modules/vault/vault.service";
import { createProjectWebhook, performWebhookDelivery } from "../src/modules/webhooks/webhook.service";

const db = vi.hoisted(() => ({
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
  orgMember: { findUnique: vi.fn(), count: vi.fn() },
  project: { findUnique: vi.fn() },
  personalSecretOverride: { findUnique: vi.fn(), delete: vi.fn() },
  accessRequest: { findUnique: vi.fn() },
  lease: { findFirst: vi.fn(), create: vi.fn(), findUnique: vi.fn() },
  secret: { findUnique: vi.fn() },
  secretVersion: { findUnique: vi.fn() },
  projectWebhook: { create: vi.fn(), update: vi.fn() },
  webhookDelivery: { findUnique: vi.fn(), update: vi.fn() },
}));
const redis = vi.hoisted(() => ({ getdel: vi.fn(), eval: vi.fn(), hmget: vi.fn(async () => [null, null]) }));
const resolveEnvelopeKek = vi.hoisted(() => vi.fn());
vi.mock("../src/config/prisma", () => ({ prisma: db }));
vi.mock("../src/config/redis", () => ({ redis }));
vi.mock("../src/modules/reaper/reaper.queue", () => ({}));
vi.mock("../src/modules/crypto/org-kek", () => ({ resolveEnvelopeKek, getOrgKek: vi.fn() }));

const requester = { userId: "fixture-user", name: "Fixture User", email: "user@example.test", authType: "JWT" } as const;
const org = { id: "workspace-a", planTier: "WARD" } as const;
const dev = { id: "dev-fixture", name: "dev", maxLeaseTtlSeconds: 3600 } as const;
const project = { id: "project-a", organizationId: org.id, environments: [dev] };
const request = {
  id: "request-a", organizationId: org.id, projectId: project.id, requestedByUserId: requester.userId,
  environmentName: "dev", leaseType: "POSTGRES_DYNAMIC", issuedLeaseId: "lease-a", status: "APPROVED",
};
const sameWorkspacePat = { ...requester, authType: "API_TOKEN", scopedOrgId: org.id } as const;
const otherWorkspacePat = { ...sameWorkspacePat, scopedOrgId: "workspace-b" };
const destination = "http://service.example.test:1234";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AEGIS_HTTP_EGRESS_ROUTES", "{}");
  db.orgMember.findUnique.mockResolvedValue({ role: "DEVELOPER", organization: org });
  db.project.findUnique.mockResolvedValue(project);
  db.accessRequest.findUnique.mockResolvedValue(request);
});
afterEach(() => vi.unstubAllEnvs());

it("rejects a PAT missing its workspace binding", async () => {
  const principal = { ...sameWorkspacePat, scopedOrgId: undefined };
  await expect(assertOrgRole(principal, org.id, "READER")).rejects.toMatchObject({ code: "FORBIDDEN_ORG_SCOPE" });
  expect(db.orgMember.findUnique).not.toHaveBeenCalled();
});

it("requires an exact environment for an environment-scoped service token", () => {
  const principal: AuthenticatedPrincipal = {
    ...requester, authType: "SERVICE_TOKEN", scopedOrgId: org.id,
    scopedProjectId: project.id, scopedEnvironment: "dev",
  };
  expect(() => assertServiceTokenScope(principal, project.id, "dev")).not.toThrow();
  expect(() => assertServiceTokenScope(principal, project.id, "prod")).toThrow(/does not grant access/);
  expect(() => assertServiceTokenScope({ ...principal, scopedEnvironment: undefined }, project.id, "dev"))
    .toThrow(/does not grant access/);
});

it("checks the current workspace before consuming a JIT claim", async () => {
  await expect(claimApprovedAccessRequestCredentials(otherWorkspacePat, request.id))
    .rejects.toMatchObject({ code: "FORBIDDEN_ORG_SCOPE" });
  db.orgMember.findUnique.mockResolvedValue(null);
  await expect(claimApprovedAccessRequestCredentials(requester, request.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(db.lease.findFirst).not.toHaveBeenCalled();
  expect(redis.getdel).not.toHaveBeenCalled();
});

it("checks the approved lease is active in the requester's environment before consuming a claim", async () => {
  db.lease.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: request.issuedLeaseId });
  await expect(claimApprovedAccessRequestCredentials(sameWorkspacePat, request.id))
    .rejects.toMatchObject({ code: "JIT_LEASE_UNAVAILABLE" });
  expect(redis.getdel).not.toHaveBeenCalled();
  expect(db.lease.findFirst).toHaveBeenCalledWith({ where: {
    id: request.issuedLeaseId, organizationId: org.id, projectId: project.id,
    createdByUserId: requester.userId, environment: { name: "dev" }, type: "POSTGRES_DYNAMIC",
    databaseTarget: { projectId: project.id, environmentName: "dev", isSandbox: false, disconnectRequestedAt: null },
    status: "ACTIVE", expiresAt: { gt: expect.any(Date) },
  }, select: { id: true } });
  redis.getdel.mockResolvedValue(null);
  await expect(claimApprovedAccessRequestCredentials(sameWorkspacePat, request.id))
    .rejects.toMatchObject({ code: "JIT_CREDENTIALS_ALREADY_CLAIMED" });
  expect(redis.getdel.mock.calls).toEqual([
    [`aegis:jit:claim:${request.id}:${request.issuedLeaseId}`],
    [`aegis:jit:claim:${request.id}`],
  ]);
});

it("checks current requester membership before approving a pending JIT request", async () => {
  db.$transaction.mockImplementation(async (fn) => fn(db));
  db.$queryRaw.mockResolvedValueOnce([{ emergencyApproverIds: [], prodRequiresTwoApprovals: false }])
    .mockResolvedValueOnce([{ status: "PENDING", firstApprovedAt: null, firstApprovedByUserId: null, firstApprovedTtlSeconds: null }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ deactivatedAt: null }]);
  db.orgMember.findUnique.mockResolvedValueOnce({ role: "ADMIN", organization: org })
    .mockResolvedValueOnce({ role: "ADMIN", organization: org }).mockResolvedValueOnce(null);
  db.accessRequest.findUnique.mockResolvedValue({ ...request, status: "PENDING", requestedBy: {
    id: requester.userId, email: requester.email, name: requester.name, deactivatedAt: null,
  } });
  await expect(reviewAccessRequest({ ...requester, userId: "reviewer" }, request.id, { decision: "APPROVED" }))
    .rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(db.lease.create).not.toHaveBeenCalled();
});

it("requires membership and the environment's write role for personal override mutations", async () => {
  const row = { id: "override-a", userId: requester.userId, environment: { name: "prod", project } };
  db.personalSecretOverride.findUnique.mockResolvedValue(row);
  await expect(deletePersonalSecretOverride(otherWorkspacePat, row.id)).rejects.toMatchObject({ code: "FORBIDDEN_ORG_SCOPE" });
  await expect(deletePersonalSecretOverride(sameWorkspacePat, row.id)).rejects.toMatchObject({ code: "INSUFFICIENT_ROLE" });
  await expect(upsertPersonalSecretOverride(requester, {
    projectId: project.id, environment: "prod", key: "FIXTURE", value: "synthetic-value",
  })).rejects.toMatchObject({ code: "INSUFFICIENT_ROLE" });
  expect(db.personalSecretOverride.delete).not.toHaveBeenCalled();
  db.personalSecretOverride.findUnique.mockResolvedValue({ ...row, environment: { ...row.environment, name: "dev" } });
  await expect(deletePersonalSecretOverride(sameWorkspacePat, row.id)).resolves.toEqual({ id: row.id, deleted: true });
});

it("checks route approval at proxy issuance and before reading any backing credential for an existing lease", async () => {
  const secret = { id: "secret-a", key: "FIXTURE", environment: { ...dev, project } };
  db.secret.findUnique.mockResolvedValue(secret);
  await expect(issueScopedProxyLease(requester, {
    projectId: project.id, environment: "dev", secretKey: secret.key, upstreamBaseUrl: destination,
    headerName: "Authorization", headerPrefix: "Bearer ", maxRequests: 1, allowedMethods: ["GET"],
    allowedPathPrefixes: ["/"], ttlSeconds: 60,
  })).rejects.toMatchObject({ code: "HTTP_DESTINATION_DENIED" });
  expect(db.lease.create).not.toHaveBeenCalled();

  redis.eval.mockResolvedValue([0, "OK", secret.id, destination, "Authorization", "Bearer ", request.issuedLeaseId]);
  db.lease.findUnique.mockResolvedValue({ status: "ACTIVE", expiresAt: new Date(Date.now() + 60_000) });
  await expect(consumeAndForwardScopedProxy({
    rawProxyToken: "synthetic", method: "GET", subPath: "/", queryString: "", incomingHeaders: {},
  })).rejects.toMatchObject({ code: "HTTP_DESTINATION_DENIED" });
  expect(db.secretVersion.findUnique).not.toHaveBeenCalled();
});

it("refuses a proxy token the database revoked even when Redis still allows it", async () => {
  const secret = { id: "secret-a", key: "FIXTURE", environment: { ...dev, project } };
  db.secret.findUnique.mockResolvedValue(secret);
  // Redis lost its revocation marker (eviction, failover, or the revoke ran while it was down).
  redis.eval.mockResolvedValue([0, "OK", secret.id, destination, "Authorization", "Bearer ", request.issuedLeaseId]);
  for (const row of [{ status: "REVOKED", expiresAt: new Date(Date.now() + 60_000) }, null]) {
    db.lease.findUnique.mockResolvedValueOnce(row);
    await expect(consumeAndForwardScopedProxy({
      rawProxyToken: "synthetic", method: "GET", subPath: "/", queryString: "", incomingHeaders: {},
    })).rejects.toMatchObject({ code: "LEASE_REVOKED" });
  }
  db.lease.findUnique.mockResolvedValueOnce({ status: "ACTIVE", expiresAt: new Date(Date.now() - 1000) });
  await expect(consumeAndForwardScopedProxy({
    rawProxyToken: "synthetic", method: "GET", subPath: "/", queryString: "", incomingHeaders: {},
  })).rejects.toMatchObject({ code: "LEASE_EXPIRED" });
  expect(db.secretVersion.findUnique).not.toHaveBeenCalled();
});

it("checks route approval at webhook registration and before signing an existing delivery", async () => {
  db.orgMember.findUnique.mockResolvedValue({ role: "ADMIN", organization: org });
  await expect(createProjectWebhook(requester, { projectId: project.id, url: destination, events: ["SECRET_ROTATED"] }))
    .rejects.toMatchObject({ code: "HTTP_DESTINATION_DENIED" });
  expect(db.projectWebhook.create).not.toHaveBeenCalled();

  db.webhookDelivery.findUnique.mockResolvedValue({
    id: "delivery-a", ok: false, webhook: { id: "webhook-a", projectId: project.id, url: destination, isActive: true },
  });
  await expect(performWebhookDelivery("delivery-a", 1)).rejects.toMatchObject({ code: "HTTP_DESTINATION_DENIED" });
  expect(resolveEnvelopeKek).not.toHaveBeenCalled();
  expect(db.webhookDelivery.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ ok: false }) }));
});
