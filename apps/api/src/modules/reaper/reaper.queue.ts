import { Queue, Worker, type Job } from "bullmq";
import { createBullMqConnection } from "../../config/redis";
import { prisma } from "../../config/prisma";
import { pruneAuditLogsPastRetention } from "../audit/audit.service";

export const LEASE_REAPER_QUEUE_NAME = "aegis-lease-reaper";

export interface LeaseExpiryJobData {
  leaseId: string;
}

const queueConnection = createBullMqConnection();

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
  const candidates = await prisma.lease.findMany({
    where: {
      status: "ACTIVE",
      heartbeatIntervalSeconds: { not: null },
      lastHeartbeatAt: { not: null },
    },
    select: {
      id: true,
      heartbeatIntervalSeconds: true,
      lastHeartbeatAt: true,
    },
    take: 200,
  });

  const nowMs = Date.now();
  let reapedCount = 0;

  for (const lease of candidates) {
    const graceMs = (lease.heartbeatIntervalSeconds ?? 30) * 3 * 1000;
    const lastMs = lease.lastHeartbeatAt?.getTime() ?? nowMs;
    if (nowMs - lastMs > graceMs) {
      await reapFn(
        lease.id,
        "REVOKED",
        "system:heartbeat-watchdog",
        "heartbeat_missed_deadman_switch"
      );
      reapedCount++;
    }
  }

  return reapedCount;
}

/**
 * Safety sweep that catches any ACTIVE leases whose `expiresAt` has passed
 * AND any leases whose client missed its dead-man heartbeat window.
 */
export async function reconcileExpiredLeases(
  reapFn: LeaseReaperHandler
): Promise<number> {
  const overdueLeases = await prisma.lease.findMany({
    where: {
      status: "ACTIVE",
      expiresAt: { lte: new Date() },
    },
    select: { id: true },
    take: 100,
  });

  for (const lease of overdueLeases) {
    await reapFn(
      lease.id,
      "EXPIRED",
      "system:drift-reconciler",
      "ttl_expired_reconciled"
    );
  }

  const deadmanCount = await reapMissedHeartbeatLeases(reapFn);
  return overdueLeases.length + deadmanCount;
}

export function startLeaseReaperRuntime(
  reapFn: LeaseReaperHandler,
  reconcileIntervalMs = 30_000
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

  reconcileExpiredLeases(reapFn).catch(() => undefined);
  const timer = setInterval(() => {
    reconcileExpiredLeases(reapFn).catch(() => undefined);
  }, reconcileIntervalMs);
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
