import type { Prisma } from "@prisma/client";
import { Queue, Worker, type Job } from "bullmq";
import { createBullMqConnection, createBullMqQueueConnection } from "../../config/redis";
import { prisma } from "../../config/prisma";
import { pruneAuditLogsPastRetention } from "../audit/audit.service";

export const LEASE_REAPER_QUEUE_NAME = "aegis-lease-reaper";

export interface LeaseExpiryJobData {
  leaseId: string;
}

// Requests add jobs through this connection, so it fails fast while Redis is down.
const queueConnection = createBullMqQueueConnection();

export const leaseReaperQueue = new Queue<LeaseExpiryJobData>(
  LEASE_REAPER_QUEUE_NAME,
  {
    connection: queueConnection,
    defaultJobOptions: {
      attempts: 4,
      backoff: {
        type: "exponential",
        delay: 1000,
      },
      removeOnComplete: 500,
      removeOnFail: 1000,
    },
  }
);

export async function scheduleLeaseExpiryJob(
  leaseId: string,
  delayMs: number
): Promise<void> {
  await cancelScheduledLeaseExpiryJob(leaseId);
  await leaseReaperQueue.add(
    "expire-lease",
    { leaseId },
    {
      jobId: `reap-${leaseId}`,
      delay: Math.max(100, delayMs),
    }
  );
}

