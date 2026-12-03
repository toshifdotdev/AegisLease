import { resolveMasterKekFromEnv } from "./modules/crypto/kms";

async function main() {
  const [targetId] = process.argv.slice(2);
  if (!targetId || process.argv.length !== 3) throw new Error("Expected one registered target ID");
  await resolveMasterKekFromEnv();
  const { prisma } = await import("./config/prisma");
  try {
    const { inspectLeaseTarget } = await import("./modules/leases/target-inventory");
    const result = await inspectLeaseTarget(targetId);
    console.log(JSON.stringify(result, null, 2));
    if (result.findings.length || result.unattributedRoleCount) process.exitCode = 2;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error("Lease inventory unavailable. Verify the target ID, database connectivity and key configuration.");
  process.exitCode = 1;
});
