import { redis } from "../../config/redis";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { assertOrgRole, assertServiceTokenScope, type AuthenticatedPrincipal } from "../auth/auth.middleware";
import { isCanaryTripOpen } from "../canary/canary.service";
import { accessApprovalProgress, accessReviewPermissions, isSoleReviewer } from "../jit/review-policy";
import { getScopedProxyUsage } from "../proxy/proxy.service";
import { compareProjectEnvironments } from "../vault/vault.service";

const DAY_MS = 86_400_000;
const CANARY_WINDOW_MS = 7 * DAY_MS;
const WEBHOOK_WINDOW_MS = DAY_MS;
const CONNECTOR_WARNING_MS = 5 * 60_000;
/** Warn when a proxy lease has used 90% of its requests or of its estimated spend limit. */
const PROXY_WARN_RATIO = 0.9;

type Severity = "critical" | "review" | "warning" | "info";
const ORDER: Record<Severity, number> = { critical: 0, review: 1, warning: 2, info: 3 };
const person = { select: { id: true, email: true, name: true } } as const;

/**
 * Everything in a project that needs a person, in one call: canary trips,
 * access requests to review, approved credentials waiting to be collected,
 * revocations the database hasn't confirmed, offline connectors with databases, webhooks that gave up, proxy
 * leases near their limits, and secrets missing from some environments.
 * A source that fails is left out rather than failing the whole Inbox.
 */
