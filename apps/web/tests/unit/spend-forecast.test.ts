import { expect, it } from "vitest";
import { forecastCap, recordSpend } from "../../src/components/console/proxy/spend-forecast";

const first = { at: 100_000, spentUsd: 3.3 };
const next = { at: 160_000, spentUsd: 3.7 };

it("estimates from fresh settled spend with time left before expiry", () => {
  expect(forecastCap([first, next], 5, 400_000, 160_000)).toBeCloseTo(355_000, 3);
  expect(forecastCap([first, next], 5, 300_000, 160_000)).toBeNull();
  expect(forecastCap([first, next], 5, 400_000, 210_000)).toBeNull();
  expect(forecastCap([next], 5, 400_000, 160_000)).toBeNull();
  expect(forecastCap([first, { ...next, spentUsd: 3.31 }], 5, 400_000, 160_000)).toBeNull();
});

it("bounds the observation window and resets when metering restarts", () => {
  expect(recordSpend([first], first)).toEqual([first]);
  expect(recordSpend([first], { ...next, spentUsd: 0 })).toEqual([{ ...next, spentUsd: 0 }]);
  expect(recordSpend([first], { ...next, at: 230_000 })).toEqual([{ ...next, at: 230_000 }]);
});
