import type DodoPayments from "dodopayments";
import type { BillingRefund, Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import { sendBillingOperatorEmail, sendRefundRequestedEmail } from "../email/email.service";
import { createDodoClient, readBillingConfig } from "./billing.service";
import {
  formatAmount,
  guaranteeDecision,
  nextRetryAt,
  refundDeadline,
  shouldEscalate,
  type GuaranteeDecision,
  type PaidPayment,
} from "./refund-policy";

/**
 * Refunds and the cancellations that go with them, run by the operator from
 * refund-cli.ts. Not an API route: paying money out is not a workspace permission.
 *
 * Dodo pays refunds from the merchant balance and refuses them while the balance is too
 * low, which is common early on: a first payment adds less to the balance than a full
 * refund takes back, because tax and fees are deducted first. So every refund is a row
 * here, retried with backoff until Dodo accepts it, and a person is emailed before
 * Dodo's 30-day window closes. Dodo's webhooks and a slow poll settle the final status.
 */

const OPEN: BillingRefund["status"][] = ["REQUESTED", "RETRYING", "PENDING"];
/** How long one attempt owns a row before another replica may take it. */
const CLAIM_MS = 10 * 60 * 1000;
/** How often an accepted refund is polled in case its webhook was missed. */
const POLL_PENDING_MS = 12 * 60 * 60 * 1000;

function dodo(): DodoPayments {
  const cfg = readBillingConfig();
  if (!cfg.apiKey) {
    throw new HttpError(503, "Dodo Payments is not configured on this deployment.", "BILLING_NOT_CONFIGURED");
  }
  return createDodoClient(cfg);
}

function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 300);
}

async function findWorkspace(idOrSlug: string) {
  const org = await prisma.organization.findFirst({
    where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
    include: { members: { where: { role: "OWNER" }, select: { userId: true, user: { select: { email: true } } } } },
  });
  if (!org) throw new HttpError(404, `No workspace has the ID or slug "${idOrSlug}".`, "NOT_FOUND");
  return org;
}

type Workspace = Awaited<ReturnType<typeof findWorkspace>>;

