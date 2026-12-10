import type { Prisma } from "@prisma/client";
import type {
  CreateAccessRequestInput,
  ReviewAccessRequestInput,
} from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { redis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { parseListPagination, buildPagination, type ListPagination } from "../../utils/pagination";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { decryptSecret, encryptSecret } from "../crypto/envelope";
import { getOrgKek, resolveEnvelopeKek } from "../crypto/org-kek";
import { keyring } from "../crypto/keyring";
import { issueDynamicPostgresLease } from "../leases/lease.service";
import { findDatabaseTargetForEnvironment } from "../leases/target-environment";
import { issueStaticEnvBundleLease } from "../vault/vault.service";

const JIT_CLAIM_REDIS_PREFIX = "aegis:jit:claim:";
const JIT_REVIEW_LOCK_PREFIX = "aegis:jit:review-lock:";

export async function createAccessRequest(
  principal: AuthenticatedPrincipal,
  input: CreateAccessRequestInput
) {
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(
      403,
      "Machine service tokens cannot submit human JIT access requests",
      "FORBIDDEN"
    );
  }

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  await assertOrgRole(principal, project.organizationId, "READER");
  const target = input.leaseType === "POSTGRES_DYNAMIC"
    ? await findDatabaseTargetForEnvironment(project.id, input.environment, input.databaseTargetId)
    : null;

  const reqRow = await prisma.accessRequest.create({
    data: {
      organizationId: project.organizationId,
      projectId: project.id,
      environmentName: input.environment,
      requestedByUserId: principal.userId,
      leaseType: input.leaseType,
      scope: input.scope,
      requestedTtlSeconds: input.requestedTtlSeconds,
      databaseTargetId: target?.id ?? null,
      reason: input.reason,
      status: "PENDING",
    },
    include: {
      requestedBy: { select: { id: true, email: true, name: true } },
    },
  });

  await recordAuditEvent({
    organizationId: project.organizationId,
    projectId: project.id,
    actor: principal.email,
    action: "ACCESS_REQUEST_CREATED",
    targetId: reqRow.id,
    metadata: {
      environment: reqRow.environmentName,
      leaseType: reqRow.leaseType,
      scope: reqRow.scope,
      requestedTtlSeconds: reqRow.requestedTtlSeconds,
      reason: reqRow.reason,
    },
  });

  return reqRow;
}

export async function listProjectAccessRequests(
  principal: AuthenticatedPrincipal,
  projectId: string,
  pagination?: ListPagination
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "READER");

  const where = { projectId };
  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [requests, total] = await Promise.all([
    prisma.accessRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
      include: {
        requestedBy: { select: { id: true, email: true, name: true } },
        reviewedBy: { select: { id: true, email: true, name: true } },
      },
    }),
    prisma.accessRequest.count({ where }),
  ]);

  return { requests, pagination: buildPagination(total, offset, limit) };
}

/**
 * Approves or denies a JIT Break-Glass Access Request.
 * When APPROVED:
 *  - Automatically provisions the ephemeral Postgres role or env bundle
 *  - Stores the encrypted credentials in Redis (`aegis:jit:claim:<id>`) so ONLY
 *    the requester can retrieve them once via atomic `GETDEL`!
 */
export async function reviewAccessRequest(
  principal: AuthenticatedPrincipal,
  requestId: string,
  input: ReviewAccessRequestInput
) {
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(403, "Service tokens cannot review requests", "FORBIDDEN");
  }

  const accessReq = await prisma.accessRequest.findUnique({
    where: { id: requestId },
    include: {
      requestedBy: true,
    },
  });
  if (!accessReq) {
    throw new HttpError(404, "Access request not found", "NOT_FOUND");
  }
  const { membership } = await assertOrgRole(principal, accessReq.organizationId, "ADMIN");
  if (accessReq.status !== "PENDING") {
    throw new HttpError(
      409,
      `Access request has already been ${accessReq.status.toLowerCase()}`,
      "ALREADY_REVIEWED"
    );
  }

  if (
    accessReq.requestedByUserId === principal.userId &&
    membership.role !== "OWNER"
  ) {
    throw new HttpError(
      403,
      "Non-owner admins cannot self-approve their own break-glass request",
      "SELF_APPROVAL_FORBIDDEN"
    );
  }

  const approvedTtlSeconds = input.decision === "APPROVED" ? input.approvedTtlSeconds : undefined;
  if (approvedTtlSeconds !== undefined && approvedTtlSeconds > accessReq.requestedTtlSeconds) {
    throw new HttpError(400, "An approval can shorten the requested time, not extend it", "APPROVAL_LONGER_THAN_REQUEST");
  }

  if (input.decision === "APPROVED") {
    if (accessReq.requestedBy.deactivatedAt !== null) {
      throw new HttpError(403, "The requester account is deactivated", "FORBIDDEN");
    }
    await assertOrgRole(principalFor(accessReq), accessReq.organizationId, "READER");
  }

  // One reviewer at a time: a second concurrent review must not mint a second lease.
  const lockKey = `${JIT_REVIEW_LOCK_PREFIX}${accessReq.id}`;
  if ((await redis.set(lockKey, principal.userId ?? principal.email, "EX", 60, "NX")) !== "OK") {
    throw new HttpError(409, "Another reviewer is deciding this request right now", "ALREADY_REVIEWED");
  }
  try {
    return await decideAccessRequest(principal, accessReq, input, approvedTtlSeconds);
  } finally {
    await redis.del(lockKey).catch(() => undefined);
  }
}

