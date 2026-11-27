import { createApp } from "./app";
import { env } from "./config/env";
import { prisma } from "./config/prisma";
import { redis } from "./config/redis";
import { reapOrRevokeLease } from "./modules/leases/lease.service";
import {
  leaseReaperQueue,
  startLeaseReaperRuntime,
} from "./modules/reaper/reaper.queue";

const FORCED_EXIT_TIMEOUT_MS = 10_000;

async function bootstrap() {
  const app = createApp();
  const reaper = startLeaseReaperRuntime(reapOrRevokeLease);

  const server = app.listen(env.API_PORT, () => {
    console.log(`[AegisLease API] Listening on http://localhost:${env.API_PORT}`);
  });

  let shutdownStarted = false;
  const shutdown = async (signal: "SIGINT" | "SIGTERM") => {
    if (shutdownStarted) {
      return;
    }
    shutdownStarted = true;

    console.log(
      `[AegisLease API] ${signal} received — starting graceful shutdown`
    );

    // Hard deadline: if any drain step wedges (long-lived SSE streams, stuck
    // sockets), exit anyway so container orchestrators do not wait forever.
    const forceExitTimer = setTimeout(() => {
      console.error(
        `[AegisLease API] Graceful shutdown exceeded ${FORCED_EXIT_TIMEOUT_MS}ms — forcing exit`
      );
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
      await httpClosed;

      // 2. Stop the BullMQ lease reaper worker and its dedicated connection.
      await reaper.stop();

      // 3. Close the reaper queue producer connection.
      await leaseReaperQueue.close();

      // 4. Drain Redis (rate limiting, burn links, proxy firewall, audit SSE).
      await redis.quit().catch(() => undefined);

      // 5. Close the Vault Prisma connection pool.
      await prisma.$disconnect();

      clearTimeout(forceExitTimer);
      console.log("[AegisLease API] Graceful shutdown complete");
      process.exit(0);
    } catch (err) {
      console.error("[AegisLease API] Error during graceful shutdown", err);
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

bootstrap().catch((err) => {
  console.error("[AegisLease Bootstrap Fatal]", err);
  process.exit(1);
});
