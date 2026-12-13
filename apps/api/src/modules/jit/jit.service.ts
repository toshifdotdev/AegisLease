import type { Prisma } from "@prisma/client";
import type {
  CreateAccessRequestInput,
  ReviewAccessRequestInput,
} from "@aegislease/shared";
import { env } from "../../config/env";
import { prisma } from "../../config/prisma";
import { redis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { log } from "../../utils/logger";
import { parseListPagination, buildPagination, type ListPagination } from "../../utils/pagination";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { decryptSecret, encryptSecret } from "../crypto/envelope";
import { getOrgKek, resolveEnvelopeKek } from "../crypto/org-kek";
import { keyring } from "../crypto/keyring";
import { issueDynamicPostgresLease, reapOrRevokeLease } from "../leases/lease.service";
import { findDatabaseTargetForEnvironment } from "../leases/target-environment";
import { issueStaticEnvBundleLease } from "../vault/vault.service";
import { accessReviewData } from "../webhooks/access-review-payload";
import { dispatchProjectWebhooks } from "../webhooks/webhook.service";
import { accessApprovalProgress, accessReviewPermissions, isSoleReviewer } from "./review-policy";

const JIT_CLAIM_REDIS_PREFIX = "aegis:jit:claim:";

function notifyReviewers(
  request: { id: string; projectId: string; environmentName: string; leaseType: string; scope: string; requestedTtlSeconds: number; reason: string },
  requester: string,
  event: "ACCESS_REQUEST_CREATED" | "ACCESS_REQUEST_FIRST_APPROVAL",
  ttlSeconds = request.requestedTtlSeconds,
) {
  void Promise.resolve().then(() => dispatchProjectWebhooks(request.projectId, event, accessReviewData(env.APP_BASE_URL, {
    requestId: request.id, requester, environment: request.environmentName, leaseType: request.leaseType, scope: request.scope,
    ttlSeconds, reason: request.reason,
  }))).catch(() => log("warn", "Could not queue access request webhook", { requestId: request.id, event }));
}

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

  notifyReviewers(reqRow, reqRow.requestedBy.email, "ACCESS_REQUEST_CREATED");
  return reqRow;
}

export async function getAccessRequestForReview(principal: AuthenticatedPrincipal, requestId: string) {
  const request = await prisma.accessRequest.findUnique({
    where: { id: requestId },
    include: {
      project: { select: { name: true, emergencyApproverIds: true, prodRequiresTwoApprovals: true } },
      requestedBy: { select: { id: true, name: true, email: true } },
      firstApprovedBy: { select: { id: true, name: true } },
    },
  });
  if (!request) throw new HttpError(404, "Access request not found", "NOT_FOUND");
  const { membership } = await assertOrgRole(principal, request.organizationId, "READER");
  const { project, ...record } = request;
  const progress = accessApprovalProgress(record, project.prodRequiresTwoApprovals);
  const soleReviewer = await isSoleReviewer(prisma, request.organizationId, principal.userId);
  const permissions = accessReviewPermissions(membership.role, principal.userId, record.requestedByUserId,
    project.emergencyApproverIds, { ...progress, firstApprovedByUserId: record.firstApprovedByUserId, soleReviewer });
  return { ...record, projectName: project.name, ...progress, ...permissions };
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
  const { membership } = await assertOrgRole(principal, project.organizationId, "READER");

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
        firstApprovedBy: { select: { id: true, name: true } },
      },
    }),
    prisma.accessRequest.count({ where }),
  ]);
  const soleReviewer = await isSoleReviewer(prisma, project.organizationId, principal.userId);

  return {
    requests: requests.map((request) => {
      const progress = accessApprovalProgress(request, project.prodRequiresTwoApprovals);
      return {
        ...request,
        ...progress,
        ...accessReviewPermissions(membership.role, principal.userId, request.requestedByUserId, project.emergencyApproverIds,
          { ...progress, firstApprovedByUserId: request.firstApprovedByUserId, soleReviewer }),
      };
    }),
    namedApproversRequired: project.emergencyApproverIds.length > 0,
    pagination: buildPagination(total, offset, limit),
  };
}