async function succeededPayments(client: DodoPayments, customerId: string) {
  const out: Array<PaidPayment & { alreadyRefunded: boolean }> = [];
  for await (const p of client.payments.list({ customer_id: customerId, status: "succeeded" })) {
    out.push({
      paymentId: p.payment_id,
      createdAt: new Date(p.created_at),
      amount: p.total_amount,
      currency: p.currency,
      alreadyRefunded: Boolean(p.refund_status),
    });
    if (out.length >= 200) break;
  }
  return out.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

export interface RefundCheck {
  workspace: { id: string; name: string; slug: string; planTier: string; subscriptionStatus: string; owners: string[] };
  payments: Array<PaidPayment & { alreadyRefunded: boolean; deadlineAt: Date }>;
  guarantee: GuaranteeDecision;
  refunds: BillingRefund[];
}

/** Everything needed to decide a refund, without moving money. */
export async function checkRefund(idOrSlug: string, now = new Date()): Promise<RefundCheck> {
  const org = await findWorkspace(idOrSlug);
  return check(dodo(), org, now);
}

async function check(client: DodoPayments, org: Workspace, now: Date): Promise<RefundCheck> {
  const ownerIds = org.members.map((m) => m.userId);
  const payments = org.dodoCustomerId ? await succeededPayments(client, org.dodoCustomerId) : [];
  // Once per customer: the same Dodo customer, or anyone who owns this workspace.
  const refunds = await prisma.billingRefund.findMany({
    where: { OR: [
      { organizationId: org.id },
      ...(org.dodoCustomerId ? [{ dodoCustomerId: org.dodoCustomerId }] : []),
      ...(ownerIds.length ? [{ ownerUserIds: { hasSome: ownerIds } }] : []),
    ] },
    orderBy: { createdAt: "asc" },
  });
  const refundedPaymentIds = new Set([
    ...refunds.filter((r) => r.status !== "EXPIRED").map((r) => r.dodoPaymentId),
    ...payments.filter((p) => p.alreadyRefunded).map((p) => p.paymentId),
  ]);
  return {
    workspace: {
      id: org.id, name: org.name, slug: org.slug, planTier: org.planTier, subscriptionStatus: org.subscriptionStatus,
      owners: org.members.map((m) => m.user.email),
    },
    payments: payments.map((p) => ({ ...p, deadlineAt: refundDeadline(p.createdAt) })),
    guarantee: guaranteeDecision({
      payments,
      refundedPaymentIds,
      priorGuarantee: refunds.some((r) => r.guarantee && r.status !== "EXPIRED"),
      now,
    }),
    refunds,
  };
}

export interface IssueRefundInput {
  workspace: string;
  reason: string;
  /** Outside the guarantee: an operator's decision, for our errors, outages or double charges. */
  goodwill?: boolean;
  /** Goodwill only: which payment. Defaults to the newest one not yet refunded. */
  paymentId?: string;
  /** Goodwill only: also end the subscription now. The guarantee always does. */
  cancel?: boolean;
  actor: string;
  now?: Date;
}

export interface IssueRefundResult {
  cancelled: boolean;
  refunds: BillingRefund[];
}

/**
 * Ends the subscription (for the guarantee, or when asked), then records and sends one
 * refund per payment. The cancellation comes first and must succeed: a customer who is
 * owed money must not be charged again while the refund waits for Dodo's balance.
 */
export async function issueRefund(input: IssueRefundInput): Promise<IssueRefundResult> {
  const now = input.now ?? new Date();
  const reason = input.reason.trim();
  if (reason.length < 5) throw new HttpError(400, "Give a reason of at least 5 characters; Dodo records it.", "VALIDATION_ERROR");
  const client = dodo();
  const org = await findWorkspace(input.workspace);
  const state = await check(client, org, now);

  let payments: PaidPayment[];
  if (!input.goodwill) {
    if (!state.guarantee.eligible) throw new HttpError(409, state.guarantee.reason, "REFUND_NOT_ELIGIBLE");
    payments = state.guarantee.refundable;
  } else {
    const refunded = new Set(state.refunds.filter((r) => r.status !== "EXPIRED").map((r) => r.dodoPaymentId));
    const open = state.payments.filter((p) => !p.alreadyRefunded && !refunded.has(p.paymentId));
    const chosen = input.paymentId ? open.find((p) => p.paymentId === input.paymentId) : open[open.length - 1];
    if (!chosen) {
      throw new HttpError(409, input.paymentId
        ? `Payment ${input.paymentId} isn't a refundable payment of this workspace.`
        : "This workspace has no payment left to refund.", "REFUND_NOT_ELIGIBLE");
    }
    if (chosen.deadlineAt <= now) {
      throw new HttpError(409, `Dodo allows refunds for 30 days; payment ${chosen.paymentId} was made on ${chosen.createdAt.toISOString().slice(0, 10)}.`, "REFUND_NOT_ELIGIBLE");
    }
    payments = [chosen];
  }

  const cancel = !input.goodwill || input.cancel === true;
  let cancelled = false;
  if (cancel && org.dodoSubscriptionId) {
    cancelled = await cancelSubscription(client, org, input.actor, input.goodwill ? "goodwill refund" : "money-back guarantee", now);
  }

  const created: BillingRefund[] = [];
  for (const payment of payments) {
    const row = await prisma.$transaction(async (tx) => {
      const existing = await tx.billingRefund.findUnique({ where: { dodoPaymentId: payment.paymentId } });
      if (existing && existing.status !== "EXPIRED") return null;
      const data = {
        organizationId: org.id,
        ownerUserIds: org.members.map((m) => m.userId),
        dodoCustomerId: org.dodoCustomerId,
        amount: payment.amount,
        currency: payment.currency,
        guarantee: !input.goodwill,
        reason,
        status: "REQUESTED" as const,
        attempts: 0,
        lastError: null,
        nextAttemptAt: now,
        deadlineAt: refundDeadline(payment.createdAt),
        escalatedAt: null,
        requestedBy: input.actor,
      };
      const saved = existing
        ? await tx.billingRefund.update({ where: { id: existing.id }, data })
        : await tx.billingRefund.create({ data: { ...data, dodoPaymentId: payment.paymentId } });
      await auditRefund(tx, saved, "requested", input.actor);
      return saved;
    });
    if (row) created.push(row);
  }

  const results: BillingRefund[] = [];
  for (const row of created) results.push(await attemptRefund(client, row.id, now));

  if (created.length > 0) {
    const total = created.reduce((sum, r) => sum + r.amount, 0);
    for (const owner of org.members) {
      sendRefundRequestedEmail(owner.user.email, org.name, formatAmount(total, created[0]!.currency), cancelled);
    }
  }
  return { cancelled, refunds: results };
}

async function cancelSubscription(client: DodoPayments, org: Workspace, actor: string, why: string, now: Date): Promise<boolean> {
  const subscriptionId = org.dodoSubscriptionId!;
  const subscription = await client.subscriptions.retrieve(subscriptionId).catch((err) => {
    throw new HttpError(502, `Dodo couldn't read subscription ${subscriptionId}: ${errorText(err)}. Nothing was refunded.`, "BILLING_UPSTREAM_ERROR");
  });
  if (!["cancelled", "expired", "failed"].includes(subscription.status)) {
    await client.subscriptions.update(subscriptionId, {
      status: "cancelled",
      cancel_reason: "cancelled_by_merchant",
      cancellation_comment: `Refunded: ${why}`,
    }).catch((err) => {
      throw new HttpError(502, `Dodo didn't cancel subscription ${subscriptionId}: ${errorText(err)}. Nothing was refunded; run the command again.`, "BILLING_UPSTREAM_ERROR");
    });
  }
  // Drop to Spark now instead of waiting for the webhook. Marking the event time means
  // an older renewal delivered late can't put the paid plan back.
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${org.id} FOR UPDATE`;
    const current = await tx.organization.findUniqueOrThrow({ where: { id: org.id } });
    if (current.planTier === "SPARK" && current.subscriptionStatus === "cancelled") return;
    await tx.organization.update({
      where: { id: org.id },
      data: { planTier: "SPARK", subscriptionStatus: "cancelled", billingInterval: null, billingLastEventAt: now },
    });
    await recordAuditEvent({
      organizationId: org.id,
      actor,
      action: "BILLING_SUBSCRIPTION_UPDATED",
      targetId: subscriptionId,
      metadata: { eventType: "cancelled_for_refund", previousTier: current.planTier, newTier: "SPARK", subscriptionStatus: "cancelled", billingInterval: null },
    }, tx);
  });
  return true;
}

async function auditRefund(tx: Prisma.TransactionClient, row: BillingRefund, status: string, actor: string, extra: Record<string, unknown> = {}) {
  if (!row.organizationId) return;
  await recordAuditEvent({
    organizationId: row.organizationId,
    actor,
    action: "BILLING_REFUND_UPDATED",
    targetId: row.dodoPaymentId,
    metadata: { status, amount: row.amount, currency: row.currency, guarantee: row.guarantee, refundId: row.dodoRefundId, ...extra },
  }, tx);
}

async function settle(id: string, data: Prisma.BillingRefundUpdateInput, status: string, extra: Record<string, unknown> = {}) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.billingRefund.update({ where: { id }, data });
    await auditRefund(tx, row, status, "system:dodo-payments", extra);
    return row;
  });
}

/** One try at getting a refund accepted, or its status read. Safe on several replicas. */
async function attemptRefund(client: DodoPayments, id: string, now: Date): Promise<BillingRefund> {
  const claim = await prisma.billingRefund.updateMany({
    where: { id, status: { in: OPEN }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    data: { nextAttemptAt: new Date(now.getTime() + CLAIM_MS), attempts: { increment: 1 } },
  });
  const row = await prisma.billingRefund.findUniqueOrThrow({ where: { id } });
  if (claim.count === 0) return row;

  try {
    // Accepted earlier: read where it got to.
    if (row.dodoRefundId) {
      const refund = await client.refunds.retrieve(row.dodoRefundId);
      return await applyDodoStatus(row, refund.refund_id, refund.status, now);
    }
    // A crash after Dodo accepted but before we saved it would leave a refund we don't
    // know about. Adopt it rather than asking twice.
    if (row.dodoCustomerId) {
      for await (const refund of client.refunds.list({ customer_id: row.dodoCustomerId })) {
        if (refund.payment_id === row.dodoPaymentId && refund.status !== "failed") {
          return await applyDodoStatus(row, refund.refund_id, refund.status, now);
        }
      }
    }
    const refund = await client.refunds.create({
      payment_id: row.dodoPaymentId,
      reason: row.reason.slice(0, 3000),
      metadata: { aegis_refund_id: row.id, ...(row.organizationId ? { organization_id: row.organizationId } : {}) },
    });
    return await applyDodoStatus(row, refund.refund_id, refund.status, now);
  } catch (err) {
    return refused(row, errorText(err), now);
  }
}

async function applyDodoStatus(row: BillingRefund, refundId: string, status: string, now: Date): Promise<BillingRefund> {
  if (status === "succeeded") {
    return settle(row.id, { dodoRefundId: refundId, status: "SUCCEEDED", nextAttemptAt: null, lastError: null }, "succeeded");
  }
  if (status === "failed") return refused({ ...row, dodoRefundId: null }, "Dodo reported the refund as failed.", now, refundId);
  if (row.status === "PENDING" && row.dodoRefundId === refundId) {
    return prisma.billingRefund.update({ where: { id: row.id }, data: { nextAttemptAt: new Date(now.getTime() + POLL_PENDING_MS) } });
  }
  return settle(row.id, { dodoRefundId: refundId, status: "PENDING", nextAttemptAt: new Date(now.getTime() + POLL_PENDING_MS), lastError: null }, "pending");
}

/** Dodo said no. Retry until its window closes, and tell a person in time to step in. */
async function refused(row: BillingRefund, message: string, now: Date, failedRefundId?: string): Promise<BillingRefund> {
  const label = `${formatAmount(row.amount, row.currency)} for payment ${row.dodoPaymentId}`;
  if (now >= row.deadlineAt) {
    const expired = await settle(row.id, { status: "EXPIRED", dodoRefundId: null, nextAttemptAt: null, lastError: message }, "expired", { error: message });
    sendBillingOperatorEmail("A refund can no longer be made through Dodo", [
      `The refund of ${label} never went through, and Dodo's 30-day refund window closed on ${row.deadlineAt.toISOString().slice(0, 10)}.`,
      `Last error: ${message}`,
      "Email support@dodopayments.com from the address registered with Dodo, quote the payment ID, and agree how to return the money. Then tell the customer.",
    ]);
    return expired;
  }
  const first = row.status !== "RETRYING";
  const escalate = !row.escalatedAt && shouldEscalate(row.deadlineAt, now);
  const updated = await settle(row.id, {
    status: "RETRYING",
    dodoRefundId: null,
    lastError: message,
    nextAttemptAt: nextRetryAt(row.attempts, now, row.deadlineAt),
    ...(escalate ? { escalatedAt: now } : {}),
  }, "retrying", { error: message, ...(failedRefundId ? { failedRefundId } : {}) });
  if (first || escalate) {
    sendBillingOperatorEmail(escalate ? "A refund is about to miss Dodo's deadline" : "Dodo refused a refund; retrying", [
      `Dodo did not accept the refund of ${label}: ${message}`,
      "A common cause is a balance too low to cover it. AegisLease retries automatically after 1, 3 and 6 hours, then every 12 hours.",
      `Dodo refuses refunds of this payment after ${row.deadlineAt.toISOString().slice(0, 10)}. If it still fails, email support@dodopayments.com from the address registered with Dodo and quote the payment ID.`,
      "Check progress with: refund-cli list",
    ]);
  }
  return updated;
}

