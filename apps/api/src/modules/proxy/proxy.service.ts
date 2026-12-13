import crypto from "node:crypto";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import {
  PLAN_QUOTAS,
  type CreateScopedProxyLeaseInput,
} from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { redis, registerActiveLeaseInRedis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { requireApprovedHttpDestination, requestApprovedHttpDestination } from "../../utils/http-egress";
import { recordAuditEvent, recordProxyDenialAudit } from "../audit/audit.service";
import {
  assertOrgRole,
  assertServiceTokenScope,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { sha256Hex } from "../auth/crypto-auth";
import { decryptSecret } from "../crypto/envelope";
import { keyring } from "../crypto/keyring";
import { getOrgKek, resolveEnvelopeKek } from "../crypto/org-kek";
import { scheduleLeaseExpiryJob } from "../reaper/reaper.queue";
import { log } from "../../utils/logger";
import {
  planCall,
  PRICE_TABLE_DATE,
  settleAmount,
  StreamUsageCollector,
  usageFromJson,
  worstCaseMicroUsd,
  type PriceOverride,
  type TokenUsage,
} from "./proxy-metering";
import { DENIAL_FLUSH_DELAY_MS, denialSummary, DENIAL_WINDOW_SECONDS, PROBING_CODES, PROBING_THRESHOLD } from "./proxy-denials";
import { credentialPatterns, ResponseScrubber } from "./proxy-redaction";

const PROXY_REDIS_PREFIX = "aegis:proxy:token:";
const REVOKED_LEASE_PREFIX = "aegis:revoked:lease:";
const routingHeaders = new Set([
  "host", "connection", "proxy-connection", "keep-alive", "transfer-encoding", "te", "trailer",
  "upgrade", "expect", "content-length", "accept-encoding", "forwarded", "x-original-url", "x-rewrite-url",
]);

function isRoutingHeader(name: string) {
  return routingHeaders.has(name) || name.startsWith("x-forwarded-") || name.startsWith("proxy-");
}

function requireProxyCredentialHeader(name: string) {
  if (isRoutingHeader(name.toLowerCase())) {
    throw new HttpError(400, "Proxy credentials require an application header", "INVALID_PROXY_HEADER");
  }
}

/**
 * Policy-Aware AI-Agent & Contractor API Firewall executed atomically in Redis Lua:
 * 1) Verifies proxy token exists
 * 2) Checks O(1) Emergency Kill-Switch / manual revocation flag
 * 3) Checks exact millisecond lease expiration
 * 4) Enforces HTTP Method allowlist (e.g. GET, POST only — blocks DELETE)
 * 5) Enforces URL Path Prefix allowlist (e.g. /v1/chat/completions only)
 * 6) Enforces optional Per-Minute Rate Limit (maxRpm)
 * 7) Reserves the call's worst-case cost against the spend cap (reserve-then-settle):
 *    ARGV[5] is the worst case in micro-USD, or -1 when it can't be bounded
 * 8) Verifies total remaining request quota > 0 and decrements atomically (HINCRBY -1)
 * The reservation is released by SETTLE_PROXY_SPEND_LUA once the real cost is known.
 */
const CONSUME_PROXY_QUOTA_LUA = `
local proxyKey = KEYS[1]
local revokedPrefix = ARGV[1]
local nowMs = tonumber(ARGV[2])
local reqMethod = ARGV[3]
local reqPath = ARGV[4]
local worstMicro = tonumber(ARGV[5] or "-1")

if redis.call("EXISTS", proxyKey) == 0 then
  return { -1, "NOT_FOUND" }
end

local leaseId = redis.call("HGET", proxyKey, "leaseId")
-- Only policy refusals point at probing. Rate, quota and spend refusals are
-- normal for a busy agent whose SDK retries, so they're counted but don't warn.
local probingCodes = ",${PROBING_CODES.join(",")},"
-- Keep just the newest 21 timestamps: the oldest of those determines exactly
-- when the ten-minute warning expires, even when many requests arrive at once.
local function refuse(number, label, publicCode, amount, limit)
  local count = redis.call("HINCRBY", proxyKey, "denied:" .. publicCode, 1)
  redis.call("HSET", proxyKey, "lastDenial", publicCode)
  local project = redis.call("HGET", proxyKey, "projectId")
  if string.find(probingCodes, "," .. publicCode .. ",", 1, true) then
    local recent = proxyKey .. ":refusals"
    -- Concurrent API workers may submit requests out of timestamp order.
    local clock = redis.call("TIME")
    local refusedAt = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
    redis.call("LPUSH", recent, refusedAt)
    redis.call("LTRIM", recent, 0, ${PROBING_THRESHOLD - 1})
    redis.call("EXPIRE", recent, ${DENIAL_WINDOW_SECONDS})
    local oldest = redis.call("LINDEX", recent, ${PROBING_THRESHOLD - 1})
    if oldest and project and leaseId and tonumber(oldest) + ${DENIAL_WINDOW_SECONDS * 1000} > refusedAt then
      local alerts = "aegis:proxy:probing:" .. project
      redis.call("ZREMRANGEBYSCORE", alerts, "-inf", refusedAt)
      redis.call("ZADD", alerts, tonumber(oldest) + ${DENIAL_WINDOW_SECONDS * 1000}, leaseId)
      redis.call("EXPIRE", alerts, ${DENIAL_WINDOW_SECONDS})
    end
  end
  local report = redis.call("SET", proxyKey .. ":audit:" .. publicCode, "1", "EX", 60, "NX")
  return {number, label, amount or "", limit or "", publicCode, project, leaseId,
          tostring(report and count or 0), redis.call("HGET", proxyKey, "organizationId")}
end

local expiresAtMs = tonumber(redis.call("HGET", proxyKey, "expiresAtMs") or "0")
-- The reaper also writes a revocation marker on normal expiry. An earlier
-- explicit revocation remains the cause; a later cleanup is still expiry.
local revokedAt = leaseId and redis.call("GET", revokedPrefix .. leaseId)
if revokedAt and (nowMs < expiresAtMs or (tonumber(revokedAt) or 0) < expiresAtMs) then
  return refuse(-2, "LEASE_REVOKED", "LEASE_REVOKED")
end

if nowMs >= expiresAtMs then
  return refuse(-3, "LEASE_EXPIRED", "LEASE_EXPIRED")
end

-- Check HTTP Method allowlist (comma-wrapped e.g. ",GET,POST,")
local allowedMethods = redis.call("HGET", proxyKey, "allowedMethods") or ""
if allowedMethods ~= "" then
  if string.find(allowedMethods, "," .. reqMethod .. ",", 1, true) == nil then
    return refuse(-5, "METHOD_FORBIDDEN", "PROXY_METHOD_FORBIDDEN")
  end
end

-- Blocked prefixes are stored lowercase: a deny rule must not miss "/OAuth/token".
local blocked = redis.call("HGET", proxyKey, "blockedPrefixes") or ""
local lowerPath = string.lower(reqPath)
for prefix in string.gmatch(blocked, "[^\\n]+") do
  if string.sub(lowerPath, 1, string.len(prefix)) == prefix then
    return refuse(-10, "PATH_BLOCKED", "PROXY_PATH_BLOCKED")
  end
end

-- Check URL Path Prefix allowlist (newline-separated normalized prefixes)
local allowedPrefixes = redis.call("HGET", proxyKey, "allowedPrefixes") or "/"
if allowedPrefixes ~= "/" then
  local matched = false
  for prefix in string.gmatch(allowedPrefixes, "[^\\n]+") do
    if prefix == "/" or string.sub(reqPath, 1, string.len(prefix)) == prefix then
      matched = true
      break
    end
  end
  if not matched then
    return refuse(-6, "PATH_FORBIDDEN", "PROXY_PATH_FORBIDDEN")
  end
end

-- Check optional Per-Minute Rate Limit (maxRpm)
local maxRpm = tonumber(redis.call("HGET", proxyKey, "maxRpm") or "0")
if maxRpm and maxRpm > 0 then
  local minuteBucket = math.floor(nowMs / 60000)
  local rpmKey = proxyKey .. ":rpm:" .. tostring(minuteBucket)
  local currentRpm = tonumber(redis.call("GET", rpmKey) or "0")
  if currentRpm >= maxRpm then
    return refuse(-7, "RATE_LIMITED", "PROXY_RATE_LIMITED")
  end
  local nextRpm = redis.call("INCR", rpmKey)
  if nextRpm == 1 then
    redis.call("EXPIRE", rpmKey, 65)
  end
end

-- Spend (micro-USD integers). Settled spend + calls in flight + this call's
-- hold must stay within the cap, all in this one atomic script.
local costMicro = tonumber(redis.call("HGET", proxyKey, "costPerRequestMicroUsd") or "0")
local capMicro = tonumber(redis.call("HGET", proxyKey, "spendCapMicroUsd") or "0")
local maxCallMicro = tonumber(redis.call("HGET", proxyKey, "maxCallMicroUsd") or "0")
local hold = 0
if costMicro > 0 then
  hold = costMicro
elseif worstMicro >= 0 then
  if maxCallMicro > 0 and worstMicro > maxCallMicro then
    return refuse(-9, "CALL_COST_LIMIT", "PROXY_CALL_COST_LIMIT", tostring(worstMicro), tostring(maxCallMicro))
  end
  hold = worstMicro
else
  hold = maxCallMicro
end
-- Leases issued before settled spend existed derive it from the request count once.
local spentRaw = redis.call("HGET", proxyKey, "spentMicroUsd")
if not spentRaw then
  spentRaw = tostring(tonumber(redis.call("HGET", proxyKey, "usedRequests") or "0") * costMicro)
  redis.call("HSET", proxyKey, "spentMicroUsd", spentRaw)
end
local spent = tonumber(spentRaw)
local reserved = tonumber(redis.call("HGET", proxyKey, "reservedMicroUsd") or "0")
if capMicro > 0 and spent + reserved + hold > capMicro then
  return refuse(-8, "SPEND_CAP_EXCEEDED", "SPEND_CAP_EXCEEDED", tostring(spent), tostring(reserved))
end

local remaining = tonumber(redis.call("HGET", proxyKey, "remainingRequests") or "0")
if remaining <= 0 then
  return refuse(-4, "QUOTA_EXHAUSTED", "QUOTA_EXHAUSTED")
end

local after = redis.call("HINCRBY", proxyKey, "remainingRequests", -1)
redis.call("HINCRBY", proxyKey, "usedRequests", 1)
if hold > 0 then
  redis.call("HINCRBY", proxyKey, "reservedMicroUsd", hold)
end
local spendLeft = -1
if capMicro > 0 then
  spendLeft = capMicro - spent - reserved - hold
end
local secretId = redis.call("HGET", proxyKey, "secretId")
local upstreamBaseUrl = redis.call("HGET", proxyKey, "upstreamBaseUrl")
local headerName = redis.call("HGET", proxyKey, "headerName")
local headerPrefix = redis.call("HGET", proxyKey, "headerPrefix")

return { after, "OK", secretId, upstreamBaseUrl, headerName, headerPrefix, leaseId, tostring(hold), tostring(spendLeft) }
`;

/**
 * Releases a call's reservation and records what it really cost.
 * ARGV: hold, charge (both micro-USD), input tokens, output tokens, metered (1/0).
 * A lease that already expired or was revoked has nothing to settle.
 */
const SETTLE_PROXY_SPEND_LUA = `
local proxyKey = KEYS[1]
if redis.call("EXISTS", proxyKey) == 0 then
  return -1
end
local hold = tonumber(ARGV[1])
local reserved = tonumber(redis.call("HGET", proxyKey, "reservedMicroUsd") or "0") - hold
if reserved < 0 then reserved = 0 end
redis.call("HSET", proxyKey, "reservedMicroUsd", tostring(reserved))
local spent = redis.call("HINCRBY", proxyKey, "spentMicroUsd", tonumber(ARGV[2]))
redis.call("HINCRBY", proxyKey, "inputTokens", tonumber(ARGV[3]))
redis.call("HINCRBY", proxyKey, "outputTokens", tonumber(ARGV[4]))
if ARGV[5] == "0" then
  redis.call("HINCRBY", proxyKey, "unmeteredCalls", 1)
end
return spent`;

/** Header that carries the scoped proxy token. It is never forwarded upstream. */
export const PROXY_TOKEN_HEADER = "X-Aegis-Proxy-Token";

function getProxyRedisKey(rawToken: string): string {
  return `${PROXY_REDIS_PREFIX}${sha256Hex(rawToken)}`;
}

function proxyPath(value: string): string {
  // Most upstreams treat "//a" as "/a"; collapse so prefix rules see the same path.
  const path = ("/" + value).replace(/\/{2,}/g, "/");
  // Express has already decoded the route. Never pass ambiguous delimiters or
  // a second layer of escaping to an upstream with different path semantics.
  if (/[\\%?#\u0000-\u001f\u007f]/.test(path) ||
      path.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new HttpError(400, "Proxy path contains an unsupported path segment", "INVALID_PROXY_PATH");
  }
  return path;
}

function proxyBase(value: string): URL {
  const base = new URL(value);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password ||
      base.search || base.hash || (process.env.NODE_ENV === "production" && base.protocol !== "https:")) {
    throw new HttpError(400, "Use a credential-free HTTPS provider base URL", "INVALID_PROXY_BASE");
  }
  return base;
}

const toMicro = (usd: number | undefined) => Math.round((usd ?? 0) * 1_000_000);

/**
 * How a lease meters spend. A fixed price per request when one is set;
 * otherwise tokens, priced from the built-in table or the lease's own prices.
 * With a cap and no per-call limit, a call may cost at most $1 (or the cap).
 */
export function spendSettings(input: Pick<CreateScopedProxyLeaseInput, "spendCapUsd" | "costPerRequestUsd" | "maxCostPerCallUsd">) {
  const capMicro = toMicro(input.spendCapUsd);
  const costPerRequestMicro = toMicro(input.costPerRequestUsd);
  const meter: "requests" | "tokens" = costPerRequestMicro > 0 ? "requests" : "tokens";
  const maxCallMicro = meter === "requests" ? 0
    : input.maxCostPerCallUsd ? toMicro(input.maxCostPerCallUsd)
      : capMicro > 0 ? Math.min(capMicro, 1_000_000) : 0;
  return { meter, capMicro, costPerRequestMicro, maxCallMicro };
}

export async function issueScopedProxyLease(
  principal: AuthenticatedPrincipal,
  input: CreateScopedProxyLeaseInput
) {
  assertServiceTokenScope(principal, input.projectId, input.environment);

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    include: { environments: true },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  const requiredRole =
    principal.authType === "SERVICE_TOKEN"
      ? "READER"
      : input.environment === "prod"
      ? "ADMIN"
      : "DEVELOPER";
  const { organization } = await assertOrgRole(
    principal,
    project.organizationId,
    requiredRole
  );

  const planQuota = PLAN_QUOTAS[organization.planTier];
  if (!planQuota.allowScopedProxy) {
    throw new HttpError(
      403,
      `Scoped API Secret Proxy requires WARD, SHIELD, or CITADEL tier (current: ${organization.planTier})`,
      "PLAN_QUOTA_EXCEEDED"
    );
  }

  const environment = project.environments.find(
    (e) => e.name === input.environment
  );
  if (!environment) {
    throw new HttpError(404, "Environment not found", "NOT_FOUND");
  }

  const secret = await prisma.secret.findUnique({
    where: {
      environmentId_key: {
        environmentId: environment.id,
        key: input.secretKey,
      },
    },
  });
  if (!secret) {
    throw new HttpError(
      404,
      `Secret "${input.secretKey}" does not exist in ${input.environment}`,
      "SECRET_NOT_FOUND"
    );
  }

  const effectiveTtlSeconds = Math.min(
    input.ttlSeconds,
    environment.maxLeaseTtlSeconds,
    planQuota.maxLeaseTtlSeconds
  );
  const cappedByPolicy = effectiveTtlSeconds < input.ttlSeconds;
  const expiresAt = new Date(Date.now() + effectiveTtlSeconds * 1000);

  const rawProxyToken = `lse_pxy_${crypto.randomBytes(24).toString("base64url")}`;
  const proxyRedisKey = getProxyRedisKey(rawProxyToken);

  const normalizedBaseUrl = proxyBase(input.upstreamBaseUrl).href.replace(/\/+$/, "");
  requireProxyCredentialHeader(input.headerName);
  await requireApprovedHttpDestination(normalizedBaseUrl, { kind: "proxy", projectId: project.id, environment: environment.name });
  const normalizedMethods = Array.from(
    new Set(input.allowedMethods.map((m) => m.toUpperCase()))
  );
  const blockedPrefixes = [...new Set((input.blockedPathPrefixes ?? []).map((p) => proxyPath(p).replace(/[A-Z]/g, (c) => c.toLowerCase())))]; // ASCII only, like Lua's string.lower
  const normalizedPrefixes = Array.from(
    new Set(input.allowedPathPrefixes.map(proxyPath))
  );

  // Agent registry linkage: an agentId turns the anonymous token into a
  // named identity for usage reports and kill switches.
  let agentIdentityId: string | null = null;
  let issuedTo = input.issuedTo ?? principal.email;
  if (input.agentId) {
    const agent = await prisma.agentIdentity.findUnique({
      where: { id: input.agentId },
    });
    if (!agent || agent.projectId !== project.id || agent.revokedAt) {
      throw new HttpError(400, "Unknown or revoked agent identity", "INVALID_AGENT_IDENTITY");
    }
    agentIdentityId = agent.id;
    issuedTo = `agent:${agent.name}`;
  }

  const spend = spendSettings(input);

  const lease = await prisma.lease.create({
    data: {
      organizationId: organization.id,
      projectId: project.id,
      environmentId: environment.id,
      createdByUserId: principal.userId,
      issuedByServiceTokenId: principal.serviceTokenId,
      type: "SCOPED_PROXY",
      scope: "READ_ONLY",
      status: "ACTIVE",
      issuedTo,
      labels: input.labels ?? [],
      agentIdentityId,
      ttlSeconds: effectiveTtlSeconds,
      heartbeatIntervalSeconds: input.heartbeatIntervalSeconds ?? null,
      lastHeartbeatAt: input.heartbeatIntervalSeconds ? new Date() : null,
      expiresAt,
    },
  });

  await redis
    .multi()
    .hset(proxyRedisKey, {
      leaseId: lease.id,
      organizationId: organization.id,
      projectId: project.id,
      secretId: secret.id,
      upstreamBaseUrl: normalizedBaseUrl,
      headerName: input.headerName,
      headerPrefix: input.headerPrefix,
      remainingRequests: String(input.maxRequests),
      maxRequests: String(input.maxRequests),
      maxRpm: String(input.maxRequestsPerMinute ?? 0),
      allowedMethods: `,${normalizedMethods.join(",")},`,
      blockedPrefixes: blockedPrefixes.join("\n"),
      allowedPrefixes: normalizedPrefixes.join("\n"),
      expiresAtMs: String(expiresAt.getTime()),
    })
    .expire(proxyRedisKey, effectiveTtlSeconds + DENIAL_WINDOW_SECONDS)
    .exec();

  // Reverse index so usage/dead-man tooling can find the proxy hash by leaseId.
  await redis
    .multi()
    .set(`aegis:proxy:lease-index:${lease.id}`, proxyRedisKey, "EX", effectiveTtlSeconds + DENIAL_WINDOW_SECONDS)
    .hset(proxyRedisKey, {
      issuedTo,
      meter: spend.meter,
      costPerRequestMicroUsd: String(spend.costPerRequestMicro),
      spendCapMicroUsd: String(spend.capMicro),
      maxCallMicroUsd: String(spend.maxCallMicro),
      spentMicroUsd: "0",
      reservedMicroUsd: "0",
      ...(input.modelPrices?.length ? { modelPrices: JSON.stringify(input.modelPrices) } : {}),
    })
    .exec();

  await registerActiveLeaseInRedis(lease.id, effectiveTtlSeconds);
  await scheduleLeaseExpiryJob(lease.id, effectiveTtlSeconds * 1000);

  await recordAuditEvent({
    organizationId: organization.id,
    projectId: project.id,
    actor: principal.email,
    action: "LEASE_ISSUED",
    targetId: lease.id,
    metadata: {
      leaseType: "SCOPED_PROXY",
      labels: lease.labels,
      secretKey: secret.key,
      environment: environment.name,
      upstreamOrigin: new URL(normalizedBaseUrl).origin,
      maxRequests: input.maxRequests,
      maxRequestsPerMinute: input.maxRequestsPerMinute ?? null,
      allowedMethods: normalizedMethods,
      allowedPathPrefixes: normalizedPrefixes,
      blockedPathPrefixes: blockedPrefixes,
      ttlSeconds: effectiveTtlSeconds,
      cappedByPolicy,
      meter: spend.meter,
      spendCapUsd: spend.capMicro / 1_000_000 || null,
      maxCostPerCallUsd: spend.maxCallMicro / 1_000_000 || null,
      costPerRequestUsd: spend.costPerRequestMicro / 1_000_000 || null,
    },
  });

  return {
    lease,
    proxy: {
      proxyToken: rawProxyToken,
      // Call `${proxyUrlPath}/<upstream path>` with the token in `tokenHeader`.
      proxyUrlPath: "/api/proxy",
      tokenHeader: PROXY_TOKEN_HEADER,
      /** @deprecated puts the token in the URL path; use proxyUrlPath + tokenHeader. */
      proxyBasePath: `/api/proxy/${rawProxyToken}`,
      secretKey: secret.key,
      upstreamBaseUrl: normalizedBaseUrl,
      maxRequests: input.maxRequests,
      maxRequestsPerMinute: input.maxRequestsPerMinute ?? null,
      allowedMethods: normalizedMethods,
      allowedPathPrefixes: normalizedPrefixes,
      blockedPathPrefixes: blockedPrefixes,
      ttlSeconds: effectiveTtlSeconds,
      cappedByPolicy,
      expiresAt: expiresAt.toISOString(),
      spend: {
        meter: spend.meter,
        spendCapUsd: spend.capMicro / 1_000_000 || null,
        maxCostPerCallUsd: spend.maxCallMicro / 1_000_000 || null,
        costPerRequestUsd: spend.costPerRequestMicro / 1_000_000 || null,
        priceTable: PRICE_TABLE_DATE,
      },
    },
  };
}

export interface ScopedProxyUsage {
  usedRequests: number;
  remainingRequests: number;
  maxRequests: number;
  issuedTo: string | null;
  meter: "tokens" | "requests";
  costPerRequestUsd: number;
  spendCapUsd: number;
  maxCostPerCallUsd: number;
  /** Settled: the real cost of finished calls. */
  spentUsd: number;
  /** Held for calls still in flight. */
  reservedUsd: number;
  inputTokens: number;
  outputTokens: number;
  /** Calls whose cost couldn't be read and were charged their full reservation. */
  unmeteredCalls: number;
  denials: ReturnType<typeof denialSummary>;
  secretEcho: boolean;
}

/** Audits refusals counted since the last entry for this reason. Safe to call twice: the audit keeps the watermark. */
export async function flushProxyDenialAudit(d: {
  proxyKey: string; organizationId: string; projectId: string; leaseId: string; code: string;
}) {
  try {
    const total = Number(await redis.hget(d.proxyKey, `denied:${d.code}`));
    if (!Number.isSafeInteger(total) || total <= 0) return;
    await recordProxyDenialAudit(d.organizationId, d.projectId, d.leaseId, d.code, total);
  } catch {
    log("warn", "Proxy denial audit could not be flushed", { leaseId: d.leaseId, code: d.code });
  }
}

/** Moves a proxy token's deadline in its Redis policy, which the proxy enforces on every call. */
export async function extendScopedProxyExpiry(leaseId: string, expiresAt: Date): Promise<void> {
  const indexKey = `aegis:proxy:lease-index:${leaseId}`;
  const proxyKey = await redis.get(indexKey);
  if (!proxyKey || !(await redis.exists(proxyKey))) {
    throw new HttpError(409, "This proxy token's policy is no longer available, so it can't be extended. Issue a new token.", "PROXY_POLICY_MISSING");
  }
  const ttl = Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000)) + DENIAL_WINDOW_SECONDS;
  await redis.multi()
    .hset(proxyKey, "expiresAtMs", String(expiresAt.getTime()))
    .expire(proxyKey, ttl)
    .expire(indexKey, ttl)
    .exec();
}

