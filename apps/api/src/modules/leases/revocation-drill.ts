import { Prisma } from "@prisma/client";
import type { Client } from "pg";
import { PLAN_QUOTAS, PlanTierSchema, type UpdateDrillSettingsInput } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { log } from "../../utils/logger";
import { withTransactionRetry } from "../../utils/transaction-retry";
import { recordAuditEvent } from "../audit/audit.service";
import { assertOrgRole, type AuthenticatedPrincipal } from "../auth/auth.middleware";
import { assertPlanFeature, lockWorkspacePlan } from "../billing/plan-lock";
import { dispatchProjectWebhooks } from "../webhooks/webhook.service";
import { DRILL_STALE_MS, explainDrillFailure, isDrillDue, nextDrillAt, type DrillStep } from "./drill-rules";
import { reapOrRevokeLease } from "./lease.service";
import { databaseTargetUrl } from "./target-credential";
import { targetClient } from "./target-egress";
import { issueTrackedPostgresLease } from "./tracked-postgres";

/**
 * Revocation drill: prove, on a schedule, that revocation really works on a
 * database. Each drill
 *   1. creates a short read-only test login (a normal tracked lease),
 *   2. connects with it and keeps that session open,
 *   3. revokes it through the same path every real lease uses,
 *   4. checks the open session was cut off, and
 *   5. checks a fresh connection with the same login is refused.
 * The revoke also produces a signed revocation receipt. A failure is recorded
 * on the database, alerts admins, and can stop new leases there.
 */

export const DRILL_ACTOR = "system:revocation-drill";
const DRILL_TTL_SECONDS = 120;
// Below these plans a saved schedule is kept but doesn't run. Drills on demand work on every plan.
const SCHEDULED_DRILL_TIERS = PlanTierSchema.options.filter((tier) => PLAN_QUOTAS[tier].allowScheduledDrills);

class StepFailure extends Error {
  constructor(readonly step: DrillStep, message: string) { super(message); }
}

const isPrismaError = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError || err instanceof Prisma.PrismaClientUnknownRequestError ||
  err instanceof Prisma.PrismaClientValidationError || err instanceof Prisma.PrismaClientInitializationError ||
  err instanceof Prisma.PrismaClientRustPanicError;

/**
 * The message a failed step shows in the console, audit log, alerts and webhooks.
 * Database and network errors from the target are kept: they say what to fix. AegisLease's
 * own storage errors name source files and queries, so they're logged and summarized.
 */
export function drillStepMessage(step: DrillStep, err: unknown): string {
  if (isPrismaError(err)) {
    log("error", "revocation drill step failed in AegisLease's own storage", { step, error: err instanceof Error ? err.message : String(err) });
    return "AegisLease couldn't save this step's progress. Run the drill again; if it keeps failing, the server log has the details.";
  }
  const raw = err instanceof Error ? err.message : String(err);
  // Defense in depth: no absolute paths from this server.
  return raw.replace(/(?:[A-Za-z]:\\|\/(?:app|home|usr|opt|srv|var|tmp)\/)[^\s'"`)]+/g, "[path]");
}

async function withStep<T>(step: DrillStep, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StepFailure) throw err;
    throw new StepFailure(step, drillStepMessage(step, err));
  }
}

// A drill holds a test login open from the API, which can't reach a database behind a connector.
const drillTargetWhere = { isSandbox: false, disconnectRequestedAt: null, environmentName: { not: null }, connectorId: null } as const;

