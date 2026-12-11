import { expect, it } from "vitest";
import { accessHistory, HISTORY_WINDOW_MS } from "../../src/components/console/leases/access-history";

const now = 2 * HISTORY_WINDOW_MS;
const base = { id: "lease", databaseTargetId: "db", type: "POSTGRES_DYNAMIC", issuedTo: "reviewer@example.test",
  createdAt: new Date(now - 2 * HISTORY_WINDOW_MS).toISOString(), expiresAt: new Date(now - HISTORY_WINDOW_MS / 4).toISOString(),
  revokedAt: null } as const;

it("clips earlier starts and uses the confirmation timestamp for an ended lease", () => {
  const end = now - HISTORY_WINDOW_MS / 8;
  const [entry] = accessHistory([{ ...base, status: "EXPIRED", verification: {
    state: "CONFIRMED", requestedAt: null, lastAttemptAt: null, verifiedAt: new Date(end).toISOString(),
  } }], "db", now);
  expect(entry).toMatchObject({ offset: 0, fraction: 0.875, end, unconfirmed: false });
});

it("keeps unconfirmed cleanup visible and omits other targets and unissued access", () => {
  const entries = accessHistory([
    { ...base, status: "REVOKING" },
    { ...base, id: "other", databaseTargetId: "other", status: "ACTIVE" },
    { ...base, id: "starting", status: "PROVISIONING" },
  ], "db", now);
  expect(entries).toMatchObject([{ id: "lease", end: now, fraction: 1, unconfirmed: true }]);
});
