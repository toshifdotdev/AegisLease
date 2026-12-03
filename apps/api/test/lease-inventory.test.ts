import { describe, expect, it } from "vitest";
import { compareLeaseInventory } from "../src/modules/leases/target-inventory";

const now = new Date("2026-12-03T00:00:00Z");
const expiresAt = new Date(now.getTime() + 10000);
const lease = { id: "l", pgRoleName: "lease_000000000001", pgOwnershipMarker: "aegislease:v1:t:l",
  status: "ACTIVE" as const, expiresAt };
const role = { name: lease.pgRoleName, marker: lease.pgOwnershipMarker, login: true, deadline: expiresAt, sessions: 2 };

describe("PostgreSQL lease inventory", () => {
  it("matches both marked and historical active leases with the expected deadline", () => {
    for (const marker of [lease.pgOwnershipMarker, null]) {
      expect(compareLeaseInventory("t", [{ ...lease, pgOwnershipMarker: marker }], [{ ...role, marker }], now))
        .toEqual({ targetId: "t", findings: [], unattributedRoleCount: 0 });
    }
  });

  it("reports missing roles, surviving terminal roles and discrepancies on active roles", () => {
    expect(compareLeaseInventory("t", [lease], [], now).findings[0]?.issue).toBe("active_lease_missing_role");
    expect(compareLeaseInventory("t", [{ ...lease, status: "REVOKED" }], [role], now).findings[0])
      .toMatchObject({ issue: "terminal_lease_has_role", sessions: 2 });
    const mismatch = { ...role, marker: null, login: false, deadline: null };
    expect(compareLeaseInventory("t", [lease], [mismatch], expiresAt).findings.map(f => f.issue)).toEqual([
      "active_role_login_disabled", "role_deadline_mismatch", "overdue_lease_has_role", "ownership_mismatch",
    ]);
  });

  it("attributes target-only roles by marker and counts ambiguous historical names", () => {
    const scan = compareLeaseInventory("t", [], [role, { ...role, name: "legacy", marker: null },
      { ...role, name: "other", marker: "aegislease:v1:other:l" }], now);
    expect(scan.unattributedRoleCount).toBe(1);
    expect(scan.findings).toEqual([{ issue: "target_role_missing_lease", roleName: role.name, leaseId: null, sessions: 2 }]);
  });
});
