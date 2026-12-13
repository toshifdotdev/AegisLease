import { Prisma } from "@prisma/client";
import { expect, it, vi } from "vitest";
import { HttpError } from "../src/utils/http-error";
import { isRetryableTransactionError, withTransactionRetry } from "../src/utils/transaction-retry";

const known = (code: string, message = "x") => new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: "test" });

it("retries only transactions rolled back for timing", () => {
  expect(isRetryableTransactionError(known("P2028"))).toBe(true);
  expect(isRetryableTransactionError(known("P2034"))).toBe(true);
  expect(isRetryableTransactionError(known("P2010", "Code: `40P01`. deadlock detected"))).toBe(true);
  expect(isRetryableTransactionError(new Error("Transaction not found. Transaction ID is invalid"))).toBe(true);
  expect(isRetryableTransactionError(known("P2002"))).toBe(false);
  expect(isRetryableTransactionError(new HttpError(403, "Secret limit reached", "PLAN_QUOTA_EXCEEDED"))).toBe(false);
});

it("runs a timed-out transaction once more, and gives up after the second try", async () => {
  const flaky = vi.fn().mockRejectedValueOnce(known("P2028")).mockResolvedValueOnce("saved");
  await expect(withTransactionRetry(flaky)).resolves.toBe("saved");
  expect(flaky).toHaveBeenCalledTimes(2);

  const stuck = vi.fn().mockRejectedValue(known("P2028"));
  await expect(withTransactionRetry(stuck)).rejects.toMatchObject({ code: "P2028" });
  expect(stuck).toHaveBeenCalledTimes(2);

  const refused = vi.fn().mockRejectedValue(new HttpError(403, "no", "PLAN_QUOTA_EXCEEDED"));
  await expect(withTransactionRetry(refused)).rejects.toMatchObject({ code: "PLAN_QUOTA_EXCEEDED" });
  expect(refused).toHaveBeenCalledTimes(1);
});