/** Runs one drill on a database and records the result. Throws 409 if one is already running there. */
export async function runRevocationDrill(targetId: string, trigger: "schedule" | "manual", requestedBy: string) {
  const now = new Date();
  // Claim the database first, so two API instances (or a click during a scheduled run) never overlap.
  const claimed = await prisma.databaseTarget.updateMany({
    where: { id: targetId, ...drillTargetWhere, OR: [{ drillRunningSince: null }, { drillRunningSince: { lt: new Date(now.getTime() - DRILL_STALE_MS) } }] },
    data: { drillRunningSince: now },
  });
  if (!claimed.count) {
    const exists = await prisma.databaseTarget.findFirst({ where: { id: targetId, ...drillTargetWhere }, select: { id: true } });
    if (!exists) throw new HttpError(409, "Drills run only on directly connected databases that are assigned to an environment and not being disconnected.", "DRILL_UNAVAILABLE");
    throw new HttpError(409, "A drill is already running on this database.", "DRILL_RUNNING");
  }

  const target = await prisma.databaseTarget.findUniqueOrThrow({ where: { id: targetId }, include: { project: true } });
  const environment = await prisma.environment.findFirstOrThrow({ where: { projectId: target.projectId, name: target.environmentName! } });
  const started = Date.now();
  let leaseId: string | null = null;
  let receiptId: string | null = null;
  let sessionsEnded: number | null = null;
  let held: Client | null = null;
  let failure: StepFailure | null = null;
  // Once the revoke has been tried, a failure is left to the reaper's retries and the stalled-revocation alert.
  let revokeAttempted = false;

  try {
    const adminUrl = await withStep("issue", () => databaseTargetUrl(target, target.project.organizationId));
    const issued = await withStep("issue", () => issueTrackedPostgresLease({
      organizationId: target.project.organizationId, projectId: target.projectId, environmentId: environment.id,
      databaseTargetId: target.id, scope: "READ_ONLY", issuedTo: DRILL_ACTOR, ttlSeconds: DRILL_TTL_SECONDS,
      expiresAt: new Date(Date.now() + DRILL_TTL_SECONDS * 1000),
    }, adminUrl, target.defaultSchema, DRILL_ACTOR, { environment: environment.name, drill: true, trigger }, target.isSandbox));
    leaseId = issued.lease.id;
    const loginUrl = issued.provisioned.connectionUrl;

    await withStep("connect", async () => {
      const client = await targetClient(loginUrl, target.isSandbox);
      client.on("error", () => undefined); // the revoke ends this session on purpose
      await client.connect();
      held = client;
      await client.query("SELECT 1");
    });

    revokeAttempted = true;
    const result = await withStep("revoke", () => reapOrRevokeLease(issued.lease.id, "REVOKED", DRILL_ACTOR, "revocation_drill")) as
      { status?: string; terminatedSessions?: number; receiptId?: string };
    if (result.status !== "REVOKED") throw new StepFailure("revoke", "The revoke didn't finish.");
    sessionsEnded = result.terminatedSessions ?? null;
    receiptId = result.receiptId ?? null;

    await withStep("session_survived", async () => {
      const stillAnswers = await (held as Client | null)?.query("SELECT 1").then(() => true, () => false);
      if (stillAnswers) throw new StepFailure("session_survived", "The open session still answered after the revoke.");
    });

    await withStep("login_survived", async () => {
      const probe = await targetClient(loginUrl, target.isSandbox);
      probe.on("error", () => undefined);
      const loggedIn = await probe.connect().then(() => true, () => false);
      await probe.end().catch(() => undefined);
      if (loggedIn) throw new StepFailure("login_survived", "A fresh login with the revoked password still worked.");
    });
  } catch (err) {
    failure = err instanceof StepFailure ? err : new StepFailure("issue", drillStepMessage("issue", err));
  } finally {
    await (held as Client | null)?.end().catch(() => undefined);
    // A drill that failed before its revoke must not leave the test login behind.
    if (leaseId && !revokeAttempted) {
      await reapOrRevokeLease(leaseId, "REVOKED", DRILL_ACTOR, "revocation_drill").catch(() => undefined);
    }
  }

  const ok = !failure;
  const finishedAt = new Date();
  const error = failure ? explainDrillFailure(failure.step, failure.message) : null;
  const drill = await prisma.$transaction(async (tx) => {
    const row = await tx.revocationDrill.create({
      data: {
        databaseTargetId: target.id, projectId: target.projectId, organizationId: target.project.organizationId,
        trigger, requestedBy, startedAt: now, finishedAt, ok, failedStep: failure?.step ?? null, error,
        leaseId, receiptId, sessionsEnded, durationMs: Date.now() - started,
      },
    });
    await tx.databaseTarget.update({ where: { id: target.id }, data: { drillLastRunAt: finishedAt, drillLastOk: ok, drillRunningSince: null } });
    await recordAuditEvent({
      organizationId: target.project.organizationId, projectId: target.projectId, actor: trigger === "manual" ? requestedBy : DRILL_ACTOR,
      action: ok ? "REVOCATION_DRILL_PASSED" : "REVOCATION_DRILL_FAILED", targetId: target.id,
      metadata: { targetName: target.name, environment: environment.name, drillId: row.id, trigger, leaseId, receiptId,
        sessionsEnded, durationMs: row.durationMs, ...(failure && { failedStep: failure.step, error }) },
    }, tx);
    return row;
  });

  if (!ok) {
    log("warn", "revocation drill failed", { targetId: target.id, step: failure?.step, error });
    dispatchProjectWebhooks(target.projectId, "REVOCATION_DRILL_FAILED", {
      targetId: target.id, targetName: target.name, environment: environment.name, drillId: drill.id,
      failedStep: failure?.step, error, blocksLeases: target.drillBlocksLeases && target.drillEnabled,
    }).catch(() => undefined);
  }
  return drill;
}

