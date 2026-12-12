import { beforeEach, describe, expect, it, vi } from "vitest";
import { revokeDynamicPostgresRole } from "../src/modules/leases/pg-provisioner";

const pg = vi.hoisted(() => ({ connect: vi.fn(), query: vi.fn(), end: vi.fn(), on: vi.fn() }));
vi.mock("../src/modules/leases/target-egress", () => ({ targetClient: async () => pg }));

describe("PostgreSQL cleanup verification", () => {
  const params = { adminUrl: "postgresql://connector@target/test", roleName: "lease_000000000001" };

  beforeEach(() => {
    vi.resetAllMocks();
    pg.end.mockResolvedValue(undefined);
  });

  function simulateTarget(rolePresent: boolean, remainingAfterCleanup: number) {
    pg.query.mockImplementation(async (sql: string) => {
      if (sql.startsWith("SELECT shobj_description")) return { rows: rolePresent ? [{ marker: null, login: true }] : [] };
      if (sql.includes("UNION ALL")) return { rowCount: remainingAfterCleanup };
      return { rows: [], rowCount: 0 };
    });
  }

  it("confirms cleanup on retry only after checking both roles and sessions", async () => {
    simulateTarget(false, 0);
    await expect(revokeDynamicPostgresRole(params)).resolves.toMatchObject({ dropped: false });
    expect(pg.query).toHaveBeenCalledWith(expect.stringMatching(/pg_roles.*UNION ALL.*pg_stat_activity/s), [params.roleName, null]);
  });

  it.each([true, false])("withholds confirmation if the final target check finds access (initial role present: %s)", async present => {
    simulateTarget(present, 1);
    await expect(revokeDynamicPostgresRole(params)).rejects.toThrow("role or session still exists");
    expect(pg.end).toHaveBeenCalled();
  });
});