// Each deadline gets its own job. Renewals cannot remove a newer deadline.
export async function scheduleDynamicExpiry(leaseId: string, expiresAt: Date): Promise<void> {
  // Redis may queue commands indefinitely during an outage. A late job is safe
  // because the worker checks the committed lease deadline on every delivery.
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      leaseReaperQueue.add("expire-lease", { leaseId }, {
        jobId: `pg-expire-${leaseId}-${expiresAt.getTime()}`,
        delay: Math.max(0, expiresAt.getTime() - Date.now()),
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Lease expiry scheduling timed out")), 5000);
        timer.unref();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function cancelScheduledLeaseExpiryJob(
  leaseId: string
): Promise<void> {
  const job = await leaseReaperQueue.getJob(`reap-${leaseId}`);
  if (job) {
    await job.remove().catch(() => undefined);
  }
}

export interface LeaseReaperHandler {
  (
    leaseId: string,
    mode: "EXPIRED" | "REVOKED",
    actor: string,
    reason: string
  ): Promise<unknown>;
}

/**
 * Reaps any ACTIVE leases that opted into the Heartbeat Dead-Man's Switch
 * (`heartbeatIntervalSeconds != null`) and missed 3 consecutive heartbeats.
 */
export async function reapMissedHeartbeatLeases(
  reapFn: LeaseReaperHandler
): Promise<number> {
  const sweepTime = new Date();
  let afterId = "";
  let processed = 0;
  for (;;) {
    const candidates: Array<{ id: string }> = await prisma.$queryRaw`
      SELECT id FROM "Lease"
      WHERE status = 'ACTIVE' AND id > ${afterId}
        AND "heartbeatIntervalSeconds" IS NOT NULL
        AND "lastHeartbeatAt" + "heartbeatIntervalSeconds" * INTERVAL '3 seconds' < ${sweepTime}::timestamp
      ORDER BY id LIMIT 200
    `;
    for (const lease of candidates) {
      try {
        await reapFn(lease.id, "REVOKED", "system:heartbeat-watchdog", "heartbeat_missed_deadman_switch");
        processed++;
      } catch {
        console.error("Heartbeat cleanup pending", lease.id);
      }
    }
    if (candidates.length < 200) return processed;
    afterId = candidates[candidates.length - 1]!.id;
  }
}

/**
 * Safety sweep that catches any ACTIVE leases whose `expiresAt` has passed
 * AND any leases whose client missed its dead-man heartbeat window.
 */
export async function reconcileExpiredLeases(
  reapFn: LeaseReaperHandler
): Promise<number> {
  const now = new Date();
  const abandonedBefore = new Date(now.getTime() - 60000);
  // Leases that should have ended go first, then retries of cleanups already underway.
  const passes: Prisma.LeaseWhereInput[] = [
    { OR: [
      { status: { in: ["ACTIVE", "PROVISIONING"] }, expiresAt: { lte: now } },
      { status: "PROVISIONING", createdAt: { lte: abandonedBefore } },
    ] },
    { status: { in: ["REVOKING", "EXPIRING"] } },
  ];
  // A database that fails a cleanup is skipped for the rest of this sweep (and retried in
  // the next), so one unreachable customer database, at 5 s per connection attempt, can't
  // hold up revocations on everyone else's.
  const failedTargets = new Set<string>();
  let processed = 0;
  for (const where of passes) {
    let afterId: string | undefined;
    for (;;) {
      const batch = await prisma.lease.findMany({
        where: { ...where, ...(afterId && { id: { gt: afterId } }) },
        orderBy: { id: "asc" }, select: { id: true, status: true, expiresAt: true, databaseTargetId: true }, take: 100,
      });
      for (const lease of batch) {
        if (lease.databaseTargetId && failedTargets.has(lease.databaseTargetId)) continue;
        const expire = lease.status === "EXPIRING" || lease.expiresAt <= now;
        const reason = lease.status === "PROVISIONING" ? "provisioning_abandoned" : "ttl_expired_reconciled";
        try {
          await reapFn(lease.id, expire ? "EXPIRED" : "REVOKED", "system:drift-reconciler", reason);
          processed++;
        } catch {
          if (lease.databaseTargetId) failedTargets.add(lease.databaseTargetId);
          console.error("Lease cleanup pending; will retry", lease.id);
        }
      }
      if (batch.length < 100) break;
      afterId = batch[batch.length - 1]!.id;
    }
  }
  return processed + await reapMissedHeartbeatLeases(reapFn);
}

export function startLeaseReaperRuntime(
  reapFn: LeaseReaperHandler,
  reconcileIntervalMs = 30_000,
  /** Runs after each sweep, e.g. to report revocations that stay unconfirmed. */
  afterSweep?: () => Promise<unknown>
): {
  worker: Worker<LeaseExpiryJobData>;
  stop: () => Promise<void>;
} {
  const workerConnection = createBullMqConnection();

  const worker = new Worker<LeaseExpiryJobData>(
    LEASE_REAPER_QUEUE_NAME,
    async (job: Job<LeaseExpiryJobData>) => {
      await reapFn(
        job.data.leaseId,
        "EXPIRED",
        "system:bullmq-reaper",
        "ttl_expired"
      );
    },
    {
      connection: workerConnection,
      concurrency: 10,
    }
  );

  let sweep: Promise<unknown> | undefined;
  const startSweep = () => {
    if (!sweep) sweep = reconcileExpiredLeases(reapFn)
      .catch(() => console.error("Lease reconciliation failed; will retry"))
      .then(() => afterSweep?.())
      .catch(() => console.error("Stalled revocation check failed; will retry"))
      .finally(() => { sweep = undefined; });
  };
  startSweep();
  const timer = setInterval(startSweep, reconcileIntervalMs);
  timer.unref();

  // Audit retention pruning sweeps once an hour alongside lease reconciliation.
  const auditPruneTimer = setInterval(() => {
    pruneAuditLogsPastRetention().catch(() => undefined);
  }, 60 * 60 * 1000);
  auditPruneTimer.unref();

  return {
    worker,
    stop: async () => {
      clearInterval(timer);
      clearInterval(auditPruneTimer);
      await sweep;
      await worker.close();
      await workerConnection.quit();
    },
  };
}

// ── Signed webhook delivery with automatic retries ───────────────────────────
// The first delivery attempt happens inline (same request context as the
// triggering event). Only failures are scheduled here for exponential-backoff
// retries; every attempt — inline or queued — is recorded in WebhookDelivery.

export const WEBHOOK_DELIVERY_QUEUE_NAME = "aegis-webhook-delivery";

export interface WebhookDeliveryJobData {
  deliveryId: string;
}

const webhookDeliveryQueue = new Queue<WebhookDeliveryJobData>(
  WEBHOOK_DELIVERY_QUEUE_NAME,
  {
    connection: queueConnection,
    defaultJobOptions: {
      attempts: 4, // 4 queued retries on top of the inline first attempt
      backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: 500,
      removeOnFail: 500,
    },
  }
);

export async function scheduleWebhookDeliveryRetry(
  deliveryId: string
): Promise<void> {
  await webhookDeliveryQueue.add(
    "deliver-webhook",
    { deliveryId },
    { jobId: `whd-${deliveryId}` }
  );
}

export function startWebhookDeliveryRuntime(
  handler: (deliveryId: string, attempt: number) => Promise<void>
): {
  worker: Worker<WebhookDeliveryJobData>;
  stop: () => Promise<void>;
} {
  const workerConnection = createBullMqConnection();

  const worker = new Worker<WebhookDeliveryJobData>(
    WEBHOOK_DELIVERY_QUEUE_NAME,
    async (job: Job<WebhookDeliveryJobData>) => {
      await handler(job.data.deliveryId, job.attemptsMade + 2);
    },
    {
      connection: workerConnection,
      concurrency: 5,
    }
  );

  return {
    worker,
    stop: async () => {
      await worker.close();
      await workerConnection.quit();
    },
  };
}
