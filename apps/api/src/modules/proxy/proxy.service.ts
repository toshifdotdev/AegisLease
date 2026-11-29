import crypto from "node:crypto";
import {
  PLAN_QUOTAS,
  type CreateScopedProxyLeaseInput,
} from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { redis, registerActiveLeaseInRedis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  assertServiceTokenScope,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { sha256Hex } from "../auth/crypto-auth";
import { decryptSecret } from "../crypto/envelope";
import { keyring } from "../crypto/keyring";
import { scheduleLeaseExpiryJob } from "../reaper/reaper.queue";

const PROXY_REDIS_PREFIX = "aegis:proxy:token:";
const REVOKED_LEASE_PREFIX = "aegis:revoked:lease:";

/**
 * Policy-Aware AI-Agent & Contractor API Firewall executed atomically in Redis Lua:
 * 1) Verifies proxy token exists
 * 2) Checks O(1) Emergency Kill-Switch / manual revocation flag
 * 3) Checks exact millisecond lease expiration
 * 4) Enforces HTTP Method allowlist (e.g. GET, POST only — blocks DELETE)
 * 5) Enforces URL Path Prefix allowlist (e.g. /v1/chat/completions only)
 * 6) Enforces optional Per-Minute Rate Limit (maxRpm)
 * 7) Verifies total remaining request quota > 0 and decrements atomically (HINCRBY -1)
 */
const CONSUME_PROXY_QUOTA_LUA = `
local proxyKey = KEYS[1]
local revokedPrefix = ARGV[1]
local nowMs = tonumber(ARGV[2])
local reqMethod = ARGV[3]
local reqPath = ARGV[4]

if redis.call("EXISTS", proxyKey) == 0 then
  return { -1, "NOT_FOUND" }
end

local leaseId = redis.call("HGET", proxyKey, "leaseId")
if leaseId and redis.call("EXISTS", revokedPrefix .. leaseId) == 1 then
  return { -2, "LEASE_REVOKED" }
end

local expiresAtMs = tonumber(redis.call("HGET", proxyKey, "expiresAtMs") or "0")
if nowMs >= expiresAtMs then
  return { -3, "LEASE_EXPIRED" }
end

-- Check HTTP Method allowlist (comma-wrapped e.g. ",GET,POST,")
local allowedMethods = redis.call("HGET", proxyKey, "allowedMethods") or ""
if allowedMethods ~= "" then
  if string.find(allowedMethods, "," .. reqMethod .. ",", 1, true) == nil then
    return { -5, "METHOD_FORBIDDEN" }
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
    return { -6, "PATH_FORBIDDEN" }
  end
end

-- Check optional Per-Minute Rate Limit (maxRpm)
local maxRpm = tonumber(redis.call("HGET", proxyKey, "maxRpm") or "0")
if maxRpm and maxRpm > 0 then
  local minuteBucket = math.floor(nowMs / 60000)
  local rpmKey = proxyKey .. ":rpm:" .. tostring(minuteBucket)
  local currentRpm = tonumber(redis.call("GET", rpmKey) or "0")
  if currentRpm >= maxRpm then
    return { -7, "RATE_LIMITED" }
  end
  local nextRpm = redis.call("INCR", rpmKey)
  if nextRpm == 1 then
    redis.call("EXPIRE", rpmKey, 65)
  end
end

local remaining = tonumber(redis.call("HGET", proxyKey, "remainingRequests") or "0")
if remaining <= 0 then
  return { -4, "QUOTA_EXHAUSTED" }
end

local after = redis.call("HINCRBY", proxyKey, "remainingRequests", -1)
redis.call("HINCRBY", proxyKey, "usedRequests", 1)
local secretId = redis.call("HGET", proxyKey, "secretId")
local upstreamBaseUrl = redis.call("HGET", proxyKey, "upstreamBaseUrl")
local headerName = redis.call("HGET", proxyKey, "headerName")
local headerPrefix = redis.call("HGET", proxyKey, "headerPrefix")

return { after, "OK", secretId, upstreamBaseUrl, headerName, headerPrefix, leaseId }
`;

function getProxyRedisKey(rawToken: string): string {
  return `${PROXY_REDIS_PREFIX}${sha256Hex(rawToken)}`;
}

function normalizePathPrefix(prefix: string): string {
  const trimmed = prefix.trim();
  if (!trimmed || trimmed === "/") return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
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

  const normalizedMethods = Array.from(
    new Set(input.allowedMethods.map((m) => m.toUpperCase()))
  );
  const normalizedPrefixes = Array.from(
    new Set(input.allowedPathPrefixes.map(normalizePathPrefix))
  );

  const lease = await prisma.lease.create({
    data: {
      organizationId: organization.id,
      projectId: project.id,
      environmentId: environment.id,
      createdByUserId: principal.userId,
      type: "SCOPED_PROXY",
      scope: "READ_ONLY",
      status: "ACTIVE",
      issuedTo: input.issuedTo ?? principal.email,
      ttlSeconds: effectiveTtlSeconds,
      heartbeatIntervalSeconds: input.heartbeatIntervalSeconds ?? null,
      expiresAt,
    },
  });

  const normalizedBaseUrl = input.upstreamBaseUrl.replace(/\/+$/, "");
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
      allowedPrefixes: normalizedPrefixes.join("\n"),
      expiresAtMs: String(expiresAt.getTime()),
    })
    .expire(proxyRedisKey, effectiveTtlSeconds)
    .exec();

  // Reverse index so usage/dead-man tooling can find the proxy hash by leaseId.
  await redis
    .multi()
    .set(`aegis:proxy:lease-index:${lease.id}`, proxyRedisKey, "EX", effectiveTtlSeconds)
    .hset(proxyRedisKey, { issuedTo: input.issuedTo ?? principal.email })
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
      secretKey: secret.key,
      environment: environment.name,
      upstreamOrigin: new URL(normalizedBaseUrl).origin,
      maxRequests: input.maxRequests,
      maxRequestsPerMinute: input.maxRequestsPerMinute ?? null,
      allowedMethods: normalizedMethods,
      allowedPathPrefixes: normalizedPrefixes,
      ttlSeconds: effectiveTtlSeconds,
      cappedByPolicy,
    },
  });

  return {
    lease,
    proxy: {
      proxyToken: rawProxyToken,
      proxyBasePath: `/api/proxy/${rawProxyToken}`,
      secretKey: secret.key,
      upstreamBaseUrl: normalizedBaseUrl,
      maxRequests: input.maxRequests,
      maxRequestsPerMinute: input.maxRequestsPerMinute ?? null,
      allowedMethods: normalizedMethods,
      allowedPathPrefixes: normalizedPrefixes,
      ttlSeconds: effectiveTtlSeconds,
      cappedByPolicy,
      expiresAt: expiresAt.toISOString(),
    },
  };
}

