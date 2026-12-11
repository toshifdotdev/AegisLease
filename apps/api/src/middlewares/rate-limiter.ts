import crypto from "node:crypto";
import type { RequestHandler } from "express";
import { redis } from "../config/redis";

/**
 * Atomic Redis Lua sliding-window rate limiter.
 *
 * The ZSET holds one entry (score = arrival ms, member = unique request id) per
 * accepted request. Because eviction of expired entries, counting, and the
 * admission write all run inside a single Lua script, Redis's single-threaded
 * execution guarantees exactly `maxRequests` admissions per client IP per
 * window even under hundreds of concurrent requests — the same invariant the
 * scoped proxy firewall and burn GETDEL races rely on.
 *
 * KEYS[1] = limiter key (keyPrefix + client IP)
 * ARGV[1] = now (epoch ms)
 * ARGV[2] = window size (ms)
 * ARGV[3] = max admitted requests per window
 * ARGV[4] = unique member id for this request
 *
 * Returns { allowed(0|1), remaining, retryAfterSeconds }.
 */
const SLIDING_WINDOW_RATE_LIMIT_LUA = `
local key = KEYS[1]
local nowMs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local maxRequests = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', nowMs - windowMs)
local used = redis.call('ZCARD', key)

if used < maxRequests then
  redis.call('ZADD', key, nowMs, member)
  -- Outlive the window slightly so TTL never lapses mid-window.
  redis.call('PEXPIRE', key, windowMs + 1000)
  return { 1, maxRequests - used - 1, 0 }
end

-- The oldest admission frees the next slot; report when that happens.
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local retryAfterSeconds = 1
if oldest[2] then
  retryAfterSeconds = math.ceil((tonumber(oldest[2]) + windowMs - nowMs) / 1000)
  if retryAfterSeconds < 1 then
    retryAfterSeconds = 1
  end
end
return { 0, 0, retryAfterSeconds }
`;

export interface RedisRateLimiterOptions {
  /** Redis key namespace, e.g. `aegis:ratelimit:auth:` — one ZSET per client IP. */
  keyPrefix: string;
  /** Sliding window size in seconds. */
  windowSeconds: number;
  /** Maximum admitted requests per client IP within the window. */
  maxRequests: number;
  /**
   * Behavior when Redis is unreachable: "open" lets the request through
   * (availability first), "closed" answers 503 (security first). The auth
   * surface switches to closed via AEGIS_RATE_LIMIT_FAIL_MODE=closed.
   */
  failMode?: "open" | "closed";
}

function failModeFromEnv(name: string, fallback: "open" | "closed"): "open" | "closed" {
  const raw = process.env[name];
  return raw === "closed" || raw === "open" ? raw : fallback;
}

function positiveIntFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export const DEFAULT_RATE_LIMIT_WINDOW_SECONDS = 60;
export const DEFAULT_RATE_LIMIT_MAX_REQUESTS = 120;

/**
 * Production limiter profiles wired in app.ts. Defaults are deliberately high
 * (120 req/min per IP) so legitimate vitest concurrency suites (15 concurrent
 * burn consumes, 15 concurrent proxy calls) never false-positive, while brute
 * force on auth and sandbox/burn abuse still trips 429. Tunable via env.
 */
export const rateLimitProfiles = {
  auth: {
    keyPrefix: "aegis:ratelimit:auth:",
    windowSeconds: positiveIntFromEnv(
      "AEGIS_RATE_LIMIT_WINDOW_SECONDS",
      DEFAULT_RATE_LIMIT_WINDOW_SECONDS
    ),
    maxRequests: positiveIntFromEnv("AEGIS_RATE_LIMIT_AUTH_MAX", DEFAULT_RATE_LIMIT_MAX_REQUESTS),
    // The vault's front door prefers security over availability on Redis outage.
    failMode: failModeFromEnv("AEGIS_RATE_LIMIT_FAIL_MODE", "open"),
  },
  burn: {
    keyPrefix: "aegis:ratelimit:burn:",
    windowSeconds: positiveIntFromEnv(
      "AEGIS_RATE_LIMIT_WINDOW_SECONDS",
      DEFAULT_RATE_LIMIT_WINDOW_SECONDS
    ),
    maxRequests: positiveIntFromEnv("AEGIS_RATE_LIMIT_BURN_MAX", DEFAULT_RATE_LIMIT_MAX_REQUESTS),
    failMode: "open" as const,
  },
  sandbox: {
    // Note: deliberately distinct from the service-level sandbox limiter
    // (`aegis:ratelimit:sandbox:${ip}` string counters inside sandbox.service.ts)
    // so the Lua ZSET windows never collide with plain INCR counters.
    keyPrefix: "aegis:ratelimit:sandbox-route:",
    windowSeconds: positiveIntFromEnv(
      "AEGIS_RATE_LIMIT_WINDOW_SECONDS",
      DEFAULT_RATE_LIMIT_WINDOW_SECONDS
    ),
    maxRequests: positiveIntFromEnv(
      "AEGIS_RATE_LIMIT_SANDBOX_MAX",
      DEFAULT_RATE_LIMIT_MAX_REQUESTS
    ),
    failMode: "open" as const,
  },
  // Logo and profile picture uploads decode images, which costs CPU and
  // memory, so they get a much smaller budget: 30 per IP per 10 minutes.
  mediaUpload: {
    keyPrefix: "aegis:ratelimit:media-upload:",
    windowSeconds: positiveIntFromEnv("AEGIS_RATE_LIMIT_UPLOAD_WINDOW_SECONDS", 600),
    maxRequests: positiveIntFromEnv("AEGIS_RATE_LIMIT_UPLOAD_MAX", 30),
    failMode: "open" as const,
  },
} satisfies Record<string, RedisRateLimiterOptions>;

