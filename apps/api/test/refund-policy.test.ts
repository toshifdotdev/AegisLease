import { describe, expect, it } from "vitest";
import { guaranteeDecision, nextRetryAt, refundDeadline, shouldEscalate } from "../src/modules/billing/refund-policy";

const DAY = 24 * 60 * 60 * 1000;
const t0 = new Date("2027-01-01T00:00:00Z");
const at = (days: number) => new Date(t0.getTime() + days * DAY);
const pay = (id: string, days: number, amount = 2900) => ({ paymentId: id, createdAt: at(days), amount, currency: "USD" });

describe("refund rules", () => {
  it("returns everything paid in the first 7 days, once per customer", () => {
    const payments = [pay("upgrade", 3, 7000), pay("first", 0), pay("renewal", 31)];
    const inside = guaranteeDecision({ payments, refundedPaymentIds: new Set(), priorGuarantee: false, now: at(6) });
    expect(inside.eligible).toBe(true);
    expect(inside.refundable.map((p) => p.paymentId)).toEqual(["first", "upgrade"]);
    expect(inside.windowEndsAt).toEqual(at(7));

    expect(guaranteeDecision({ payments, refundedPaymentIds: new Set(), priorGuarantee: true, now: at(6) }).eligible).toBe(false);
    expect(guaranteeDecision({ payments, refundedPaymentIds: new Set(), priorGuarantee: false, now: at(7.5) }).reason).toMatch(/ended on 2027-01-08/);
    expect(guaranteeDecision({ payments, refundedPaymentIds: new Set(["first", "upgrade"]), priorGuarantee: false, now: at(6) }).eligible).toBe(false);
    expect(guaranteeDecision({ payments: [], refundedPaymentIds: new Set(), priorGuarantee: false, now: at(1) }).eligible).toBe(false);
  });

  it("measures the window from the customer's first payment, not a later subscription", () => {
    const decision = guaranteeDecision({ payments: [pay("old", 0), pay("new-subscription", 60)], refundedPaymentIds: new Set(), priorGuarantee: false, now: at(61) });
    expect(decision.eligible).toBe(false);
  });

  it("retries with backoff inside Dodo's 30 days and escalates 5 days before the end", () => {
    const deadline = refundDeadline(t0);
    expect(deadline).toEqual(at(30));
    expect(nextRetryAt(1, t0, deadline).getTime() - t0.getTime()).toBe(60 * 60 * 1000);
    expect(nextRetryAt(9, t0, deadline).getTime() - t0.getTime()).toBe(12 * 60 * 60 * 1000);
    expect(nextRetryAt(9, at(29.9), deadline)).toEqual(deadline);
    expect(shouldEscalate(deadline, at(24))).toBe(false);
    expect(shouldEscalate(deadline, at(25))).toBe(true);
  });
});
