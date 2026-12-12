import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { processDodoWebhook } from "../src/modules/billing/billing.service";

const mock = vi.hoisted(() => ({
  unwrap: vi.fn(), transaction: vi.fn(), claim: vi.fn(), lock: vi.fn(),
  lookup: vi.fn(), reload: vi.fn(), update: vi.fn(), audit: vi.fn(),
}));
vi.mock("dodopayments", () => ({
  default: class { webhooks = { unwrap: mock.unwrap }; },
}));
vi.mock("../src/config/prisma", () => ({ prisma: { $transaction: mock.transaction } }));
vi.mock("../src/modules/audit/audit.service", () => ({ recordAuditEvent: mock.audit }));
vi.mock("../src/config/redis", () => ({ redis: {} }));

const org = {
  id: "workspace", planTier: "WARD", subscriptionStatus: "active", billingInterval: "monthly",
  dodoCustomerId: "customer", dodoSubscriptionId: "subscription",
  billingLastEventAt: new Date("2026-01-02T00:00:00Z"),
};
const headers = { "webhook-id": "fixture", "webhook-signature": "fixture", "webhook-timestamp": "fixture" };
const active = {
  type: "subscription.active", timestamp: "2026-01-03T00:00:00Z",
  data: { customer_id: "customer", subscription_id: "subscription", product_id: "ward-product",
    metadata: { organization_id: "workspace", target_tier: "CITADEL" } },
};
const deliver = () => processDodoWebhook(Buffer.from("{}"), headers);

describe("Billing entitlement decisions after provider signature verification", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("DODO_PAYMENTS_WEBHOOK_KEY", "fixture");
    vi.stubEnv("DODO_PRODUCT_WARD_MONTHLY", "ward-product");
    mock.transaction.mockImplementation(async (fn) => fn({
      billingWebhookEvent: { createMany: mock.claim }, $queryRaw: mock.lock,
      organization: { findUnique: mock.lookup, findUniqueOrThrow: mock.reload, update: mock.update },
    }));
    mock.claim.mockResolvedValue({ count: 1 });
    mock.lookup.mockResolvedValue(org);
    mock.reload.mockResolvedValue(org);
    mock.unwrap.mockReturnValue(active);
  });
  afterEach(() => vi.unstubAllEnvs());
  it("uses the configured product to choose a tier", async () => {
    await expect(deliver()).resolves.toMatchObject({ planTier: "WARD" });
    expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      planTier: "WARD", billingLastEventAt: new Date(active.timestamp),
    }) }));
  });
  it("leaves the current tier intact on an older delivery", async () => {
    mock.unwrap.mockReturnValue({ ...active, timestamp: "2026-01-01T00:00:00Z" });
    await expect(deliver()).resolves.toMatchObject({ ignored: "older_or_tied_event" });
    expect(mock.update).not.toHaveBeenCalled();
  });
  it("requires a mapped product even when tier metadata is present", async () => {
    mock.unwrap.mockReturnValue({ ...active, data: { ...active.data, product_id: "unconfigured" } });
    await expect(deliver()).rejects.toMatchObject({ code: "BILLING_RECONCILIATION_REQUIRED" });
    expect(mock.update).not.toHaveBeenCalled();
  });
  it("keeps a different subscription from cancelling the current one", async () => {
    mock.unwrap.mockReturnValue({ ...active, type: "subscription.cancelled", data: { ...active.data, subscription_id: "old-subscription" } });
    await expect(deliver()).resolves.toMatchObject({ ignored: "different_subscription" });
    expect(mock.update).not.toHaveBeenCalled();
  });
  it("handles a duplicate without reading or changing the workspace", async () => {
    mock.claim.mockResolvedValue({ count: 0 });
    await expect(deliver()).resolves.toMatchObject({ duplicate: true });
    expect(mock.lookup).not.toHaveBeenCalled();
  });
});
