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
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { sha256Hex } from "../auth/crypto-auth";
import { decryptSecret } from "../crypto/envelope";
import { keyring } from "../crypto/keyring";
import { scheduleLeaseExpiryJob } from "../reaper/reaper.queue";

const PROXY_REDIS_PREFIX = "aegis:proxy:token:";
const REVOKED_LEASE_PREFIX = "aegis:revoked:lease:";

/**
 * Atomic Redis Lua script executed on every proxied API call:
 * 1) Verifies proxy token exists in Redis
 * 2) Checks O(1) Emergency Kill-Switch / manual revocation flag
 * 3) Checks exact millisecond lease expiration
 * 4) Verifies remaining request quota > 0 and decrements atomically (HINCRBY -1)
 */
const CONSUME_PROXY_QUOTA_LUA = `
local proxyKey = KEYS[1]
local revokedPrefix = ARGV[1]
local nowMs = tonumber(ARGV[2])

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

local remaining = tonumber(redis.call("HGET", proxyKey, "remainingRequests") or "0")
if remaining <= 0 then
  return { -4, "QUOTA_EXHAUSTED" }
end

local after = redis.call("HINCRBY", proxyKey, "remainingRequests", -1)
local secretId = redis.call("HGET", proxyKey, "secretId")
local upstreamBaseUrl = redis.call("HGET", proxyKey, "upstreamBaseUrl")
local headerName = redis.call("HGET", proxyKey, "headerName")
local headerPrefix = redis.call("HGET", proxyKey, "headerPrefix")

return { after, "OK", secretId, upstreamBaseUrl, headerName, headerPrefix, leaseId }
`;

function getProxyRedisKey(rawToken: string): string {
  return `${PROXY_REDIS_PREFIX}${sha256Hex(rawToken)}`;
}

export async function issueScopedProxyLease(
  principal: AuthenticatedPrincipal,
  input: CreateScopedProxyLeaseInput
) {
  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    include: { environments: true },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  const requiredRole = input.environment === "prod" ? "ADMIN" : "DEVELOPER";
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
      expiresAtMs: String(expiresAt.getTime()),
    })
    .expire(proxyRedisKey, effectiveTtlSeconds)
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
      ttlSeconds: effectiveTtlSeconds,
      cappedByPolicy,
      expiresAt: expiresAt.toISOString(),
    },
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
  const luaResult = (await redis.eval(
    CONSUME_PROXY_QUOTA_LUA,
    1,
    proxyKey,
    REVOKED_LEASE_PREFIX,
    String(Date.now())
  )) as [number, string, string?, string?, string?, string?, string?];

  const [codeOrRemaining, statusLabel, secretId, upstreamBaseUrl, headerName, headerPrefix] =
    luaResult;

  if (statusLabel === "NOT_FOUND") {
    throw new HttpError(401, "Invalid or expired scoped proxy token", "PROXY_TOKEN_INVALID");
  }
  if (statusLabel === "LEASE_REVOKED") {
    throw new HttpError(
      403,
      "This scoped proxy lease has been revoked",
      "LEASE_REVOKED"
    );
  }
  if (statusLabel === "LEASE_EXPIRED") {
    throw new HttpError(
      403,
      "This scoped proxy lease has expired",
      "LEASE_EXPIRED"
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

  const secret = await prisma.secret.findUnique({
    where: { id: secretId },
  });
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

  // Decrypt real API key strictly in server RAM and inject into upstream header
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

  const normalizedSubPath = params.subPath.replace(/^\/+/, "");
  const targetUrl = `${upstreamBaseUrl}/${normalizedSubPath}${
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

  const methodUpper = params.method.toUpperCase();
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