export async function getScopedProxyUsage(leaseId: string): Promise<ScopedProxyUsage | null> {
  const indexKey = `aegis:proxy:lease-index:${leaseId}`;
  const proxyKey = await redis.get(indexKey);
  if (!proxyKey) {
    return null;
  }
  const fields = await redis.hgetall(proxyKey);
  if (!fields || Object.keys(fields).length === 0) {
    return null;
  }
  const num = (k: string) => Number(fields[k] ?? 0) || 0;
  const usedRequests = num("usedRequests");
  const costPerRequestMicro = num("costPerRequestMicroUsd");
  // Leases issued before settled spend existed: requests × price, as before.
  const spentMicro = fields.spentMicroUsd !== undefined ? num("spentMicroUsd") : usedRequests * costPerRequestMicro;
  return {
    usedRequests,
    remainingRequests: num("remainingRequests"),
    maxRequests: num("maxRequests"),
    issuedTo: fields.issuedTo ?? null,
    meter: fields.meter === "tokens" || (!fields.meter && !costPerRequestMicro) ? "tokens" : "requests",
    costPerRequestUsd: costPerRequestMicro / 1_000_000,
    spendCapUsd: num("spendCapMicroUsd") / 1_000_000,
    maxCostPerCallUsd: num("maxCallMicroUsd") / 1_000_000,
    spentUsd: spentMicro / 1_000_000,
    reservedUsd: num("reservedMicroUsd") / 1_000_000,
    inputTokens: num("inputTokens"),
    outputTokens: num("outputTokens"),
    denials: denialSummary(fields),
    secretEcho: fields.secretEcho === "1",
    unmeteredCalls: num("unmeteredCalls"),
  };
}

