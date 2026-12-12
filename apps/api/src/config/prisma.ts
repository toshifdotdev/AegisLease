import { PrismaClient } from "@prisma/client";
import { env } from "./env";
export const prisma = new PrismaClient({
  datasources: {
    db: {
      url: env.DATABASE_URL,
    },
  },
  // Audit appends queue per workspace behind one lock, so a busy workspace can make a
  // short transaction wait. Prisma's defaults (2 s to start, 5 s to finish) turn that
  // wait into a 500; these still end a transaction that is truly stuck.
  transactionOptions: { maxWait: 5_000, timeout: 15_000 },
});