export async function getScopedProxyUsage(leaseId: string): Promise<{
  usedRequests: number;
  remainingRequests: number;
  maxRequests: number;
  issuedTo: string | null;
} | null> {
  const indexKey = `aegis:proxy:lease-index:${leaseId}`;
  const proxyKey = await redis.get(indexKey);
  if (!proxyKey) {
    return null;
  }
  const fields = await redis.hgetall(proxyKey);
  if (!fields || Object.keys(fields).length === 0) {
    return null;
  }
  return {
    usedRequests: Number(fields.usedRequests ?? 0),
    remainingRequests: Number(fields.remainingRequests ?? 0),
    maxRequests: Number(fields.maxRequests ?? 0),
    issuedTo: fields.issuedTo ?? null,
  };
}

export interface ProxyForwardResult {
  status: number;
  headers: Record<string, string>;
  bodyBuffer: Buffer;
  remainingRequests: number;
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
  const normalizedSubPath = `/${params.subPath.replace(/^\/+/, "")}`;

  const luaResult = (await redis.eval(
    CONSUME_PROXY_QUOTA_LUA,
    1,
    proxyKey,
    REVOKED_LEASE_PREFIX,
    String(Date.now()),
    methodUpper,
    normalizedSubPath
  )) as [number, string, string?, string?, string?, string?, string?];

  const [
    codeOrRemaining,
    statusLabel,
    secretId,
    upstreamBaseUrl,
    headerName,
    headerPrefix,
  ] = luaResult;

  if (statusLabel === "NOT_FOUND") {
    throw new HttpError(401, "Invalid or expired scoped proxy token", "PROXY_TOKEN_INVALID");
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
  if (statusLabel === "PATH_FORBIDDEN") {
    throw new HttpError(
      403,
      `Path "${normalizedSubPath}" is outside this proxy token's allowed path prefixes`,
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
  if (statusLabel === "QUOTA_EXHAUSTED") {
    throw new HttpError(
      429,
      "Request quota exhausted for this scoped proxy lease",
      "QUOTA_EXHAUSTED"
    );
  }

  if (!secretId || !upstreamBaseUrl || !headerName) {
    throw new HttpError(500, "Corrupted proxy lease metadata", "PROXY_METADATA_ERROR");
  }

  const secret = await prisma.secret.findUnique({ where: { id: secretId } });
  if (!secret) {
    throw new HttpError(404, "Backing secret no longer exists", "SECRET_NOT_FOUND");
  }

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
    keyring.getKekForVersion(secretVersion.kekVersion)
  );

  const cleanSub = params.subPath.replace(/^\/+/, "");
  const targetUrl = `${upstreamBaseUrl}/${cleanSub}${
    params.queryString ? `?${params.queryString}` : ""
  }`;

  const outboundHeaders: Record<string, string> = {};
  const blockedIncomingHeaders = new Set([
    "host",
    "connection",
    "content-length",
    "authorization",
    "x-api-key",
  ]);

  for (const [key, val] of Object.entries(params.incomingHeaders)) {
    if (!val || blockedIncomingHeaders.has(key.toLowerCase())) continue;
    outboundHeaders[key] = Array.isArray(val) ? val.join(", ") : val;
  }

  outboundHeaders[headerName] = `${headerPrefix ?? ""}${decryptedApiKey}`;

  const hasBody =
    methodUpper !== "GET" &&
    methodUpper !== "HEAD" &&
    params.rawBody &&
    params.rawBody.length > 0;

  const upstreamResponse = await fetch(targetUrl, {
    method: methodUpper,
    headers: outboundHeaders,
    body: hasBody ? new Uint8Array(params.rawBody!) : undefined,
  });

  const arrayBuffer = await upstreamResponse.arrayBuffer();
  const responseHeaders: Record<string, string> = {
    "x-aegis-quota-remaining": String(codeOrRemaining),
  };

  const passthroughHeaders = ["content-type", "x-request-id", "retry-after"];
  for (const h of passthroughHeaders) {
    const val = upstreamResponse.headers.get(h);
    if (val) responseHeaders[h] = val;
  }

  return {
    status: upstreamResponse.status,
    headers: responseHeaders,
    bodyBuffer: Buffer.from(arrayBuffer),
    remainingRequests: codeOrRemaining,
  };
}
