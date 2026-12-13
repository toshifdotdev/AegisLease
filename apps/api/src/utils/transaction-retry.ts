import { Prisma } from "@prisma/client";

// P2028: the interactive transaction expired or was closed. P2034: write conflict or deadlock.
const RETRYABLE_CODES = new Set(["P2028", "P2034"]);

/**
 * True for a transaction PostgreSQL or Prisma rolled back because of timing: it waited
 * too long for a lock, or lost a deadlock. Nothing it wrote was committed, so it can run again.
 */
export function isRetryableTransactionError(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (RETRYABLE_CODES.has(err.code)) return true;
    // Raw queries report the SQLSTATE: 40P01 deadlock, 40001 serialization failure.
    if (err.code === "P2010" && /40P01|40001/.test(`${err.message} ${JSON.stringify(err.meta ?? {})}`)) return true;
  }
  return err instanceof Error && /Transaction (already closed|not found)|deadlock detected/i.test(err.message);
}

/**
 * Runs a whole transaction again once if it was rolled back for timing. Writes in one
 * workspace queue behind its audit-chain lock, so a busy moment can push a short
 * transaction past its time limit; a second try nearly always gets through.
 * `run` must start a new transaction each time and have no side effects outside it.
 */
export async function withTransactionRetry<T>(run: () => Promise<T>, attempts = 2): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      if (attempt >= attempts || !isRetryableTransactionError(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt + Math.floor(Math.random() * 150)));
    }
  }
}