/**
 * Runs the scheduled drills that are due, a few per sweep so a large
 * workspace never stalls the reaper. Called after every reaper sweep.
 */
export async function runDueRevocationDrills(now = new Date(), maxPerSweep = 3): Promise<number> {
  if (process.env.AEGIS_REVOCATION_DRILLS === "off") return 0;
  const candidates = await prisma.databaseTarget.findMany({
    where: { drillEnabled: true, ...drillTargetWhere, project: { organization: { planTier: { in: SCHEDULED_DRILL_TIERS } } }, OR: [{ drillRunningSince: null }, { drillRunningSince: { lt: new Date(now.getTime() - DRILL_STALE_MS) } }] },
    select: { id: true, drillEnabled: true, drillIntervalHours: true, drillLastRunAt: true },
    orderBy: { drillLastRunAt: { sort: "asc", nulls: "first" } },
    take: 200,
  });
  let ran = 0;
  for (const t of candidates.filter((c) => isDrillDue(c, now)).slice(0, maxPerSweep)) {
    try {
      await runRevocationDrill(t.id, "schedule", DRILL_ACTOR);
      ran++;
    } catch (err) {
      if (!(err instanceof HttpError)) log("warn", "scheduled revocation drill could not run", { targetId: t.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return ran;
}

// ── API ─────────────────────────────────────────────────────────────────────

async function loadTarget(principal: AuthenticatedPrincipal, projectId: string, targetId: string, role: "READER" | "ADMIN") {
  if (principal.authType === "SERVICE_TOKEN") throw new HttpError(403, "Service tokens can't manage revocation drills", "FORBIDDEN");
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new HttpError(404, "Project not found", "NOT_FOUND");
  const { organization } = await assertOrgRole(principal, project.organizationId, role);
  const target = await prisma.databaseTarget.findFirst({ where: { id: targetId, projectId, isSandbox: false } });
  if (!target) throw new HttpError(404, "Database target not found", "NOT_FOUND");
  return { project, organization, target };
}

const settingsOf = (t: { drillEnabled: boolean; drillIntervalHours: number; drillBlocksLeases: boolean; drillLastRunAt: Date | null; drillLastOk: boolean | null; drillRunningSince: Date | null }) => ({
  enabled: t.drillEnabled, intervalHours: t.drillIntervalHours, blocksLeases: t.drillBlocksLeases,
  lastRunAt: t.drillLastRunAt, lastOk: t.drillLastOk, running: Boolean(t.drillRunningSince && Date.now() - t.drillRunningSince.getTime() < DRILL_STALE_MS),
  nextRunAt: nextDrillAt(t, new Date()),
});

export async function listRevocationDrills(principal: AuthenticatedPrincipal, projectId: string, targetId: string) {
  const { target } = await loadTarget(principal, projectId, targetId, "READER");
  const drills = await prisma.revocationDrill.findMany({ where: { databaseTargetId: target.id }, orderBy: { startedAt: "desc" }, take: 20 });
  return { settings: settingsOf(target), drills };
}

export async function updateDrillSettings(principal: AuthenticatedPrincipal, projectId: string, targetId: string, input: UpdateDrillSettingsInput) {
  const { project, target } = await loadTarget(principal, projectId, targetId, "ADMIN");
  // The change and its audit entry commit together: a failed request leaves the schedule as it was.
  const updated = await withTransactionRetry(() => prisma.$transaction(async (tx) => {
    const { tier } = await lockWorkspacePlan(tx, project.organizationId);
    // Turning a schedule off, or changing the lease safeguard, stays open on every plan.
    if (input.enabled && (!target.drillEnabled || input.intervalHours !== target.drillIntervalHours)) {
      assertPlanFeature(tier, "allowScheduledDrills", "Scheduled revocation drills");
    }
    const row = await tx.databaseTarget.update({
      where: { id: target.id },
      data: { drillEnabled: input.enabled, drillIntervalHours: input.intervalHours, drillBlocksLeases: input.blocksLeases },
    });
    await recordAuditEvent({
      organizationId: project.organizationId, projectId, actor: principal.email, action: "REVOCATION_DRILL_SETTINGS_UPDATED", targetId: target.id,
      metadata: { targetName: target.name, enabled: input.enabled, intervalHours: input.intervalHours, blocksLeases: input.blocksLeases },
    }, tx);
    return row;
  }));
  return settingsOf(updated);
}

export async function runRevocationDrillNow(principal: AuthenticatedPrincipal, projectId: string, targetId: string) {
  const { target } = await loadTarget(principal, projectId, targetId, "ADMIN");
  return runRevocationDrill(target.id, "manual", principal.email);
}