type RequestWithRequester = Prisma.AccessRequestGetPayload<{ include: { requestedBy: true } }>;

/** The requester as a principal, so the approved lease is attributed to them. */
const principalFor = (accessReq: RequestWithRequester): AuthenticatedPrincipal => ({
  userId: accessReq.requestedBy.id,
  email: accessReq.requestedBy.email,
  name: accessReq.requestedBy.name,
  authType: "JWT",
  scopedOrgId: accessReq.organizationId,
});

async function decideAccessRequest(
  principal: AuthenticatedPrincipal,
  accessReq: RequestWithRequester,
  input: ReviewAccessRequestInput,
  approvedTtlSeconds: number | undefined,
) {
  const fresh = await prisma.accessRequest.findUnique({ where: { id: accessReq.id }, select: { status: true } });
  if (fresh?.status !== "PENDING") {
    throw new HttpError(409, `Access request has already been ${String(fresh?.status ?? "removed").toLowerCase()}`, "ALREADY_REVIEWED");
  }

  if (input.decision === "DENIED") {
    const denied = await prisma.accessRequest.update({
      where: { id: accessReq.id },
      data: {
        status: "DENIED",
        reviewedByUserId: principal.userId,
        reviewNote: input.reviewNote ?? null,
        reviewedAt: new Date(),
      },
    });

    await recordAuditEvent({
      organizationId: accessReq.organizationId,
      projectId: accessReq.projectId,
      actor: principal.email,
      action: "ACCESS_REQUEST_DENIED",
      targetId: accessReq.id,
      metadata: {
        requestedBy: accessReq.requestedBy.email,
        reviewNote: input.reviewNote ?? null,
      },
    });

    return denied;
  }

  // APPROVED: Provision lease attributed to the requester, bypassing normal dev RBAC block
  const requesterPrincipal = principalFor(accessReq);

  let issuedLeaseId: string;
  let claimPayloadJson: string;
  let claimTtlSec: number;

  if (accessReq.leaseType === "POSTGRES_DYNAMIC") {
    const minted = await issueDynamicPostgresLease(
      requesterPrincipal,
      {
        projectId: accessReq.projectId,
        environment: accessReq.environmentName,
        type: "POSTGRES_DYNAMIC",
        scope: accessReq.scope,
        ttlSeconds: approvedTtlSeconds ?? accessReq.requestedTtlSeconds,
        databaseTargetId: accessReq.databaseTargetId ?? undefined,
        issuedTo: `jit:${accessReq.requestedBy.email}`,
      },
      { bypassProdWriteRbac: true }
    );
    issuedLeaseId = minted.lease.id;
    claimTtlSec = minted.credentials.ttlSeconds;
    claimPayloadJson = JSON.stringify({
      leaseType: "POSTGRES_DYNAMIC",
      leaseId: minted.lease.id,
      credentials: minted.credentials,
    });
  } else {
    // Issue env bundle using Reviewer's ADMIN authority, then attribute to requester
    const bundle = await issueStaticEnvBundleLease({ ...principal, scopedOrgId: accessReq.organizationId }, {
      projectId: accessReq.projectId,
      environment: accessReq.environmentName,
      ttlSeconds: approvedTtlSeconds ?? accessReq.requestedTtlSeconds,
      interpolate: true,
      includePersonalOverrides: false,
      issuedTo: `jit:${accessReq.requestedBy.email}`,
    });
    await prisma.lease.update({
      where: { id: bundle.lease.id },
      data: { createdByUserId: accessReq.requestedBy.id },
    });
    issuedLeaseId = bundle.lease.id;
    claimTtlSec = bundle.ttlSeconds;
    claimPayloadJson = JSON.stringify({
      leaseType: "STATIC_ENV_BUNDLE",
      leaseId: bundle.lease.id,
      secrets: bundle.secrets,
      expiresAt: bundle.expiresAt,
    });
  }

  // Encrypt minted credential bundle in Redis for one-time requester claim
  const orgKek = await getOrgKek(accessReq.organizationId);
  const encryptedClaim = encryptSecret(
    claimPayloadJson,
    orgKek.hex,
    orgKek.version,
    "org"
  );

  await redis.set(
    `${JIT_CLAIM_REDIS_PREFIX}${accessReq.id}`,
    JSON.stringify(encryptedClaim),
    "EX",
    claimTtlSec
  );

  const approved = await prisma.accessRequest.update({
    where: { id: accessReq.id },
    data: {
      status: "APPROVED",
      reviewedByUserId: principal.userId,
      reviewNote: input.reviewNote ?? null,
      reviewedAt: new Date(),
      approvedTtlSeconds: approvedTtlSeconds ?? null,
      issuedLeaseId,
    },
  });

  await recordAuditEvent({
    organizationId: accessReq.organizationId,
    projectId: accessReq.projectId,
    actor: principal.email,
    action: "ACCESS_REQUEST_APPROVED",
    targetId: accessReq.id,
    metadata: {
      requestedBy: accessReq.requestedBy.email,
      environment: accessReq.environmentName,
      scope: accessReq.scope,
      requestedTtlSeconds: accessReq.requestedTtlSeconds,
      ...(approvedTtlSeconds !== undefined && { approvedTtlSeconds }),
      issuedLeaseId,
    },
  });

  return approved;
}

