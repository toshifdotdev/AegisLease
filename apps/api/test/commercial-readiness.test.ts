import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertOrgRole, type AuthenticatedPrincipal } from "../src/modules/auth/auth.middleware";
import { addOrganizationMember, acceptOrgInvite } from "../src/modules/auth/auth.service";
import { recordLeaseHeartbeat } from "../src/modules/leases/lease.service";
import { requireIsolatedDirectoryTest } from "../src/modules/auth/enterprise-directory";
import { scimAuthenticate } from "../src/modules/scim/scim.service";
import { assertProductionSecretSafety } from "../src/config/env";

const db = vi.hoisted(() => ({
  orgMember: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn() },
  orgInvite: { findUnique: vi.fn(), updateMany: vi.fn() },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  organization: { findUnique: vi.fn() },
  lease: { findUnique: vi.fn(), update: vi.fn() },
  scimToken: { findUnique: vi.fn(), update: vi.fn() },
}));
vi.mock("../src/config/prisma", () => ({ prisma: db }));
vi.mock("../src/config/redis", () => ({ isApiTokenRevokedInRedis: async () => false }));
vi.mock("../src/modules/reaper/reaper.queue", () => ({}));

const machine: AuthenticatedPrincipal = {
  userId: "owner", email: "service:ci", name: "ci", authType: "SERVICE_TOKEN",
  scopedOrgId: "workspace-a", scopedProjectId: "project-a", scopedEnvironment: "dev",
  serviceTokenId: "ci-a",
};
const lease = {
  id: "lease-a", status: "ACTIVE", organizationId: "workspace-a", projectId: "project-a",
  environment: { name: "dev" }, createdByUserId: "owner", issuedByServiceTokenId: "ci-a",
  expiresAt: new Date(Date.now() + 60_000),
};

describe("Machine authority and release safeguards", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.organization.findUnique.mockResolvedValue({ id: "workspace-a" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("grants reader access to a scoped machine and checks the requested role", async () => {
    await expect(assertOrgRole(machine, "workspace-a", "READER")).resolves.toMatchObject({ membership: { role: "READER" } });
    for (const role of ["DEVELOPER", "ADMIN", "OWNER"] as const) {
      await expect(assertOrgRole(machine, "workspace-a", role)).rejects.toMatchObject({ statusCode: 403 });
    }
    await expect(assertOrgRole(machine, "workspace-b", "READER")).rejects.toMatchObject({ statusCode: 403 });
  });

  it("requires an owner to add another owner directly", async () => {
    const principal = { userId: "admin", email: "admin@example.test", name: "Admin", authType: "JWT" as const };
    db.orgMember.findUnique.mockResolvedValue({ role: "ADMIN", organization: { id: "workspace-a" } });
    await expect(addOrganizationMember(principal, "workspace-a", { email: "peer@example.test", role: "OWNER" }))
      .rejects.toMatchObject({ code: "INSUFFICIENT_ROLE" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rechecks the current seat ceiling when an outstanding invite is accepted", async () => {
    const principal = { userId: "invited", email: "invited@example.test", name: "Invited", authType: "JWT" as const };
    db.orgInvite.findUnique.mockResolvedValue({
      id: "invite", organizationId: "workspace-a", email: principal.email, expiresAt: new Date(Date.now() + 60_000),
    });
    db.orgMember.findUnique.mockResolvedValue(null);
    db.$transaction.mockImplementation(async (fn) => fn(db));
    db.$queryRaw.mockResolvedValue([{ planTier: "SPARK" }]);
    db.orgMember.count.mockResolvedValue(1);
    await expect(acceptOrgInvite(principal, { token: "synthetic-invite" })).rejects.toMatchObject({ code: "PLAN_QUOTA_EXCEEDED" });
    expect(db.orgInvite.updateMany).not.toHaveBeenCalled();
    expect(db.orgMember.create).not.toHaveBeenCalled();
  });

  it("accepts a heartbeat from the issuing machine", async () => {
    db.lease.findUnique.mockResolvedValue(lease);
    await expect(recordLeaseHeartbeat(machine, lease.id)).resolves.toMatchObject({ leaseId: lease.id });
    expect(db.lease.update).toHaveBeenCalledOnce();
  });

  it.each([
    { organizationId: "workspace-b" },
    { projectId: "project-b" },
    { environment: { name: "prod" } },
    { issuedByServiceTokenId: "ci-b" },
    { issuedByServiceTokenId: null },
  ])("preserves lease ownership across scope and legacy records (%o)", async (fields) => {
    db.lease.findUnique.mockResolvedValue({ ...lease, ...fields });
    await expect(recordLeaseHeartbeat(machine, lease.id)).rejects.toMatchObject({ statusCode: 403 });
    expect(db.lease.update).not.toHaveBeenCalled();
  });

  it.each(["production", "development", ""])("holds the legacy directory flow in %s", (mode) => {
    vi.stubEnv("NODE_ENV", mode);
    expect(requireIsolatedDirectoryTest).toThrow(/temporarily unavailable/);
  });

  it("honors a downgrade when an existing SCIM token is authenticated", async () => {
    db.scimToken.findUnique.mockResolvedValue({ revokedAt: null, organization: { planTier: "WARD" } });
    await expect(scimAuthenticate("Bearer agl_scim_fixture")).rejects.toMatchObject({ code: "PLAN_QUOTA_EXCEEDED" });
    expect(db.scimToken.update).not.toHaveBeenCalled();
  });

  it("checks the effective production key even when an envelope is configured", () => {
    vi.stubEnv("AEGIS_MASTER_KEK_ENVELOPE", "fixture");
    expect(() => assertProductionSecretSafety({
      JWT_SECRET: "synthetic-arbitrary-signing-key",
      AEGIS_MASTER_KEK: "0123456789ABCDEF".repeat(4),
    }, "production")).toThrow(/AEGIS_MASTER_KEK/);
  });
});
