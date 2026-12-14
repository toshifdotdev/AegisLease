/**
 * The operator's refund command. Runs inside the API image, so in production:
 *   aws ecs execute-command ... --command "node apps/api/dist/src/modules/billing/refund-cli.js check <workspace>"
 * and locally:
 *   npm run refund --workspace=@aegislease/api -- check <workspace>
 *
 *   check <workspace>                      payments, the guarantee decision and earlier refunds
 *   issue <workspace> --reason "..."       money-back guarantee: cancels the subscription, refunds the first 7 days
 *   issue <workspace> --goodwill --reason "..." [--payment <id>] [--cancel]
 *                                          refunds one payment (the newest by default) within Dodo's 30 days
 *   list                                   refunds still open, and expired ones that need a person
 *
 * `issue` only prints what it would do until --yes is added.
 */
import { resolveMasterKekFromEnv } from "../crypto/kms";

const USAGE = `Usage:
  refund-cli check <workspace-id-or-slug>
  refund-cli issue <workspace> --reason "<why>" [--yes]
  refund-cli issue <workspace> --goodwill --reason "<why>" [--payment <payment-id>] [--cancel] [--yes]
  refund-cli list`;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

const date = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 16).replace("T", " ") : "—");

async function main() {
  const args = process.argv.slice(2);
  const [command, workspace] = args;
  if (!command || (command !== "list" && !workspace)) {
    console.log(USAGE);
    process.exitCode = 1;
    return;
  }

  // Same order as the API: the KMS envelope is unwrapped before config loads.
  await resolveMasterKekFromEnv();
  const { prisma } = await import("../../config/prisma");
  const { redis } = await import("../../config/redis");
  const refunds = await import("./refund.service");
  const { formatAmount } = await import("./refund-policy");

  try {
    if (command === "list") {
      const rows = await refunds.listOpenRefunds();
      if (rows.length === 0) console.log("No open refunds.");
      for (const r of rows) {
        console.log(`${r.status.padEnd(9)} ${formatAmount(r.amount, r.currency).padEnd(14)} payment ${r.dodoPaymentId}  workspace ${r.organizationId ?? "(deleted)"}  ` +
          `deadline ${date(r.deadlineAt)}  attempts ${r.attempts}  next ${date(r.nextAttemptAt)}${r.lastError ? `\n          last error: ${r.lastError}` : ""}`);
      }
      return;
    }

    const state = await refunds.checkRefund(workspace!);
    const w = state.workspace;
    console.log(`Workspace ${w.name} (${w.slug}, ${w.id}) on ${w.planTier}, subscription ${w.subscriptionStatus}`);
    console.log(`Owners: ${w.owners.join(", ") || "none"}`);
    console.log("Payments:");
    if (state.payments.length === 0) console.log("  none");
    for (const p of state.payments) {
      console.log(`  ${p.paymentId}  ${date(p.createdAt)}  ${formatAmount(p.amount, p.currency)}${p.alreadyRefunded ? "  (refunded in Dodo)" : ""}  refundable until ${date(p.deadlineAt)}`);
    }
    if (state.refunds.length > 0) {
      console.log("Earlier refunds for this customer:");
      for (const r of state.refunds) console.log(`  ${r.status.padEnd(9)} ${r.dodoPaymentId}  ${formatAmount(r.amount, r.currency)}  ${r.guarantee ? "guarantee" : "goodwill"}  ${date(r.createdAt)}`);
    }
    console.log(`Guarantee: ${state.guarantee.eligible ? "yes" : "no"}. ${state.guarantee.reason}`);

    if (command === "check") return;
    if (command !== "issue") {
      console.log(USAGE);
      process.exitCode = 1;
      return;
    }

    const goodwill = args.includes("--goodwill");
    const reason = flag(args, "--reason") ?? "";
    const paymentId = flag(args, "--payment");
    const cancel = goodwill ? args.includes("--cancel") : true;
    const planned = goodwill
      ? `a goodwill refund of ${paymentId ?? "the newest payment not yet refunded"}`
      : `a money-back refund of ${state.guarantee.refundable.map((p) => `${p.paymentId} (${formatAmount(p.amount, p.currency)})`).join(", ") || "nothing"}`;
    console.log(`\nThis will ${cancel ? "cancel the subscription now, move the workspace to Spark, and request " : "request "}${planned}.`);
    if (!args.includes("--yes")) {
      console.log("Nothing changed. Add --yes to do it.");
      return;
    }

    const result = await refunds.issueRefund({ workspace: workspace!, reason, goodwill, paymentId, cancel, actor: "system:operator-refund" });
    console.log(result.cancelled ? "Subscription cancelled; the workspace is on Spark." : "Subscription unchanged.");
    for (const r of result.refunds) {
      console.log(`${r.status.padEnd(9)} ${formatAmount(r.amount, r.currency)} payment ${r.dodoPaymentId}${r.lastError ? `  (${r.lastError}; retried automatically until ${date(r.deadlineAt)})` : ""}`);
    }
    if (result.refunds.length === 0) console.log("No new refund was needed: those payments already have one.");
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
    await redis.quit().catch(() => undefined);
  }
}

void main();