export async function getProjectInbox(principal: AuthenticatedPrincipal, projectId: string) {
  assertServiceTokenScope(principal, projectId);
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new HttpError(404, "Project not found", "NOT_FOUND");
  const { membership } = await assertOrgRole(principal, project.organizationId, "READER");
  const canReview = membership.role === "ADMIN" || membership.role === "OWNER";
  const now = Date.now();
  const safe = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

  const [pending, approvedForMe, canaries, cleanups, failures, proxyLeases, drift, failedDrills, offlineConnectors] = await Promise.all([
    safe(prisma.accessRequest.findMany({
      where: { projectId, status: "PENDING" }, orderBy: { createdAt: "asc" }, take: 100,
      include: { requestedBy: person, firstApprovedBy: { select: { id: true, name: true } } },
    })),
    principal.userId ? safe(prisma.accessRequest.findMany({
      where: { projectId, status: "APPROVED", requestedByUserId: principal.userId, claimedAt: null },
      orderBy: { reviewedAt: "desc" }, take: 20, include: { requestedBy: person, reviewedBy: person },
    })) : Promise.resolve([]),
    safe(prisma.canaryToken.findMany({
      where: { projectId, lastTriggeredAt: { gte: new Date(now - CANARY_WINDOW_MS) } },
      orderBy: { lastTriggeredAt: "desc" },
      select: { id: true, keyName: true, triggeredCount: true, lastTriggeredAt: true, acknowledgedAt: true, lastAttackerIp: true, autoKillSwitch: true, environment: { select: { name: true } } },
    })),
    safe(prisma.lease.findMany({
      where: { projectId, type: "POSTGRES_DYNAMIC", status: { in: ["REVOKING", "EXPIRING"] } },
      select: { id: true, pgRoleName: true, issuedTo: true, cleanupRequestedAt: true, cleanupAttemptedAt: true, cleanupAlertedAt: true,
        environment: { select: { name: true } }, databaseTarget: { select: { id: true, name: true } } },
    })),
    safe(prisma.webhookDelivery.findMany({
      // A failed test is answered on the spot, so it isn't an Inbox item.
      where: { webhook: { projectId }, ok: false, event: { not: "WEBHOOK_TEST" }, createdAt: { gte: new Date(now - WEBHOOK_WINDOW_MS) } },
      orderBy: { createdAt: "desc" }, take: 500,
      select: { attempt: true, maxAttempts: true, statusCode: true, error: true, lastAttemptAt: true, createdAt: true,
        webhook: { select: { id: true, url: true, isActive: true } } },
    })),
    safe(prisma.lease.findMany({
      where: { projectId, type: "SCOPED_PROXY", status: "ACTIVE" }, take: 100,
      select: { id: true, issuedTo: true, expiresAt: true, agentIdentity: { select: { name: true } } },
    })),
    safe(compareProjectEnvironments(principal, projectId)),
    safe(prisma.databaseTarget.findMany({
      where: { projectId, isSandbox: false, drillEnabled: true, drillLastOk: false, disconnectRequestedAt: null },
      select: { id: true, name: true, environmentName: true, drillLastRunAt: true, drillBlocksLeases: true },
    })),
    safe(prisma.databaseConnector.findMany({
      where: {
        projectId, revokedAt: null, lastSeenAt: { lte: new Date(now - CONNECTOR_WARNING_MS) },
        targets: { some: { projectId } },
      },
      select: {
        id: true, name: true, lastSeenAt: true,
        targets: { where: { projectId }, orderBy: { name: "asc" }, select: { id: true, name: true } },
      },
    })),
  ]);

  const items: Array<{ id: string; kind: string; severity: Severity; at: string | null } & Record<string, unknown>> = [];
  const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

  const probingIds = await safe(redis.zrevrangebyscore(`aegis:proxy:probing:${projectId}`, "+inf", `(${now}`, "LIMIT", 0, 100));
  if (probingIds?.length) {
    const leases = await safe(prisma.lease.findMany({
      where: { projectId, id: { in: probingIds }, type: "SCOPED_PROXY" },
      select: { id: true, issuedTo: true },
    }));
    for (const lease of leases ?? []) {
      items.push({ id: `probing:${lease.id}`, kind: "proxy_probing", severity: "warning", at: null, lease });
    }
  }

  // Trips an admin marked handled stay off the Inbox until the canary trips again.
  for (const c of (canaries ?? []).filter(isCanaryTripOpen)) {
    items.push({ id: `canary:${c.id}`, kind: "canary_trip", severity: "critical", at: iso(c.lastTriggeredAt),
      canary: { id: c.id, keyName: c.keyName, environment: c.environment.name, triggeredCount: c.triggeredCount,
        lastAttackerIp: c.lastAttackerIp, autoKillSwitch: c.autoKillSwitch } });
  }
  const soleReviewer = pending?.some((r) => r.requestedByUserId === principal.userId)
    ? await isSoleReviewer(prisma, project.organizationId, principal.userId) : false;
  for (const r of pending ?? []) {
    const mine = r.requestedByUserId === principal.userId;
    const progress = accessApprovalProgress(r, project.prodRequiresTwoApprovals);
    const permissions = accessReviewPermissions(membership.role, principal.userId, r.requestedByUserId, project.emergencyApproverIds,
      { ...progress, firstApprovedByUserId: r.firstApprovedByUserId, soleReviewer });
    items.push({ id: `request:${r.id}`, kind: "access_request", severity: "review", at: iso(r.createdAt),
      reviewable: permissions.canApprove, ...permissions, mine,
      request: { id: r.id, environment: r.environmentName, leaseType: r.leaseType, scope: r.scope,
        requestedTtlSeconds: r.requestedTtlSeconds, databaseTargetId: r.databaseTargetId, reason: r.reason, requestedBy: r.requestedBy,
        ...progress, firstApprovedBy: r.firstApprovedBy, firstApprovedTtlSeconds: r.firstApprovedTtlSeconds } });
  }
  // Approved credentials are only worth collecting while their lease is still running.
  const approvedLeases = approvedForMe?.length ? await safe(prisma.lease.findMany({
    where: { id: { in: approvedForMe.map((r) => r.issuedLeaseId).filter((x): x is string => !!x) }, status: "ACTIVE", expiresAt: { gt: new Date() } },
    select: { id: true, expiresAt: true },
  })) : [];
  const liveById = new Map((approvedLeases ?? []).map((l) => [l.id, l]));
  for (const r of approvedForMe ?? []) {
    const lease = r.issuedLeaseId ? liveById.get(r.issuedLeaseId) : undefined;
    if (!lease) continue;
    items.push({ id: `claim:${r.id}`, kind: "ready_to_claim", severity: "review", at: iso(r.reviewedAt),
      request: { id: r.id, environment: r.environmentName, leaseType: r.leaseType, scope: r.scope,
        requestedTtlSeconds: r.requestedTtlSeconds, approvedTtlSeconds: r.approvedTtlSeconds, reviewedBy: r.reviewedBy,
        reviewNote: r.reviewNote, expiresAt: iso(lease.expiresAt) } });
  }
  for (const l of cleanups ?? []) {
    // Once it has gone unconfirmed long enough for admins to be alerted, it is critical: the login may still work.
    items.push({ id: `cleanup:${l.id}`, kind: "unconfirmed_revocation", severity: l.cleanupAlertedAt ? "critical" : "warning", at: iso(l.cleanupAttemptedAt ?? l.cleanupRequestedAt),
      requestedAt: iso(l.cleanupRequestedAt), stalled: Boolean(l.cleanupAlertedAt),
      lease: { id: l.id, pgRoleName: l.pgRoleName, issuedTo: l.issuedTo, environment: l.environment.name, databaseTarget: l.databaseTarget } });
  }

  // A webhook is failing when deliveries in the last day used up every retry.
  const byWebhook = new Map<string, { webhook: { id: string; url: string }; gaveUp: number; retrying: number; last: (typeof failures & object)[number] }>();
  for (const d of failures ?? []) {
    if (!d.webhook.isActive) continue;
    const entry = byWebhook.get(d.webhook.id) ?? { webhook: { id: d.webhook.id, url: d.webhook.url }, gaveUp: 0, retrying: 0, last: d };
    if (d.attempt >= d.maxAttempts) entry.gaveUp += 1; else entry.retrying += 1;
    byWebhook.set(d.webhook.id, entry);
  }
  // Revoking access on these databases may not work until their drill passes again.
  for (const t of failedDrills ?? []) {
    items.push({ id: `drill:${t.id}`, kind: "drill_failed", severity: "critical", at: iso(t.drillLastRunAt),
      target: { id: t.id, name: t.name, environment: t.environmentName, blocksLeases: t.drillBlocksLeases } });
  }
  for (const c of offlineConnectors ?? []) {
    items.push({ id: `connector:${c.id}`, kind: "connector_offline", severity: "warning", at: iso(c.lastSeenAt),
      connector: { id: c.id, name: c.name, targets: c.targets } });
  }
  for (const w of byWebhook.values()) {
    if (!w.gaveUp) continue;
    items.push({ id: `webhook:${w.webhook.id}`, kind: "webhook_failing", severity: "warning", at: iso(w.last.lastAttemptAt ?? w.last.createdAt),
      webhook: w.webhook, failedDeliveries: w.gaveUp, retrying: w.retrying, lastStatusCode: w.last.statusCode, lastError: w.last.error });
  }

  const usages = await Promise.all((proxyLeases ?? []).map(async (l) => ({ l, u: await getScopedProxyUsage(l.id).catch(() => null) })));
  for (const { l, u } of usages) {
    if (!u) continue;
    const requestRatio = u.maxRequests ? 1 - u.remainingRequests / u.maxRequests : 0;
    const spendRatio = u.spendCapUsd > 0 ? (u.spentUsd + u.reservedUsd) / u.spendCapUsd : 0;
    if (requestRatio < PROXY_WARN_RATIO && spendRatio < PROXY_WARN_RATIO) continue;
    items.push({ id: `proxy:${l.id}`, kind: "proxy_limit", severity: "warning", at: null,
      lease: { id: l.id, issuedTo: l.agentIdentity ? `agent:${l.agentIdentity.name}` : l.issuedTo, expiresAt: iso(l.expiresAt) },
      usedRequests: u.usedRequests, maxRequests: u.maxRequests, spentUsd: u.spentUsd, spendCapUsd: u.spendCapUsd });
  }

  if (drift && drift.driftCount > 0) {
    items.push({ id: "drift", kind: "secret_drift", severity: "info", at: null, driftCount: drift.driftCount,
      missing: Object.fromEntries(Object.entries(drift.missingByEnvironment).map(([env, keys]) => [env, keys.length])) });
  }

  items.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || Date.parse(b.at ?? "0") - Date.parse(a.at ?? "0"));
  return { projectId, canReview, serverTime: new Date(now).toISOString(), items };
}