/**
 * Atomic one-time credential claim (`GETDEL`) by the requester after JIT approval.
 */
export async function claimApprovedAccessRequestCredentials(
  principal: AuthenticatedPrincipal,
  requestId: string
) {
  const accessReq = await prisma.accessRequest.findUnique({
    where: { id: requestId },
  });
  if (!accessReq) {
    throw new HttpError(404, "Access request not found", "NOT_FOUND");
  }
  if (accessReq.requestedByUserId !== principal.userId) {
    throw new HttpError(
      403,
      "Only the original requester can claim JIT break-glass credentials",
      "FORBIDDEN"
    );
  }
  await assertOrgRole(principal, accessReq.organizationId, "READER");
  if (accessReq.status !== "APPROVED") {
    throw new HttpError(
      409,
      `Access request is ${accessReq.status} (must be APPROVED to claim)`,
      "NOT_APPROVED"
    );
  }

  const lease = accessReq.issuedLeaseId && await prisma.lease.findFirst({
    where: {
      id: accessReq.issuedLeaseId,
      organizationId: accessReq.organizationId,
      projectId: accessReq.projectId,
      createdByUserId: principal.userId,
      environment: { name: accessReq.environmentName },
      type: accessReq.leaseType,
      ...(accessReq.leaseType === "POSTGRES_DYNAMIC" && { databaseTarget: {
        projectId: accessReq.projectId,
        environmentName: accessReq.environmentName,
        isSandbox: false,
        disconnectRequestedAt: null,
      } }),
      status: "ACTIVE",
      expiresAt: { gt: new Date() },
    },
    select: { id: true },
  });
  if (!lease) {
    throw new HttpError(410, "The approved lease is no longer available", "JIT_LEASE_UNAVAILABLE");
  }

  const rawRedis = await redis.getdel(`${JIT_CLAIM_REDIS_PREFIX}${accessReq.id}`);
  if (!rawRedis) {
    throw new HttpError(
      410,
      "Approved JIT credentials have already been claimed once or expired",
      "JIT_CREDENTIALS_ALREADY_CLAIMED"
    );
  }

  await prisma.accessRequest.update({ where: { id: accessReq.id }, data: { claimedAt: new Date() } });

  const envelope = JSON.parse(rawRedis) as {
    ciphertext: string;
    iv: string;
    authTag: string;
    encryptedDek: string;
    dekIv: string;
    dekAuthTag: string;
    kekVersion: number;
  };

  const decrypted = decryptSecret(
    envelope,
    await resolveEnvelopeKek(envelope, accessReq.organizationId)
  );

  return JSON.parse(decrypted) as Record<string, unknown>;
}
