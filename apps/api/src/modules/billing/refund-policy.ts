/**
 * The refund rules, as pure functions so they can be checked without Dodo or a database.
 * The published policy is apps/web/src/app/refund/page.tsx; keep the two in step.
 */

import { REFUND_GUARANTEE_DAYS } from "@aegislease/shared";

export { REFUND_GUARANTEE_DAYS };

const DAY_MS = 24 * 60 * 60 * 1000;
/** Dodo refuses every refund this many days after the payment. */
export const DODO_REFUND_WINDOW_DAYS = 30;
/** Email the operator this long before Dodo's window closes on a refund that hasn't gone through. */
export const ESCALATE_BEFORE_DEADLINE_DAYS = 5;

export interface PaidPayment {
  paymentId: string;
  createdAt: Date;
  /** Smallest currency unit. */
  amount: number;
  currency: string;
}

export interface GuaranteeDecision {
  eligible: boolean;
  /** Why, in words support can repeat to the customer. */
  reason: string;
  firstPaymentAt: Date | null;
  windowEndsAt: Date | null;
  /** The payments the guarantee returns: everything paid in the window not yet refunded. */
  refundable: PaidPayment[];
}

const day = (d: Date) => d.toISOString().slice(0, 10);

export function refundDeadline(paymentAt: Date): Date {
  return new Date(paymentAt.getTime() + DODO_REFUND_WINDOW_DAYS * DAY_MS);
}

/**
 * The guarantee covers the customer's first payment and anything else paid in the
 * following 7 days (an upgrade, say). It is measured from the first payment the
 * customer ever made, so a new subscription later doesn't start a new window.
 */
export function guaranteeDecision(input: {
  /** Every succeeded payment of the customer. */
  payments: PaidPayment[];
  /** Payments already refunded, by us or in the Dodo dashboard. */
  refundedPaymentIds: Set<string>;
  /** The customer already had a guarantee refund, on this workspace or another one they own. */
  priorGuarantee: boolean;
  now: Date;
}): GuaranteeDecision {
  const payments = [...input.payments].filter((p) => p.amount > 0).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const first = payments[0];
  if (!first) {
    return { eligible: false, reason: "There is no completed payment on record for this customer.", firstPaymentAt: null, windowEndsAt: null, refundable: [] };
  }
  const windowEndsAt = new Date(first.createdAt.getTime() + REFUND_GUARANTEE_DAYS * DAY_MS);
  const base = { firstPaymentAt: first.createdAt, windowEndsAt };
  if (input.priorGuarantee) {
    return { ...base, eligible: false, refundable: [],
      reason: "This customer already had a money-back refund. The guarantee applies once per customer." };
  }
  if (input.now > windowEndsAt) {
    return { ...base, eligible: false, refundable: [],
      reason: `The ${REFUND_GUARANTEE_DAYS}-day guarantee ended on ${day(windowEndsAt)}. A refund now is a goodwill decision.` };
  }
  const refundable = payments.filter((p) => p.createdAt <= windowEndsAt && !input.refundedPaymentIds.has(p.paymentId));
  if (refundable.length === 0) {
    return { ...base, eligible: false, refundable, reason: "Everything paid in the guarantee window has already been refunded." };
  }
  return { ...base, eligible: true, refundable, reason: `Inside the ${REFUND_GUARANTEE_DAYS}-day guarantee, which ends on ${day(windowEndsAt)}.` };
}

/** Backs off 1, 3 and 6 hours, then every 12 hours, never past Dodo's deadline. */
export function nextRetryAt(attempts: number, now: Date, deadline: Date): Date {
  const hours = attempts <= 1 ? 1 : attempts === 2 ? 3 : attempts === 3 ? 6 : 12;
  return new Date(Math.min(now.getTime() + hours * 60 * 60 * 1000, deadline.getTime()));
}

export function shouldEscalate(deadline: Date, now: Date): boolean {
  return deadline.getTime() - now.getTime() <= ESCALATE_BEFORE_DEADLINE_DAYS * DAY_MS;
}

export function formatAmount(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency}`;
}
