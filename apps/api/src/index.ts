import { createApp } from "./app";
import { env } from "./config/env";
import { prisma } from "./config/prisma";
import { redis } from "./config/redis";
import { reapOrRevokeLease } from "./modules/leases/lease.service";
import {
  leaseReaperQueue,
  startLeaseReaperRuntime,
} from "./modules/reaper/reaper.queue";

async function bootstrap() {
  const app = createApp();
  const reaper = startLeaseReaperRuntime(reapOrRevokeLease);

  const server = app.listen(env.API_PORT, () => {
    console.log(`[AegisLease API] Listening on http://localhost:${env.API_PORT}`);
  });

  const shutdown = async () => {
    server.close();
    await reaper.stop();
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

bootstrap().catch((err) => {
  console.error("[AegisLease Bootstrap Fatal]", err);
  process.exit(1);
});
