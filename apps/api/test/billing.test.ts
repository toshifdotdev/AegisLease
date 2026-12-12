import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const checkout = vi.hoisted(() => vi.fn());
vi.mock("dodopayments", async (importOriginal) => {
  const { default: SDK } = await importOriginal<typeof import("dodopayments")>();
  return { default: class extends SDK {
    constructor(options: ConstructorParameters<typeof SDK>[0]) {
      super(options);
      this.checkoutSessions.create = checkout;
    }
  } };
});

const app = createApp();

// Valid Standard Webhooks secret: `whsec_` + base64-encoded 32 random bytes
const TEST_RAW_SECRET = Buffer.from("0123456789abcdef0123456789abcdef", "utf8");
const TEST_WEBHOOK_KEY = `whsec_${TEST_RAW_SECRET.toString("base64")}`;

function signStandardWebhook(rawBody: string, webhookId: string, timestampSec?: number) {
  const ts = String(timestampSec ?? Math.floor(Date.now() / 1000));
  const signedContent = `${webhookId}.${ts}.${rawBody}`;
  const sig = crypto
    .createHmac("sha256", TEST_RAW_SECRET)
    .update(signedContent, "utf8")
    .digest("base64");

  return {
    "webhook-id": webhookId,
    "webhook-timestamp": ts,
    "webhook-signature": `v1,${sig}`,
  };
}

