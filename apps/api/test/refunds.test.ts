import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const dodo = vi.hoisted(() => ({
  payments: [] as Array<{ payment_id: string; created_at: string; total_amount: number; currency: string; refund_status: null }>,
  retrieveSubscription: vi.fn(),
  updateSubscription: vi.fn(),
  createRefund: vi.fn(),
  retrieveRefund: vi.fn(),
}));
vi.mock("dodopayments", async (importOriginal) => {
  const { default: SDK } = await importOriginal<typeof import("dodopayments")>();
  return { default: class extends SDK {
    constructor(options: ConstructorParameters<typeof SDK>[0]) {
      super(options);
      this.payments.list = (async function* () { yield* dodo.payments; }) as never;
      this.subscriptions.retrieve = dodo.retrieveSubscription;
      this.subscriptions.update = dodo.updateSubscription;
      this.refunds.create = dodo.createRefund;
      this.refunds.retrieve = dodo.retrieveRefund;
      this.refunds.list = (async function* () { /* nothing made outside AegisLease */ }) as never;
    }
  } };
});

import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";
import { checkRefund, issueRefund, retryDueRefunds } from "../src/modules/billing/refund.service";

const app = createApp();
const SECRET = Buffer.from("fedcba9876543210fedcba9876543210", "utf8");
const DAY = 24 * 60 * 60 * 1000;
const orgs: string[] = [];
const users: string[] = [];

function sign(body: string, id: string) {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac("sha256", SECRET).update(`${id}.${ts}.${body}`, "utf8").digest("base64");
  return { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` };
}

async function paidWorkspace() {
  const suffix = crypto.randomBytes(5).toString("hex");
  const { body } = await request(app).post("/api/auth/register").send({
    email: `refund-${suffix}@example.test`, password: "RefundFixtureOnly42!", name: "Refund Owner", organizationName: `Refunds ${suffix}`,
  }).expect(201);
  orgs.push(body.organization.id);
  users.push(body.user.id);
  return prisma.organization.update({
    where: { id: body.organization.id },
    data: { planTier: "SHIELD", subscriptionStatus: "active", billingInterval: "monthly",
      dodoCustomerId: `cus_${suffix}`, dodoSubscriptionId: `sub_${suffix}` },
  });
}

beforeAll(() => {
  vi.stubEnv("DODO_PAYMENTS_API_KEY", "synthetic-fixture-only");
  vi.stubEnv("DODO_PAYMENTS_WEBHOOK_KEY", `whsec_${SECRET.toString("base64")}`);
});

beforeEach(() => {
  dodo.retrieveSubscription.mockReset().mockResolvedValue({ status: "active" });
  dodo.updateSubscription.mockReset().mockResolvedValue({});
  dodo.createRefund.mockReset();
  dodo.retrieveRefund.mockReset();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.billingRefund.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.auditLog.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await leaseReaperQueue.close();
  await redis.quit();
  await prisma.$disconnect();
});

describe("refunds", () => {
  it("cancels first, keeps retrying a refund Dodo refuses for balance, and settles it from the webhook", async () => {
    const org = await paidWorkspace();
    const now = new Date();
    const paymentId = `pay_${crypto.randomBytes(5).toString("hex")}`;
    dodo.payments = [{ payment_id: paymentId, created_at: new Date(now.getTime() - 2 * DAY).toISOString(), total_amount: 9900, currency: "USD", refund_status: null }];
    dodo.createRefund.mockRejectedValueOnce(new Error("Insufficient balance to process refund"));

    const result = await issueRefund({ workspace: org.slug, reason: "Not a fit for our team", actor: "system:operator-refund", now });
    expect(dodo.updateSubscription).toHaveBeenCalledWith(org.dodoSubscriptionId, expect.objectContaining({ status: "cancelled" }));
    expect(result.cancelled).toBe(true);
    expect(result.refunds).toHaveLength(1);
    expect(result.refunds[0]).toMatchObject({ status: "RETRYING", amount: 9900, guarantee: true, lastError: expect.stringMatching(/balance/) });
    expect(await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).toMatchObject({ planTier: "SPARK", subscriptionStatus: "cancelled" });

    // Not due yet, then due: Dodo accepts it this time.
    expect(await retryDueRefunds(new Date(now.getTime() + 10 * 60 * 1000))).toBe(0);
    dodo.createRefund.mockResolvedValueOnce({ refund_id: "ref_fixture_1", status: "pending" });
    expect(await retryDueRefunds(new Date(now.getTime() + 2 * 60 * 60 * 1000))).toBe(1);
    expect(await prisma.billingRefund.findUniqueOrThrow({ where: { dodoPaymentId: paymentId } })).toMatchObject({ status: "PENDING", dodoRefundId: "ref_fixture_1" });

    const body = JSON.stringify({ business_id: "fixture", type: "refund.succeeded", timestamp: new Date().toISOString(),
      data: { refund_id: "ref_fixture_1", payment_id: paymentId, status: "succeeded", customer: { customer_id: org.dodoCustomerId } } });
    await request(app).post("/api/webhooks/dodo").set("Content-Type", "application/json").set(sign(body, crypto.randomUUID())).send(body).expect(200);
    expect((await prisma.billingRefund.findUniqueOrThrow({ where: { dodoPaymentId: paymentId } })).status).toBe("SUCCEEDED");
    expect(await prisma.auditLog.count({ where: { organizationId: org.id, action: "BILLING_REFUND_UPDATED" } })).toBe(4);

    // Once per customer.
    expect((await checkRefund(org.id)).guarantee.eligible).toBe(false);
    await expect(issueRefund({ workspace: org.id, reason: "Asking again", actor: "system:operator-refund" })).rejects.toMatchObject({ code: "REFUND_NOT_ELIGIBLE" });
  });

  it("refuses the guarantee after 7 days without touching the subscription, and expires at Dodo's deadline", async () => {
    const org = await paidWorkspace();
    const now = new Date();
    const paymentId = `pay_${crypto.randomBytes(5).toString("hex")}`;
    dodo.payments = [{ payment_id: paymentId, created_at: new Date(now.getTime() - 10 * DAY).toISOString(), total_amount: 2900, currency: "USD", refund_status: null }];

    await expect(issueRefund({ workspace: org.id, reason: "Changed our mind", actor: "system:operator-refund", now })).rejects.toMatchObject({ code: "REFUND_NOT_ELIGIBLE" });
    expect(dodo.updateSubscription).not.toHaveBeenCalled();

    // A goodwill refund keeps the subscription unless asked.
    dodo.createRefund.mockRejectedValue(new Error("Insufficient balance"));
    const goodwill = await issueRefund({ workspace: org.id, reason: "Outage on our side", goodwill: true, actor: "system:operator-refund", now });
    expect(goodwill.cancelled).toBe(false);
    expect(goodwill.refunds[0]).toMatchObject({ status: "RETRYING", guarantee: false });

    // The payment was 10 days ago, so Dodo's window closes in 20 days; 4 days before that a person is emailed.
    await retryDueRefunds(new Date(now.getTime() + 16 * DAY));
    expect((await prisma.billingRefund.findUniqueOrThrow({ where: { dodoPaymentId: paymentId } })).escalatedAt).not.toBeNull();
    await retryDueRefunds(new Date(now.getTime() + 21 * DAY));
    expect((await prisma.billingRefund.findUniqueOrThrow({ where: { dodoPaymentId: paymentId } })).status).toBe("EXPIRED");
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).planTier).toBe("SHIELD");
  });
});
