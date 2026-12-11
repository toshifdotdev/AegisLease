import { describe, expect, it } from "vitest";
import { explainDrillFailure, isDrillDue, nextDrillAt } from "../src/modules/leases/drill-rules";

// Pure unit tests: no database, Redis or network.
const now = new Date("2026-12-19T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe("revocation drill scheduling", () => {
  it("runs a first drill at once, then every interval", () => {
    expect(isDrillDue({ drillEnabled: true, drillIntervalHours: 24, drillLastRunAt: null }, now)).toBe(true);
    expect(isDrillDue({ drillEnabled: true, drillIntervalHours: 24, drillLastRunAt: hoursAgo(23) }, now)).toBe(false);
    expect(isDrillDue({ drillEnabled: true, drillIntervalHours: 24, drillLastRunAt: hoursAgo(24) }, now)).toBe(true);
    expect(isDrillDue({ drillEnabled: false, drillIntervalHours: 6, drillLastRunAt: null }, now)).toBe(false);
  });

  it("says when the next drill runs", () => {
    expect(nextDrillAt({ drillEnabled: false, drillIntervalHours: 24, drillLastRunAt: null }, now)).toBeNull();
    expect(nextDrillAt({ drillEnabled: true, drillIntervalHours: 6, drillLastRunAt: hoursAgo(1) }, now)?.toISOString()).toBe("2026-12-19T17:00:00.000Z");
  });
});

describe("revocation drill failures in plain words", () => {
  it.each([
    ["revoke", "Lease sessions have not drained", /pg_signal_backend/],
    ["revoke", "permission denied to terminate process", /pg_signal_backend/],
    ["issue", "permission denied to create role", /CREATEROLE/],
    ["issue", "connect ECONNREFUSED 10.0.0.5:5432", /couldn't be reached/],
    ["connect", "password authentication failed for user \"lease_x\"", /pg_hba\.conf/],
    ["revoke", "Lease role or session still exists", /still showed the test login/],
    ["session_survived", "The open session still answered after the revoke.", /still answered/],
  ] as const)("%s: %s", (step, raw, expected) => {
    const text = explainDrillFailure(step, raw);
    expect(text).toMatch(expected);
    expect(text).toContain(raw.slice(0, 20)); // the original error is kept
  });

  it("falls back to the raw message", () => {
    expect(explainDrillFailure("issue", "something odd")).toBe("something odd");
    expect(explainDrillFailure("issue", "")).toMatch(/without an error message/);
  });
});