describe("Dodo Payments SaaS Billing & Signed Webhook Reconciliation", () => {
  let accessToken = "";
  let orgId = "";
  const prevWebhookKey = process.env.DODO_PAYMENTS_WEBHOOK_KEY;
  const prevApiKey = process.env.DODO_PAYMENTS_API_KEY;
  const prevShieldAnnual = process.env.DODO_PRODUCT_SHIELD_ANNUAL;

  beforeAll(async () => {
    process.env.DODO_PAYMENTS_WEBHOOK_KEY = TEST_WEBHOOK_KEY;
    process.env.DODO_PAYMENTS_API_KEY = "";
    process.env.DODO_PRODUCT_SHIELD_ANNUAL = "pdt_shield_annual_test";

    const unique = crypto.randomBytes(6).toString("hex");
    const reg = await request(app)
      .post("/api/auth/register")
      .send({
        email: `billing-${unique}@aegislease.dev`,
        password: "BillingTestPassword!99",
        name: "Billing Owner",
        organizationName: `Billing Org ${unique}`,
      })
      .expect(201);

    accessToken = reg.body.accessToken;
    orgId = reg.body.organization.id;
  });

  afterAll(async () => {
    if (prevWebhookKey === undefined) delete process.env.DODO_PAYMENTS_WEBHOOK_KEY;
    else process.env.DODO_PAYMENTS_WEBHOOK_KEY = prevWebhookKey;

    if (prevApiKey === undefined) delete process.env.DODO_PAYMENTS_API_KEY;
    else process.env.DODO_PAYMENTS_API_KEY = prevApiKey;

    if (prevShieldAnnual === undefined) delete process.env.DODO_PRODUCT_SHIELD_ANNUAL;
    else process.env.DODO_PRODUCT_SHIELD_ANNUAL = prevShieldAnnual;

    if (orgId) {
      await prisma.organization.deleteMany({ where: { id: orgId } });
    }
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("returns current SPARK billing summary, live resource usage, and pricing catalog", async () => {
    const res = await request(app)
      .get(`/api/orgs/${orgId}/billing`)
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body.planTier).toBe("SPARK");
    expect(res.body.subscriptionStatus).toBe("free");
    expect(res.body.quotas.maxSeats).toBe(1);
    expect(res.body.allQuotas.WARD.maxSeats).toBe(5);
    expect(res.body.pricing.WARD.annualMonthlyEquivalentUsd).toBe(19);
    expect(res.body.pricing.SHIELD.monthlyUsd).toBe(69);
    expect(res.body.pricing.SHIELD.annualMonthlyEquivalentUsd).toBe(59);
    expect(res.body.usage.seatsUsed).toBe(1);
    expect(res.body.hasCustomerPortal).toBe(false);
  });

  it("answers 503 BILLING_NOT_CONFIGURED cleanly when DODO_PAYMENTS_API_KEY is unset", async () => {
    const res = await request(app)
      .post(`/api/orgs/${orgId}/billing/checkout`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ tier: "WARD", interval: "monthly" })
      .expect(503);

    expect(res.body.error).toBe("BILLING_NOT_CONFIGURED");
  });

  it("rejects forged Dodo webhook signatures with 401 INVALID_WEBHOOK_SIGNATURE", async () => {
    const body = JSON.stringify({
      business_id: "bus_test",
      type: "subscription.active",
      timestamp: new Date().toISOString(),
      data: {
        subscription_id: "sub_forged_1",
        metadata: { organization_id: orgId, target_tier: "CITADEL" },
      },
    });

    const res = await request(app)
      .post("/api/webhooks/dodo")
      .set("Content-Type", "application/json")
      .set("webhook-id", "msg_forged_1")
      .set("webhook-timestamp", String(Math.floor(Date.now() / 1000)))
      .set("webhook-signature", "v1,dGhpcyBpcyBub3QgYSB2YWxpZCBzaWduYXR1cmU=")
      .send(body)
      .expect(401);

    expect(res.body.error).toBe("INVALID_WEBHOOK_SIGNATURE");

    const unchanged = await prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
    });
    expect(unchanged.planTier).toBe("SPARK");
  });

  it("verifies valid Standard Webhooks signature, upgrades workspace to SHIELD, deduplicates replays, and chains SHA-256 audit log", async () => {
    const webhookId = `msg_live_${crypto.randomBytes(6).toString("hex")}`;
    const nextPeriod = new Date(Date.now() + 365 * 86400 * 1000).toISOString();
    const rawPayload = JSON.stringify({
      business_id: "bus_aegis_test",
      type: "subscription.active",
      timestamp: new Date().toISOString(),
      data: {
        payload_type: "Subscription",
        subscription_id: `sub_${crypto.randomBytes(6).toString("hex")}`,
        product_id: "pdt_shield_annual_test",
        next_billing_date: nextPeriod,
        customer: {
          customer_id: `cus_${crypto.randomBytes(6).toString("hex")}`,
          email: "billing@aegislease.dev",
        },
        metadata: {
          organization_id: orgId,
          target_tier: "SHIELD",
          billing_interval: "annual",
        },
      },
    });

    const headers = signStandardWebhook(rawPayload, webhookId);

    const first = await request(app)
      .post("/api/webhooks/dodo")
      .set("Content-Type", "application/json")
      .set(headers)
      .send(rawPayload)
      .expect(200);

    expect(first.body.received).toBe(true);
    expect(first.body.duplicate).toBe(false);
    expect(first.body.planTier).toBe("SHIELD");

    // Replay with the exact same webhook-id must be idempotent (duplicate: true)
    const replay = await request(app)
      .post("/api/webhooks/dodo")
      .set("Content-Type", "application/json")
      .set(headers)
      .send(rawPayload)
      .expect(200);

    expect(replay.body.duplicate).toBe(true);

    // Billing summary now reflects SHIELD quotas (15 seats, KEK rotation unlocked)
    const summary = await request(app)
      .get(`/api/orgs/${orgId}/billing`)
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);

    expect(summary.body.planTier).toBe("SHIELD");
    expect(summary.body.subscriptionStatus).toBe("active");
    expect(summary.body.billingInterval).toBe("annual");
    expect(summary.body.hasCustomerPortal).toBe(true);
    expect(summary.body.quotas.allowKekRotation).toBe(true);
    expect(summary.body.quotas.maxSeats).toBe(15);

    // Audit chain remains mathematically valid and contains BILLING_SUBSCRIPTION_UPDATED
    const verify = await request(app)
      .get(`/api/orgs/${orgId}/audit/verify`)
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    expect(verify.body.valid).toBe(true);
  });

  it("downgrades workspace back to SPARK cleanly on subscription.cancelled", async () => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    const webhookId = `msg_cancel_${crypto.randomBytes(6).toString("hex")}`;
    const rawPayload = JSON.stringify({
      business_id: "bus_aegis_test",
      type: "subscription.cancelled",
      timestamp: new Date().toISOString(),
      data: {
        payload_type: "Subscription",
        subscription_id: org.dodoSubscriptionId,
        customer: { customer_id: org.dodoCustomerId },
      },
    });

    const headers = signStandardWebhook(rawPayload, webhookId);
    const res = await request(app)
      .post("/api/webhooks/dodo")
      .set("Content-Type", "application/json")
      .set(headers)
      .send(rawPayload)
      .expect(200);

    expect(res.body.planTier).toBe("SPARK");
    expect(res.body.subscriptionStatus).toBe("cancelled");

    const earlier = new Date(Date.parse(JSON.parse(rawPayload).timestamp) - 60_000);
    const older = JSON.stringify({
      business_id: "bus_aegis_test", type: "subscription.active", timestamp: earlier.toISOString(),
      data: { subscription_id: org.dodoSubscriptionId, product_id: "pdt_shield_annual_test",
        customer: { customer_id: org.dodoCustomerId } },
    });
    const delayed = await request(app).post("/api/webhooks/dodo")
      .set("Content-Type", "application/json")
      .set(signStandardWebhook(older, `msg_delayed_${crypto.randomBytes(6).toString("hex")}`))
      .send(older).expect(200);
    expect(delayed.body.ignored).toBe("older_or_tied_event");
    const after = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    expect(after.planTier).toBe("SPARK");
  });

  it("reconciles a mocked checkout through renewal, dunning, downgrade and cancellation", async () => {
    const createWorkspace = () => request(app).post("/api/orgs").set("Authorization", `Bearer ${accessToken}`)
      .send({ name: "Synthetic Billing Lifecycle" });
    // The owner already has a free workspace, so a second free one would double the free limits.
    expect((await createWorkspace().expect(403)).body.error).toBe("PLAN_QUOTA_EXCEEDED");
    await prisma.organization.update({ where: { id: orgId }, data: { planTier: "WARD" } });
    const org = (await createWorkspace().expect(201)).body;
    vi.stubEnv("DODO_PAYMENTS_API_KEY", "synthetic-fixture-only");
    vi.stubEnv("DODO_PAYMENTS_ENVIRONMENT", "test_mode");
    vi.stubEnv("DODO_PRODUCT_WARD_MONTHLY", "pdt_ward_monthly_fixture");
    vi.stubEnv("APP_BASE_URL", "http://consumer.example.test/");
    checkout.mockReset();
    const guard = `Bearer ${accessToken}`;
    const getSummary = async () => (await request(app).get(`/api/orgs/${org.id}/billing`)
      .set("Authorization", guard).expect(200)).body;
    const identity = { subscription_id: "sub_lifecycle_fixture", customer: { customer_id: "cus_lifecycle_fixture" } };
    const plans = { shield: "pdt_shield_annual_test", ward: "pdt_ward_monthly_fixture" };
    const deliver = (type: string, offset: number, data: object = identity, id = crypto.randomUUID()) => {
      const body = JSON.stringify({ business_id: "fixture", type, timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, offset)), data });
      return request(app).post("/api/webhooks/dodo").set("Content-Type", "application/json")
        .set(signStandardWebhook(body, id)).send(body);
    };

    try {
      const createCheckout = () => request(app).post(`/api/orgs/${org.id}/billing/checkout`).set("Authorization", guard)
        .send({ tier: "SHIELD", interval: "annual" });
      checkout.mockRejectedValueOnce(new Error("synthetic upstream failure"));
      expect((await createCheckout().expect(502)).body.error).toBe("BILLING_UPSTREAM_ERROR");
      checkout.mockResolvedValueOnce({ session_id: "fixture-session", checkout_url: "https://provider.example.test/checkout" });
      expect((await createCheckout().expect(201)).body).toMatchObject({ sessionId: "fixture-session", tier: "SHIELD", interval: "annual" });
      expect(checkout).toHaveBeenLastCalledWith(expect.objectContaining({
        product_cart: [{ product_id: plans.shield, quantity: 1 }],
        customer: { email: expect.any(String), name: "Billing Owner" },
        metadata: expect.objectContaining({ organization_id: org.id, target_tier: "SHIELD", billing_interval: "annual" }),
        return_url: "http://consumer.example.test/dashboard/billing?checkout=return",
      }));
      expect((await getSummary()).planTier).toBe("SPARK");

      const activation = { ...identity, product_id: plans.shield, metadata: { organization_id: org.id, target_tier: "CITADEL" } };
      expect((await deliver("subscription.active", 1, activation).expect(200)).body.planTier).toBe("SHIELD");
      const renewedUntil = "2027-02-01T00:00:00.000Z";
      await deliver("subscription.renewed", 2, { ...identity, product_id: plans.shield, next_billing_date: renewedUntil }).expect(200);
      expect(await getSummary()).toMatchObject({ planTier: "SHIELD", subscriptionStatus: "active", billingInterval: "annual",
        currentPeriodEnd: renewedUntil, quotas: { allowKekRotation: true, maxSeats: 15 } });

      // A paying workspace can't start a second subscription; the webhook would ignore it after charging.
      const calls = checkout.mock.calls.length;
      const second = await request(app).post(`/api/orgs/${org.id}/billing/checkout`).set("Authorization", guard)
        .send({ tier: "CITADEL", interval: "monthly" }).expect(409);
      expect(second.body.error).toBe("SUBSCRIPTION_EXISTS");
      expect(checkout.mock.calls.length).toBe(calls);

      await deliver("payment.failed", 9).expect(200);
      expect((await getSummary()).subscriptionStatus).toBe("active");
      await deliver("subscription.on_hold", 3, { ...identity, product_id: plans.ward, next_billing_date: "2027-01-01" }).expect(200);
      expect(await getSummary()).toMatchObject({ planTier: "SHIELD", subscriptionStatus: "past_due", billingInterval: "annual",
        currentPeriodEnd: renewedUntil, quotas: { allowKekRotation: true, maxSeats: 15 } });
      const recovered = { subscription_id: identity.subscription_id, customer_id: identity.customer.customer_id, status: "recovered" };
      await deliver("dunning.recovered", 4, recovered).expect(200);
      expect(await getSummary()).toMatchObject({ planTier: "SHIELD", subscriptionStatus: "active", billingInterval: "annual",
        currentPeriodEnd: renewedUntil });

      const changedUntil = "2027-03-01T00:00:00.000Z";
      const planChange = { ...identity, product_id: plans.ward, next_billing_date: changedUntil };
      const changeId = crypto.randomUUID();
      const duplicate = await Promise.all([deliver("subscription.plan_changed", 6, planChange, changeId).expect(200),
        deliver("subscription.plan_changed", 6, planChange, changeId).expect(200)]);
      expect(duplicate.map(({ body }) => body.duplicate).sort()).toEqual([false, true]);
      await deliver("subscription.renewed", 5, { ...identity, product_id: plans.shield }).expect(200);
      expect(await getSummary()).toMatchObject({ planTier: "WARD", billingInterval: "monthly", currentPeriodEnd: changedUntil,
        quotas: { allowKekRotation: false, maxSeats: 5 } });
      expect(await prisma.auditLog.count({ where: { organizationId: org.id, action: "BILLING_SUBSCRIPTION_UPDATED" } })).toBe(5);

      await deliver("subscription.cancelled", 6).expect(200);
      await deliver("subscription.active", 6, activation).expect(200);
      await deliver("dunning.recovered", 7, recovered).expect(200);
      expect(await getSummary()).toMatchObject({ planTier: "SPARK", subscriptionStatus: "cancelled", billingInterval: null,
        quotas: { maxSeats: 1, allowScopedProxy: false } });
    } finally {
      vi.unstubAllEnvs();
      await prisma.organization.delete({ where: { id: org.id } });
    }
  });
});