export interface PrincipalRateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Sliding-window rate limit for an AUTHENTICATED principal (JWT user or
 * machine token), independent of client IP. This is the leaked-credential
 * defense: a stolen `agl_pat_` / `agl_st_` token that ends up in a public
 * repo gets throttled no matter which IP it is used from. Fails open.
 */
export async function consumePrincipalRateLimit(
  principalKey: string
): Promise<PrincipalRateLimitResult> {
  const maxRequests = positiveIntFromEnv("AEGIS_RATE_LIMIT_PRINCIPAL_MAX", 600);
  const windowSeconds = positiveIntFromEnv(
    "AEGIS_RATE_LIMIT_PRINCIPAL_WINDOW_SECONDS",
    60
  );
  const key = `aegis:ratelimit:principal:${principalKey}`;

  try {
    const raw = (await redis.eval(
      SLIDING_WINDOW_RATE_LIMIT_LUA,
      1,
      key,
      String(Date.now()),
      String(windowSeconds * 1000),
      String(maxRequests),
      `${Date.now()}:${crypto.randomUUID()}`
    )) as [number, number, number];

    const [allowed, remaining, retryAfterSeconds] = raw;
    return {
      allowed: allowed === 1,
      remaining: Math.max(0, remaining),
      retryAfterSeconds: Math.max(1, retryAfterSeconds),
    };
  } catch (err) {
    // Fail open: availability first for authenticated traffic.
    console.error(
      "[AegisLease Rate Limiter] Principal eval failed — allowing request",
      err
    );
    return { allowed: true, remaining: maxRequests - 1, retryAfterSeconds: 0 };
  }
}

/**
 * Builds a reusable Redis-backed per-IP rate limiting middleware that sets
 * `X-RateLimit-Limit`, `X-RateLimit-Remaining` and (when blocked) `Retry-After`,
 * answering 429 `{ error: "RATE_LIMITED" }` once the window quota is exhausted.
 */
export function createRedisRateLimiter(
  options: RedisRateLimiterOptions
): RequestHandler {
  const windowMs = Math.max(1, Math.floor(options.windowSeconds)) * 1000;
  const maxRequests = Math.max(1, Math.floor(options.maxRequests));
  const failMode = options.failMode ?? "open";

  return (req, res, next) => {
    const clientIp = req.ip ?? "unknown";
    const key = `${options.keyPrefix}${clientIp}`;

    redis
      .eval(
        SLIDING_WINDOW_RATE_LIMIT_LUA,
        1,
        key,
        String(Date.now()),
        String(windowMs),
        String(maxRequests),
        `${Date.now()}:${crypto.randomUUID()}`
      )
      .then((raw) => {
        const [allowed, remaining, retryAfterSeconds] = raw as [
          number,
          number,
          number
        ];

        res.setHeader("X-RateLimit-Limit", String(maxRequests));
        if (allowed === 1) {
          res.setHeader("X-RateLimit-Remaining", String(Math.max(0, remaining)));
          next();
          return;
        }

        res.setHeader("X-RateLimit-Remaining", "0");
        res.setHeader("Retry-After", String(Math.max(1, retryAfterSeconds)));
        res.status(429).json({
          error: "RATE_LIMITED",
          message: `Too many requests from this address. Retry after ${Math.max(
            1,
            retryAfterSeconds
          )} seconds.`,
        });
      })
      .catch((err) => {
        if (failMode === "closed") {
          // Fail closed: the vault's front door refuses to serve un-metered.
          console.error(
            "[AegisLease Rate Limiter] Redis eval failed — failing closed (503)",
            err
          );
          res.status(503).json({
            error: "RATE_LIMIT_UNAVAILABLE",
            message:
              "The rate limiting backend is temporarily unavailable. Retry shortly.",
          });
          return;
        }
        // Fail open: a Redis outage must not take the whole API down with it.
        console.error(
          "[AegisLease Rate Limiter] Redis eval failed — allowing request",
          err
        );
        next();
      });
  };
}
