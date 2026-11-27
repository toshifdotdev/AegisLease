import express from "express";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { createRedisRateLimiter } from "../src/middlewares/rate-limiter";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

// Unique namespace so this suite's sliding-window counters never collide with
// the phase suites sharing the same Redis instance.
const TEST_LIMITER_PREFIX = `aegis:ratelimit:hardening-${Date.now().toString(36)}:`;

function buildRateLimitedTestApp(maxRequests: number) {
  const mini = express();
  mini.get(
    "/limited",
    createRedisRateLimiter({
      keyPrefix: TEST_LIMITER_PREFIX,
      windowSeconds: 60,
      maxRequests,
    }),
    (_req, res) => {
      res.json({ ok: true });
    }
  );
  return mini;
}

describe("API production security hardening", () => {
  afterAll(async () => {
    const keys = await redis.keys(`${TEST_LIMITER_PREFIX}*`);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("sets baseline security headers and a fresh x-request-id on every response", async () => {
    const res = await request(app).get("/api/health").expect(200);

    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["referrer-policy"]).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(res.headers["permissions-policy"]).toContain("camera=()");
    expect(res.headers["x-powered-by"]).toBeUndefined();

    const requestId = res.headers["x-request-id"];
    expect(requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
  });

  it("propagates a trusted inbound x-request-id instead of minting a new one", async () => {
    const res = await request(app)
      .get("/api/health")
      .set("x-request-id", "trace-correlation-id-12345")
      .expect(200);

    expect(res.headers["x-request-id"]).toBe("trace-correlation-id-12345");
  });

  it("serves a strictly valid OpenAPI 3.1.0 specification at GET /api/openapi.json", async () => {
    const res = await request(app).get("/api/openapi.json").expect(200);

    expect(res.body.openapi).toBe("3.1.0");
    const validHttpMethods = new Set([
      "get",
      "put",
      "post",
      "delete",
      "options",
      "head",
      "patch",
      "trace",
      "parameters",
      "summary",
      "description",
    ]);

    const paths = res.body.paths as Record<string, Record<string, unknown>>;
    expect(Object.keys(paths).length).toBeGreaterThanOrEqual(35);

    for (const [routePath, pathItem] of Object.entries(paths)) {
      for (const key of Object.keys(pathItem)) {
        expect(
          validHttpMethods.has(key),
          `Invalid OpenAPI operation "${key}" on path ${routePath}`
        ).toBe(true);
      }
    }
  });

  it("attaches Redis sliding-window rate limit headers on guarded auth and burn endpoints", async () => {
    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({
        email: `hardening-${Date.now()}@aegislease.dev`,
        password: "WrongPassword123!",
      })
      .expect(401);
    expect(loginRes.headers["x-ratelimit-limit"]).toBe("120");
    expect(Number(loginRes.headers["x-ratelimit-remaining"])).toBeLessThan(120);

    const burnRes = await request(app)
      .get(`/api/burn/brn_nonexistent_${Date.now()}/meta`)
      .expect(410);
    expect(burnRes.headers["x-ratelimit-limit"]).toBe("120");
    expect(Number(burnRes.headers["x-ratelimit-remaining"])).toBeLessThan(120);
  });

  it("returns 429 RATE_LIMITED with Retry-After once the sliding window quota is exhausted", async () => {
    const mini = buildRateLimitedTestApp(3);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => request(mini).get("/limited"))
    );

    const admitted = responses.filter((r) => r.status === 200);
    const blocked = responses.filter((r) => r.status === 429);
    expect(admitted).toHaveLength(3);
    expect(blocked).toHaveLength(2);

    // The three winners observed strictly decreasing remaining counters,
    // proving the Lua script admitted them atomically one at a time.
    const remainingValues = admitted
      .map((r) => Number(r.headers["x-ratelimit-remaining"]))
      .sort((a, b) => b - a);
    expect(remainingValues).toEqual([2, 1, 0]);

    const rejected = blocked[0]!;
    expect(rejected.body.error).toBe("RATE_LIMITED");
    expect(typeof rejected.body.message).toBe("string");
    expect(Number(rejected.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(rejected.headers["x-ratelimit-limit"]).toBe("3");
    expect(rejected.headers["x-ratelimit-remaining"]).toBe("0");
  });
});
