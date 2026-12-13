import { expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ lease: { findMany: vi.fn() }, $queryRaw: vi.fn(async () => []) }));
vi.mock("../src/config/prisma", () => ({ prisma: db }));
vi.mock("../src/config/redis", () => ({ createBullMqConnection: () => ({}), createBullMqQueueConnection: () => ({}) }));
vi.mock("bullmq", () => ({ Queue: class {}, Worker: class {} }));
vi.mock("../src/modules/audit/audit.service", () => ({ pruneAuditLogsPastRetention: vi.fn() }));

import { reconcileExpiredLeases } from "../src/modules/reaper/reaper.queue";

it("ends overdue leases before retries, and skips a database once its cleanup fails", async () => {
  const past = new Date(Date.now() - 1_000);
  const later = new Date(Date.now() + 60_000);
  db.lease.findMany
    .mockResolvedValueOnce([
      { id: "a", status: "ACTIVE", expiresAt: past, databaseTargetId: "unreachable" },
      { id: "b", status: "ACTIVE", expiresAt: past, databaseTargetId: "unreachable" },
      { id: "c", status: "ACTIVE", expiresAt: past, databaseTargetId: "healthy" },
      { id: "p", status: "ACTIVE", expiresAt: past, databaseTargetId: null },
    ])
    .mockResolvedValueOnce([
      { id: "d", status: "REVOKING", expiresAt: later, databaseTargetId: "unreachable" },
      { id: "e", status: "REVOKING", expiresAt: later, databaseTargetId: "healthy" },
    ]);
  const reap = vi.fn(async (id: string) => {
    if (id === "a") throw new Error("connect ETIMEDOUT");
    return {};
  });

  const processed = await reconcileExpiredLeases(reap);

  // b and d share the database that just failed; they wait for the next sweep.
  expect(reap.mock.calls.map((call) => call[0])).toEqual(["a", "c", "p", "e"]);
  expect(reap.mock.calls[3]).toEqual(["e", "REVOKED", "system:drift-reconciler", "ttl_expired_reconciled"]);
  expect(processed).toBe(3);
  expect(db.lease.findMany.mock.calls[0]![0].where.OR).toHaveLength(2);
  expect(db.lease.findMany.mock.calls[1]![0].where.status).toEqual({ in: ["REVOKING", "EXPIRING"] });
});
