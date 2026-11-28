import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

// Mock Redis so every limiter evaluation hits the "Redis unreachable" path.
// vi.mock is hoisted — the rate limiter module receives the mocked client.
vi.mock("../src/config/redis", () => ({
  redis: {
    eval: vi.fn(() => Promise.reject(new Error("redis unavailable"))),
  },
}));

import { createRedisRateLimiter } from "../src/middlewares/rate-limiter";

function buildApp(failMode?: "open" | "closed") {
  const mini = express();
  mini.get(
    "/limited",
    createRedisRateLimiter({
      keyPrefix: "aegis:ratelimit:failmode-test:",
      windowSeconds: 60,
      maxRequests: 10,
      ...(failMode !== undefined ? { failMode } : {}),
    }),
    (_req, res) => {
      res.json({ ok: true });
    }
  );
  return mini;
}

describe("rate limiter fail mode on Redis outage", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("answers 503 RATE_LIMIT_UNAVAILABLE when failMode is closed (auth surface posture)", async () => {
    const res = await request(buildApp("closed")).get("/limited");
    expect(res.status).toBe(503);
    expect(res.body.error).toBe("RATE_LIMIT_UNAVAILABLE");
  });

  it("fails open by default — availability first on non-auth surfaces", async () => {
    const res = await request(buildApp(undefined)).get("/limited");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it("fails open when explicitly configured", async () => {
    const res = await request(buildApp("open")).get("/limited");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });
});
