import { issueTrackedPostgresLease } from "../../src/modules/leases/tracked-postgres";
import { leaseReaperQueue } from "../../src/modules/reaper/reaper.queue";

// This subprocess pauses at the first queue write, after the real target transaction commits.
leaseReaperQueue.add = async () => {
  process.send?.("target-committed");
  return new Promise<never>(() => {});
};

const input = JSON.parse(process.argv[2]!);
issueTrackedPostgresLease({
  ...input, scope: "READ_ONLY", ttlSeconds: 300, expiresAt: new Date(Date.now() + 300_000),
}, process.env.SANDBOX_TARGET_DATABASE_URL!, "public", "test:interrupted-issuer").catch(() => process.exit(1));
