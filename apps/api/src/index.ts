import { resolveMasterKekFromEnv } from "./modules/crypto/kms";
import { log } from "./utils/logger";

const FORCED_EXIT_TIMEOUT_MS = 10_000;

// A promise nobody awaited failed, after its request already answered or failed. Node
// would exit and drop every open connection and live stream, so log it and keep serving.
process.on("unhandledRejection", (reason) => {
  log("error", "unhandled promise rejection", {
    error: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack ?? null : null,
  });
});
// An exception that unwound the stack leaves state nobody can vouch for: log it and exit,
// and the orchestrator starts a fresh task.
process.on("uncaughtException", (err) => {
  log("error", "uncaught exception, exiting", { error: err.message, stack: err.stack ?? null });
  process.exit(1);
});

async function bootstrap() {
  // Resolve the deployment Master KEK FIRST: in KMS-envelope mode this calls
  // the external key provider (AWS KMS / Vault Transit) and injects the
  // plaintext KEK into process.env before the config and keyring modules load.
  const kmsProvider = await resolveMasterKekFromEnv();

  const [
    { createApp },
    { env },
    { prisma },
    { redis },
    { reapOrRevokeLease, alertStalledRevocations },
    { runDueRevocationDrills },
    { performWebhookDelivery },
    { leaseReaperQueue, startLeaseReaperRuntime, startWebhookDeliveryRuntime },
    { closeAuditStreams },
    { retryDueRefunds },
  ] = await Promise.all([
    import("./app"),
    import("./config/env"),
    import("./config/prisma"),
    import("./config/redis"),
    import("./modules/leases/lease.service"),
    import("./modules/leases/revocation-drill"),
    import("./modules/webhooks/webhook.service"),
    import("./modules/reaper/reaper.queue"),
    import("./modules/audit/audit-stream"),
    import("./modules/billing/refund.service"),
  ]);

  const app = createApp();
  const reaper = startLeaseReaperRuntime(reapOrRevokeLease, undefined, async () => {
    await alertStalledRevocations();
    await runDueRevocationDrills();
    // Refunds Dodo refused (often for balance) are retried until its 30-day window closes.
    await retryDueRefunds().catch(() => console.error("Refund retry sweep failed; will retry"));
  });
  const webhookRunner = startWebhookDeliveryRuntime(performWebhookDelivery);

  const server = app.listen(env.API_PORT, () => {
    log("info", "AegisLease API listening", {
      port: env.API_PORT,
      kekSource: kmsProvider ?? "env",
    });
  });

  let shutdownStarted = false;
  const shutdown = async (signal: "SIGINT" | "SIGTERM") => {
    if (shutdownStarted) {
      return;
    }
    shutdownStarted = true;

    log("info", "graceful shutdown started", { signal });

    // Hard deadline: if any drain step wedges (long-lived SSE streams, stuck
    // sockets), exit anyway so container orchestrators do not wait forever.
    const forceExitTimer = setTimeout(() => {
      log("error", "graceful shutdown exceeded deadline — forcing exit", {
        timeoutMs: FORCED_EXIT_TIMEOUT_MS,
      });
      process.exit(1);
    }, FORCED_EXIT_TIMEOUT_MS);
    forceExitTimer.unref();

    try {
      // 1. Stop accepting new HTTP connections and close idle keep-alive
      //    sockets so server.close() does not hang on pooled clients.
      const httpClosed = new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      if (typeof server.closeIdleConnections === "function") {
        server.closeIdleConnections();
      }
      // Live audit streams and connector long-polls never finish on their own. End the
      // streams now, so consoles reconnect to another instance, and give other requests
      // a few seconds before their connections are closed (connectors poll again).
      await closeAuditStreams();
      const cutoff = setTimeout(() => server.closeAllConnections(), 5_000);
      cutoff.unref();
      await httpClosed;
      clearTimeout(cutoff);

      // 2. Stop the BullMQ lease reaper worker and its dedicated connection.
      await reaper.stop();

      // 3. Stop the webhook delivery worker, then close the shared queue
      //    connection that backs both the reaper and delivery queues.
      await webhookRunner.stop();
      await leaseReaperQueue.close();

      // 4. Drain Redis (rate limiting, burn links, proxy firewall, audit SSE).
      await redis.quit().catch(() => undefined);

      // 5. Close the Vault Prisma connection pool.
      await prisma.$disconnect();

      clearTimeout(forceExitTimer);
      log("info", "graceful shutdown complete");
      process.exit(0);
    } catch (err) {
      log("error", "error during graceful shutdown", {
        error: err instanceof Error ? err.message : String(err),
      });
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

bootstrap().catch((err) => {
  log("error", "bootstrap fatal", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