export interface ProxyForwardResult {
  status: number;
  headers: Record<string, string>;
  bodyBuffer: Buffer | undefined;
  /** Present only for text/event-stream upstreams — pipe it to the client. */
  bodyStream: ReadableStream<Uint8Array> | undefined;
  remainingRequests: number;
}

const usd = (microUsd: number) => `$${(microUsd / 1_000_000).toFixed(microUsd < 10_000 ? 4 : 2)}`;

function readPriceOverrides(raw: string | null | undefined): PriceOverride[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as PriceOverride[]) : [];
  } catch {
    return [];
  }
}

export async function consumeAndForwardScopedProxy(params: {
  rawProxyToken: string;
  subPath: string;
  queryString: string;
  method: string;
  incomingHeaders: Record<string, string | string[] | undefined>;
  rawBody?: Buffer;
}): Promise<ProxyForwardResult> {
  const proxyKey = getProxyRedisKey(params.rawProxyToken);
  const methodUpper = params.method.toUpperCase();
  const normalizedSubPath = proxyPath(params.subPath);
  const hasBody = methodUpper !== "GET" && methodUpper !== "HEAD" && !!params.rawBody && params.rawBody.length > 0;

  // The worst case of this call: every request byte as an input token, plus
  // its output limit, at the model's price. -1 when that can't be bounded.
  const [pricesRaw, meter] = await redis.hmget(proxyKey, "modelPrices", "meter");
  const overrides = readPriceOverrides(pricesRaw);
  const plan = planCall(hasBody ? params.rawBody : undefined, normalizedSubPath);
  const worstMicro = worstCaseMicroUsd(plan, overrides) ?? -1;

  const luaResult = (await redis.eval(
    CONSUME_PROXY_QUOTA_LUA,
    1,
    proxyKey,
    REVOKED_LEASE_PREFIX,
    String(Date.now()),
    methodUpper,
    normalizedSubPath,
    String(worstMicro)
  )) as [number, string, string?, string?, string?, string?, string?, string?, string?];

  const [
    codeOrRemaining,
    statusLabel,
    secretId,
    upstreamBaseUrl,
    headerName,
    headerPrefix,
    leaseId,
    holdRaw,
    spendLeftRaw,
  ] = luaResult;

  if (statusLabel === "NOT_FOUND") {
    throw new HttpError(401, "Invalid or expired scoped proxy token", "PROXY_TOKEN_INVALID");
  }
  if (codeOrRemaining < 0) {
    // Refusals return policy information only, never a path, query or credential.
    const [, , , , code, projectId, deniedLeaseId, auditTotal, organizationId] = luaResult;
    if (code && projectId && deniedLeaseId && organizationId && Number(auditTotal) > 0) {
      const denial = { proxyKey, organizationId, projectId, leaseId: deniedLeaseId, code };
      try {
        await recordProxyDenialAudit(organizationId, projectId, deniedLeaseId, code, Number(auditTotal));
      } catch {
        log("warn", "Proxy denial audit could not be recorded", { leaseId: deniedLeaseId, code });
      }
      // Refusals later in this minute have no reporter of their own. Without this, a
      // burst that stops would stay out of the audit log for good.
      setTimeout(() => void flushProxyDenialAudit(denial), DENIAL_FLUSH_DELAY_MS).unref();
    }
  }
  if (statusLabel === "LEASE_REVOKED") {
    throw new HttpError(403, "This scoped proxy lease has been revoked", "LEASE_REVOKED");
  }
  if (statusLabel === "LEASE_EXPIRED") {
    throw new HttpError(403, "This scoped proxy lease has expired", "LEASE_EXPIRED");
  }
  if (statusLabel === "METHOD_FORBIDDEN") {
    throw new HttpError(
      403,
      `HTTP method ${methodUpper} is blocked by this proxy token's firewall policy`,
      "PROXY_METHOD_FORBIDDEN"
    );
  }
  if (statusLabel === "PATH_BLOCKED") {
    throw new HttpError(403, "This path is on the token's blocked list", "PROXY_PATH_BLOCKED");
  }
  if (statusLabel === "PATH_FORBIDDEN") {
    throw new HttpError(
      403,
      "The requested path is outside this token's allowed prefixes",
      "PROXY_PATH_FORBIDDEN"
    );
  }
  if (statusLabel === "RATE_LIMITED") {
    throw new HttpError(
      429,
      "Per-minute request rate limit exceeded for this scoped proxy lease",
      "PROXY_RATE_LIMITED"
    );
  }
  if (statusLabel === "CALL_COST_LIMIT") {
    // Lua returns the worst case and the limit in the 3rd and 4th slots.
    throw new HttpError(
      429,
      `This call could cost up to ${usd(Number(secretId))}, above this token's per-call limit of ${usd(Number(upstreamBaseUrl))}. Lower max_tokens, or issue a token with a higher per-call limit.`,
      "PROXY_CALL_COST_LIMIT"
    );
  }
  if (statusLabel === "SPEND_CAP_EXCEEDED") {
    throw new HttpError(
      429,
      "Spend cap reached for this scoped proxy lease: spent plus calls in flight would pass it",
      "SPEND_CAP_EXCEEDED"
    );
  }
  if (statusLabel === "QUOTA_EXHAUSTED") {
    throw new HttpError(
      429,
      "Request quota exhausted for this scoped proxy lease",
      "QUOTA_EXHAUSTED"
    );
  }

  if (!secretId || !upstreamBaseUrl || !headerName || !leaseId) {
    throw new HttpError(500, "Corrupted proxy lease metadata", "PROXY_METADATA_ERROR");
  }

  // From here the call holds a reservation; every path below settles it exactly once.
  const holdMicro = Math.max(0, Number(holdRaw ?? 0) || 0);
  let settled = false;
  const settle = (chargeMicro: number, usage: TokenUsage | null, metered: boolean) => {
    if (settled) return;
    settled = true;
    const inputTokens = usage ? usage.inputTokens + usage.cachedInputTokens + usage.cacheWriteTokens : 0;
    redis.eval(SETTLE_PROXY_SPEND_LUA, 1, proxyKey, String(holdMicro), String(Math.max(0, Math.round(chargeMicro))),
      String(inputTokens), String(usage?.outputTokens ?? 0), metered ? "1" : "0")
      .catch((err) => log("warn", "proxy spend could not be settled; the reservation stays counted", { error: err instanceof Error ? err.message : String(err) }));
  };
  const settleFrom = (usage: TokenUsage | null, status: number) => {
    // A fixed price per request is the cost, whatever the answer says.
    if (meter === "requests") return settle(holdMicro, usage, true);
    const { chargeMicro, metered } = settleAmount({ usage, requestModel: plan.model, status, holdMicro, overrides });
    settle(chargeMicro, usage, metered);
  };

  let sent = false;
  try {
    const [lease, secret] = await Promise.all([
      prisma.lease.findUnique({ where: { id: leaseId }, select: { status: true, expiresAt: true } }),
      prisma.secret.findUnique({
        where: { id: secretId },
        include: { environment: { include: { project: true } } },
      }),
    ]);
    // Redis holds the policy and a fast revocation marker, but the database decides.
    // A revoke made while Redis was unreachable, or a marker lost to eviction or a
    // failover, still stops the token.
    if (!lease || lease.status !== "ACTIVE") {
      throw new HttpError(403, "This scoped proxy lease has been revoked", "LEASE_REVOKED");
    }
    if (lease.expiresAt.getTime() <= Date.now()) {
      throw new HttpError(403, "This scoped proxy lease has expired", "LEASE_EXPIRED");
    }
    if (!secret) {
      throw new HttpError(404, "Backing secret no longer exists", "SECRET_NOT_FOUND");
    }

    const targetUrl = proxyBase(upstreamBaseUrl);
    targetUrl.pathname = targetUrl.pathname.replace(/\/+$/, "") + normalizedSubPath.split("/").map(encodeURIComponent).join("/");
    targetUrl.search = params.queryString;
    const destination = {
      kind: "proxy" as const,
      projectId: secret.environment.project.id,
      environment: secret.environment.name,
    };
    requireProxyCredentialHeader(headerName);
    await requireApprovedHttpDestination(targetUrl, destination);

    const secretVersion = await prisma.secretVersion.findUnique({
      where: {
        secretId_version: {
          secretId: secret.id,
          version: secret.currentVersion,
        },
      },
    });
    if (!secretVersion) {
      throw new HttpError(404, "Backing secret version missing", "SECRET_NOT_FOUND");
    }

    const decryptedApiKey = decryptSecret(
      {
        ciphertext: secretVersion.ciphertext,
        iv: secretVersion.iv,
        authTag: secretVersion.authTag,
        encryptedDek: secretVersion.encryptedDek,
        dekIv: secretVersion.dekIv,
        dekAuthTag: secretVersion.dekAuthTag,
        kekVersion: secretVersion.kekVersion,
      },
      await resolveEnvelopeKek(
        secretVersion,
        secret.environment.project.organizationId
      )
    );

    const outboundHeaders: Record<string, string> = {};
    const blockedIncomingHeaders = new Set([
      "cookie", "authorization", "x-api-key", PROXY_TOKEN_HEADER.toLowerCase(), headerName.toLowerCase(),
    ]);

    for (const [key, val] of Object.entries(params.incomingHeaders)) {
      const name = key.toLowerCase();
      if (!val || blockedIncomingHeaders.has(name) || isRoutingHeader(name)) continue;
      outboundHeaders[key] = Array.isArray(val) ? val.join(", ") : val;
    }

    outboundHeaders["accept-encoding"] = "identity";
    outboundHeaders[headerName] = `${headerPrefix ?? ""}${decryptedApiKey}`;

    sent = true;
    const upstreamResponse = await requestApprovedHttpDestination(targetUrl, destination, {
      method: methodUpper,
      headers: outboundHeaders,
      // With stream_options added for OpenAI streams, so the last chunk carries usage.
      body: hasBody ? plan.body : undefined,
    });

    const responseHeaders: Record<string, string> = {
      "x-aegis-quota-remaining": String(codeOrRemaining),
    };
    const spendLeft = Number(spendLeftRaw ?? -1);
    if (spendLeft >= 0) {
      // What's left of the cap while this call's reservation is still held.
      responseHeaders["x-aegis-spend-remaining-usd"] = (spendLeft / 1_000_000).toFixed(6);
    }

    const encoding = upstreamResponse.headers["content-encoding"];
    if (encoding && encoding !== "identity") {
      upstreamResponse.destroy();
      throw new HttpError(502, "Unsupported upstream response encoding", "PROXY_RESPONSE_ENCODING");
    }
    const patterns = credentialPatterns(decryptedApiKey, headerPrefix ?? "");
    const bodyScrubber = new ResponseScrubber(patterns);
    let reported = false;
    const reportEcho = async () => {
      if (reported) return;
      reported = true;
      const guard = `aegis:proxy:echo:${leaseId}`;
      await redis.eval("if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('HSET', KEYS[1], 'secretEcho', '1') end", 1, proxyKey);
      if (!await redis.set(guard, "1", "EX", 60, "NX")) return;
      await recordAuditEvent({
        organizationId: secret.environment.project.organizationId,
        projectId: secret.environment.project.id,
        actor: "proxy", action: "PROXY_SECRET_ECHO", targetId: leaseId,
      });
    };
    const passthroughHeaders = ["content-type", "x-request-id", "retry-after"];
    for (const h of passthroughHeaders) {
      const val = upstreamResponse.headers[h];
      if (typeof val !== "string") continue;
      const scrubber = new ResponseScrubber(patterns);
      responseHeaders[h] = scrubber.push(Buffer.from(val, "latin1"), true).toString("latin1");
      if (scrubber.matched) await reportEcho();
    }

    const status = upstreamResponse.statusCode ?? 502;

    // SSE / streaming upstreams pass through incrementally — buffering would
    // destroy the token-by-token streaming experience AI clients depend on.
    // Meter the original bytes and send only scrubbed bytes to the client.
    if (upstreamResponse.headers["content-type"]?.toLowerCase().includes("text/event-stream")) {
      const source = (Readable.toWeb(upstreamResponse) as ReadableStream<Uint8Array>).getReader();
      const collector = new StreamUsageCollector();
      const bodyStream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            while (true) {
              const { done, value } = await source.read();
              if (value) collector.push(value);
              const clean = bodyScrubber.push(value ?? Buffer.alloc(0), done);
              if (bodyScrubber.matched) await reportEcho();
              if (clean.length) controller.enqueue(clean);
              if (done) {
                settleFrom(collector.result(), status);
                controller.close();
              }
              if (done || clean.length) return;
            }
          } catch (err) {
            // The provider may have produced tokens it didn't report: keep the whole hold.
            settle(holdMicro, collector.result(), false);
            await source.cancel().catch(() => undefined);
            controller.error(err);
          }
        },
        async cancel(reason) {
          // The client left mid-stream; the provider bills what it generated, which we can't see.
          settle(holdMicro, collector.result(), false);
          await source.cancel(reason).catch(() => undefined);
        },
      });
      return { status, headers: responseHeaders, bodyBuffer: undefined, bodyStream, remainingRequests: codeOrRemaining };
    }

    let bodyBuffer: Buffer;
    try {
      bodyBuffer = await buffer(upstreamResponse);
    } catch (err) {
      settle(holdMicro, null, false);
      throw err;
    }
    let usage: TokenUsage | null = null;
    if (/json/i.test(responseHeaders["content-type"] ?? "") && bodyBuffer.length <= 10_000_000) {
      try { usage = usageFromJson(JSON.parse(bodyBuffer.toString("utf8"))); } catch { usage = null; }
    }
    bodyBuffer = bodyScrubber.push(bodyBuffer, true);
    if (bodyScrubber.matched) await reportEcho();
    settleFrom(usage, status);

    return {
      status,
      headers: responseHeaders,
      bodyBuffer,
      bodyStream: undefined,
      remainingRequests: codeOrRemaining,
    };
  } catch (err) {
    // Before the request left, nothing was spent. If it left and the connection
    // failed, the provider may still have run it, so the hold stays charged.
    settle(sent ? holdMicro : 0, null, !sent);
    throw err;
  }
}
