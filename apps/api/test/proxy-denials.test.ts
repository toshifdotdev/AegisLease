import { expect, it } from "vitest";
import { denialSummary } from "../src/modules/proxy/proxy-denials";

it("reads legacy hashes without denial fields", () => {
  expect(denialSummary({ usedRequests: "7" })).toEqual({ total: 0, byCode: {}, lastCode: null });
});
it("counts distinct public refusal codes including explicitly blocked paths", () => {
  expect(denialSummary({ "denied:PROXY_PATH_BLOCKED": "19", "denied:PROXY_PATH_FORBIDDEN": "2",
    "logged:PROXY_PATH_BLOCKED": "7", lastDenial: "PROXY_PATH_FORBIDDEN" })).toEqual({
    total: 21, byCode: { PROXY_PATH_BLOCKED: 19, PROXY_PATH_FORBIDDEN: 2 }, lastCode: "PROXY_PATH_FORBIDDEN",
  });
});
it("ignores unknown and malformed counters", () => {
  expect(denialSummary({ "denied:OTHER": "100", "denied:LEASE_REVOKED": "-1", lastDenial: "OTHER" }).total).toBe(0);
});