/**
 * Approves or denies a JIT Break-Glass Access Request.
 * When APPROVED:
 *  - Automatically provisions the ephemeral Postgres role or env bundle
 *  - Stores the encrypted credentials in Redis under the request and lease so ONLY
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
  await assertOrgRole(principal, accessReq.organizationId, "ADMIN");
  let issuedLeaseId: string | undefined;
  try {
    const reviewed = await prisma.$transaction(async (tx) => {
      // A policy update waits for in-flight approvals. These locks are
      // compatible with the foreign-key checks performed during issuance.
      const [policy] = await tx.$queryRaw<Array<{ emergencyApproverIds: string[]; prodRequiresTwoApprovals: boolean }>>`
        SELECT "emergencyApproverIds", "prodRequiresTwoApprovals" FROM "Project" WHERE id = ${accessReq.projectId} FOR SHARE
      `;
      const [current] = await tx.$queryRaw<Array<Pick<RequestWithRequester,
        "status" | "firstApprovedAt" | "firstApprovedByUserId" | "firstApprovedTtlSeconds">>>`
        SELECT status::text, "firstApprovedAt", "firstApprovedByUserId", "firstApprovedTtlSeconds"
        FROM "AccessRequest" WHERE id = ${requestId} FOR NO KEY UPDATE
      `;
      if (!policy || current?.status !== "PENDING") {
        throw new HttpError(409, "This access request is no longer pending", "ALREADY_REVIEWED");
      }
      await tx.$queryRaw`
        SELECT id FROM "OrgMember" WHERE "organizationId" = ${accessReq.organizationId}
        AND "userId" IN (${principal.userId}, ${accessReq.requestedByUserId}, ${current.firstApprovedByUserId}) ORDER BY id FOR SHARE
      `;
      // A first vote counts only while its reviewer could still give it. If they left,
      // lost their role or were taken off the named list, this review starts over.
      let voidedFirstApproverId: string | null = null;
      if (current.firstApprovedAt) {
        const firstId = current.firstApprovedByUserId;
        const stillEligible = firstId !== null
          && (policy.emergencyApproverIds.length === 0 || policy.emergencyApproverIds.includes(firstId))
          && (await tx.orgMember.count({ where: {
            organizationId: accessReq.organizationId, userId: firstId, role: { in: ["OWNER", "ADMIN"] }, user: { deactivatedAt: null },
          } })) === 1;
        if (!stillEligible) {
          voidedFirstApproverId = firstId;
          await tx.accessRequest.update({ where: { id: requestId },
            data: { firstApprovedAt: null, firstApprovedByUserId: null, firstApprovedTtlSeconds: null } });
          Object.assign(current, { firstApprovedAt: null, firstApprovedByUserId: null, firstApprovedTtlSeconds: null });
        }
      }
      const { membership } = await assertOrgRole(principal, accessReq.organizationId, "ADMIN", tx);
      const approving = input.decision === "APPROVED";
      const progress = accessApprovalProgress({ ...current, environmentName: accessReq.environmentName }, policy.prodRequiresTwoApprovals);
      const soleReviewer = await isSoleReviewer(tx, accessReq.organizationId, principal.userId);
      const permissions = accessReviewPermissions(membership.role, principal.userId, accessReq.requestedByUserId, policy.emergencyApproverIds,
        { ...progress, firstApprovedByUserId: current.firstApprovedByUserId, soleReviewer });
      const selfApproved = approving && principal.userId === accessReq.requestedByUserId;
      if (approving && !permissions.canApprove) {
        if (principal.userId === accessReq.requestedByUserId) {
          throw new HttpError(403, "Another owner or admin has to approve your request.", "SELF_APPROVAL_FORBIDDEN");
        }
        if (principal.userId === current.firstApprovedByUserId) {
          throw new HttpError(409, "A different reviewer must give the second approval", "ALREADY_APPROVED");
        }
        throw new HttpError(403, "Only a named emergency approver can approve this request", "EMERGENCY_APPROVER_REQUIRED");
      }
      if (!approving && !permissions.canDeny) {
        throw new HttpError(403, "You cannot review your own access request", "SELF_APPROVAL_FORBIDDEN");
      }

      const approvedTtlSeconds = approving ? input.approvedTtlSeconds : undefined;
      if (approvedTtlSeconds !== undefined && approvedTtlSeconds > accessReq.requestedTtlSeconds) {
        throw new HttpError(400, "An approval can shorten the requested time, not extend it", "APPROVAL_LONGER_THAN_REQUEST");
      }
      if (approving) {
        const [requester] = await tx.$queryRaw<Array<{ deactivatedAt: Date | null }>>`
          SELECT "deactivatedAt" FROM "User" WHERE id = ${accessReq.requestedByUserId} FOR SHARE
        `;
        if (!requester || requester.deactivatedAt !== null) {
          throw new HttpError(403, "The requester account is deactivated", "FORBIDDEN");
        }
        await assertOrgRole(principalFor(accessReq), accessReq.organizationId, "READER", tx);
      }

      const namedApprover = policy.emergencyApproverIds.includes(principal.userId);
      if (approving && progress.approvalsRequired === 2 && progress.approvalsReceived === 0) {
        const firstApprovedTtlSeconds = approvedTtlSeconds ?? accessReq.requestedTtlSeconds;
        const waiting = await tx.accessRequest.update({
          where: { id: requestId },
          data: { firstApprovedAt: new Date(), firstApprovedByUserId: principal.userId, firstApprovedTtlSeconds },
        });
        await recordAuditEvent({
          organizationId: accessReq.organizationId,
          projectId: accessReq.projectId,
          actor: principal.email,
          action: "ACCESS_REQUEST_FIRST_APPROVAL",
          targetId: requestId,
          metadata: {
            requestedBy: accessReq.requestedBy.email,
            environment: accessReq.environmentName,
            approvedTtlSeconds: firstApprovedTtlSeconds,
            reviewNote: input.reviewNote ?? null,
            namedApprover,
            ...(voidedFirstApproverId !== null && { replacedFirstApproverId: voidedFirstApproverId }),
          },
        }, tx);
        return { ...waiting, ...progress, approvalsReceived: 1 };
      }

      const finalTtl = approving && current.firstApprovedTtlSeconds !== null
        ? Math.min(approvedTtlSeconds ?? accessReq.requestedTtlSeconds, current.firstApprovedTtlSeconds)
        : approvedTtlSeconds;
      const decided = await decideAccessRequest(tx, principal, accessReq, input, finalTtl,
        namedApprover, progress.approvalsRequired, (id) => { issuedLeaseId = id; }, selfApproved);
      return { ...decided, ...progress, approvalsReceived: approving ? progress.approvalsRequired : progress.approvalsReceived };
    }, { timeout: 45_000 });
    if (reviewed.status === "PENDING" && reviewed.approvalsReceived === 1) {
      notifyReviewers(reviewed, accessReq.requestedBy.email, "ACCESS_REQUEST_FIRST_APPROVAL",
        reviewed.firstApprovedTtlSeconds ?? reviewed.requestedTtlSeconds);
    }
    return reviewed;
  } catch (err) {
    if (issuedLeaseId) {
      try {
        const committed = await prisma.accessRequest.findUnique({ where: { id: requestId }, select: { issuedLeaseId: true } });
        if (committed?.issuedLeaseId !== issuedLeaseId) {
          await redis.del(`${JIT_CLAIM_REDIS_PREFIX}${requestId}:${issuedLeaseId}`).catch(() => undefined);
          await reapOrRevokeLease(issuedLeaseId, "REVOKED", principal.email, "jit_approval_failed");
        }
      } catch {
        log("warn", "Could not verify cleanup after failed access approval", { requestId, issuedLeaseId });
      }
    }
    throw err;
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
  tx: Prisma.TransactionClient,
  principal: AuthenticatedPrincipal,
  accessReq: RequestWithRequester,
  input: ReviewAccessRequestInput,
  approvedTtlSeconds: number | undefined,
  namedApprover: boolean,
  approvalsRequired: number,
  onLeaseIssued: (id: string) => void,
  selfApproved = false,
) {
  if (input.decision === "DENIED") {
    const denied = await tx.accessRequest.update({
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
    }, tx);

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
    onLeaseIssued(issuedLeaseId);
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
    issuedLeaseId = bundle.lease.id;
    onLeaseIssued(issuedLeaseId);
    await tx.lease.update({
      where: { id: bundle.lease.id },
      data: { createdByUserId: accessReq.requestedBy.id },
    });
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

  const approved = await tx.accessRequest.update({
    where: { id: accessReq.id },
    data: {
      status: "APPROVED",
      reviewedByUserId: principal.userId,
      reviewNote: input.reviewNote ?? null,
      reviewedAt: new Date(),
      approvedTtlSeconds: approvedTtlSeconds ?? null,
      approvedByNamedApprover: namedApprover,
      issuedLeaseId,
    },
  });

  // A timed-out review cannot overwrite the Redis payload of a later approval.
  await redis.set(
    `${JIT_CLAIM_REDIS_PREFIX}${accessReq.id}:${issuedLeaseId}`,
    JSON.stringify(encryptedClaim),
    "EX",
    claimTtlSec
  );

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
      namedApprover,
      approvalsRequired,
      issuedLeaseId,
      // Allowed only when no other owner or admin could review it.
      ...(selfApproved && { selfApproved: true }),
    },
  }, tx);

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

  const claimKey = `${JIT_CLAIM_REDIS_PREFIX}${accessReq.id}`;
  const rawRedis = await redis.getdel(`${claimKey}:${lease.id}`) ?? await redis.getdel(claimKey);
  if (!rawRedis) {
    throw new HttpError(
      410,
      "Approved JIT credentials have already been claimed once or expired",
      "JIT_CREDENTIALS_ALREADY_CLAIMED"
    );
  }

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

  const payload = JSON.parse(decrypted) as Record<string, unknown>;
  if (payload.leaseId !== lease.id) {
    throw new HttpError(410, "The approved lease is no longer available", "JIT_LEASE_UNAVAILABLE");
  }
  await prisma.accessRequest.update({ where: { id: accessReq.id }, data: { claimedAt: new Date() } });
  return payload;
}
