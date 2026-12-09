import { beforeEach, describe, expect, it, vi } from "vitest";
import { disconnectDatabaseTarget } from "../src/modules/leases/lease.service";
import type { AuthenticatedPrincipal } from "../src/modules/auth/auth.middleware";

const fixture = vi.hoisted(() => ({
  target: { updateMany: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn() },
  lease: { updateMany: vi.fn(), findMany: vi.fn() },
  auditLog: { findFirst: vi.fn() },
  inspect: vi.fn(),
  authorize: vi.fn(),
  record: vi.fn(),
}));
vi.mock("../src/config/prisma", () => {
  const db = {
    project: { findUnique: async () => ({ organizationId: "org" }) },
    databaseTarget: fixture.target, lease: fixture.lease, auditLog: fixture.auditLog,
  };
  return { prisma: { ...db, $transaction: (run: (tx: typeof db) => unknown) => run(db) } };
});
vi.mock("../src/modules/leases/target-inventory", () => ({ inspectLeaseTarget: fixture.inspect }));
vi.mock("../src/modules/auth/auth.middleware", () => ({ assertOrgRole: fixture.authorize }));
vi.mock("../src/modules/audit/audit.service", () => ({ recordAuditEvent: fixture.record }));
vi.mock("../src/config/redis", () => ({ redis: {} }));
vi.mock("../src/modules/reaper/reaper.queue", () => ({}));

const principal = { email: "owner@example.test" } as AuthenticatedPrincipal;
const disconnect = () => disconnectDatabaseTarget(principal, "project", "target");
describe("disconnect decision after grants drain", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fixture.target.updateMany.mockResolvedValue({ count: 1 });
    fixture.target.findFirst.mockResolvedValue({ disconnectRequestedAt: new Date() });
    fixture.lease.findMany.mockResolvedValue([]);
    fixture.target.deleteMany.mockResolvedValue({ count: 1 });
  });

  it.each([
    { findings: ["target_role_missing_lease"], unattributedRoleCount: 0 },
    { findings: [], unattributedRoleCount: 1 },
    { findings: [], unattributedRoleCount: 0, hasUnattributedSession: true },
  ])("keeps the connector while database ownership or access is unresolved", async inventory => {
    fixture.inspect.mockResolvedValue(inventory);
    await expect(disconnect()).resolves.toMatchObject({ status: "PENDING", reason: "INVENTORY_REQUIRES_REVIEW" });
    expect(fixture.target.deleteMany).not.toHaveBeenCalled();
  });

  it("allows a retry after an outage and only removes the requested connector", async () => {
    fixture.inspect.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ findings: [], unattributedRoleCount: 0 });
    await expect(disconnect()).resolves.toMatchObject({ status: "PENDING" });
    expect(fixture.target.deleteMany).not.toHaveBeenCalled();
    await expect(disconnect()).resolves.toMatchObject({ status: "DISCONNECTED" });
    expect(fixture.authorize).toHaveBeenCalledWith(principal, "org", "ADMIN");
    expect(fixture.target.deleteMany).toHaveBeenCalledWith({ where: { id: "target", projectId: "project", disconnectRequestedAt: { not: null } } });
    expect(fixture.record).toHaveBeenCalledWith(expect.objectContaining({ action: "DB_TARGET_DISCONNECTED" }), expect.anything());
  });
});
