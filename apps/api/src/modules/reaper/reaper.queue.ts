import { Queue, Worker, type Job } from "bullmq";
import { createBullMqConnection } from "../../config/redis";
import { prisma } from "../../config/prisma";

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
 * Safety sweep that catches any ACTIVE leases whose `expiresAt` has passed
 * (for example, if Redis or the worker was offline at expiry time).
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
    await reapFn(lease.id, "EXPIRED", "system:drift-reconciler", "ttl_expired_reconciled");
  }

  return overdueLeases.length;
}

export function startLeaseReaperRuntime(
  reapFn: LeaseReaperHandler,
  reconcileIntervalMs = 60_000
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

  // Run an immediate startup reconciliation, then sweep every 60s
  reconcileExpiredLeases(reapFn).catch(() => undefined);
  const timer = setInterval(() => {
    reconcileExpiredLeases(reapFn).catch(() => undefined);
  }, reconcileIntervalMs);
  timer.unref();

  return {
    worker,
    stop: async () => {
      clearInterval(timer);
      await worker.close();
      await workerConnection.quit();
    },
  };
}