/** Retries refunds that are due, polls accepted ones and expires stale ones. Runs after each reaper sweep. */
export async function retryDueRefunds(now = new Date(), max = 5): Promise<number> {
  if (!readBillingConfig().apiKey) return 0;
  const due = await prisma.billingRefund.findMany({
    where: { status: { in: OPEN }, nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: "asc" },
    take: max,
    select: { id: true },
  });
  if (due.length === 0) return 0;
  const client = dodo();
  for (const { id } of due) {
    await attemptRefund(client, id, now).catch((err) => console.error("Refund retry failed; will retry", id, errorText(err)));
  }
  return due.length;
}

export function listOpenRefunds() {
  return prisma.billingRefund.findMany({
    where: { status: { in: [...OPEN, "EXPIRED"] } },
    orderBy: { deadlineAt: "asc" },
    take: 100,
  });
}

type Tx = Prisma.TransactionClient;

/**
 * refund.* and dispute.* webhooks, inside the webhook's own transaction after its
 * duplicate check. They carry no subscription, so they skip the plan logic.
 */
export async function applyRefundOrDisputeWebhook(tx: Tx, type: string, data: Record<string, unknown>, customerId: string | undefined, webhookId: string) {
  const paymentId = typeof data.payment_id === "string" ? data.payment_id : undefined;
  if (type.startsWith("refund.")) {
    const refundId = typeof data.refund_id === "string" ? data.refund_id : undefined;
    const row = await tx.billingRefund.findFirst({
      where: { OR: [...(refundId ? [{ dodoRefundId: refundId }] : []), ...(paymentId ? [{ dodoPaymentId: paymentId }] : [])] },
    });
    if (!row) {
      // Made in the Dodo dashboard. Record it on the workspace so the log is complete.
      const org = customerId ? await tx.organization.findUnique({ where: { dodoCustomerId: customerId } }) : null;
      if (org) {
        await recordAuditEvent({ organizationId: org.id, actor: "system:dodo-payments", action: "BILLING_REFUND_UPDATED", targetId: paymentId ?? null,
          metadata: { status: type === "refund.succeeded" ? "succeeded" : "failed", amount: data.amount ?? null, currency: data.currency ?? null, refundId: refundId ?? null, webhookId, madeInDodo: true } }, tx);
      }
      return { received: true, eventType: type, matchedRefund: false };
    }
    if (row.status === "SUCCEEDED") return { received: true, eventType: type, ignored: "already_succeeded" };
    if (type === "refund.succeeded") {
      const done = await tx.billingRefund.update({ where: { id: row.id }, data: { status: "SUCCEEDED", dodoRefundId: refundId ?? row.dodoRefundId, nextAttemptAt: null, lastError: null } });
      await auditRefund(tx, done, "succeeded", "system:dodo-payments", { webhookId });
    } else if (type === "refund.failed" && row.status !== "EXPIRED") {
      // Retried by the next sweep, which also handles the deadline and the operator email.
      const failed = await tx.billingRefund.update({ where: { id: row.id }, data: { status: "RETRYING", dodoRefundId: null, lastError: "Dodo reported the refund as failed.", nextAttemptAt: new Date() } });
      await auditRefund(tx, failed, "retrying", "system:dodo-payments", { webhookId, failedRefundId: refundId ?? null });
    }
    return { received: true, eventType: type, matchedRefund: true };
  }

  // dispute.*: a chargeback. Dodo takes the amount and a fee from the balance when it opens.
  const status = typeof data.dispute_status === "string" ? data.dispute_status : type.replace(".", "_");
  const org = customerId ? await tx.organization.findUnique({ where: { dodoCustomerId: customerId } }) : null;
  if (org) {
    await recordAuditEvent({ organizationId: org.id, actor: "system:dodo-payments", action: "BILLING_DISPUTE_UPDATED", targetId: paymentId ?? null,
      metadata: { status, disputeId: data.dispute_id ?? null, amount: data.amount ?? null, currency: data.currency ?? null, webhookId } }, tx);
  }
  if (type === "dispute.opened" || type === "dispute.lost") {
    sendBillingOperatorEmail(type === "dispute.opened" ? "A customer opened a card dispute" : "A card dispute was lost", [
      `Dispute ${String(data.dispute_id ?? "")} on payment ${paymentId ?? "unknown"}, ${String(data.amount ?? "")} ${String(data.currency ?? "")}.`,
      org ? `Workspace: ${org.name} (${org.id}).` : "No workspace matched this customer.",
      type === "dispute.opened"
        ? "Answer it in the Dodo dashboard before its deadline. Disputes and refunds above 0.5% of orders a month put the Dodo account at risk."
        : "The amount and Dodo's dispute fee have been taken from the balance.",
    ]);
  }
  return { received: true, eventType: type, matchedOrganization: Boolean(org) };
}
