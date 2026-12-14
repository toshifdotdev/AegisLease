import DodoPayments from "dodopayments";
import {
  PLAN_PRICING,
  PLAN_QUOTAS,
  type BillingInterval,
  type CreateBillingCheckoutInput,
  type PaidPlanTier,
  type PlanTier,
} from "@aegislease/shared";
import { env } from "../../config/env";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import { applyRefundOrDisputeWebhook } from "./refund.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";

interface BillingRuntimeConfig {
  apiKey: string;
  webhookKey: string;
  environment: "test_mode" | "live_mode";
  appBaseUrl: string;
  products: Record<PaidPlanTier, Record<BillingInterval, string>>;
}

export function readBillingConfig(): BillingRuntimeConfig {
  const rawEnv = process.env.DODO_PAYMENTS_ENVIRONMENT ?? env.DODO_PAYMENTS_ENVIRONMENT;
  return {
    apiKey: (process.env.DODO_PAYMENTS_API_KEY ?? env.DODO_PAYMENTS_API_KEY).trim(),
    webhookKey: (
      process.env.DODO_PAYMENTS_WEBHOOK_KEY ?? env.DODO_PAYMENTS_WEBHOOK_KEY
    ).trim(),
    environment: rawEnv === "live_mode" ? "live_mode" : "test_mode",
    appBaseUrl: (process.env.APP_BASE_URL ?? env.APP_BASE_URL).replace(/\/+$/, ""),
    products: {
      WARD: {
        monthly: (
          process.env.DODO_PRODUCT_WARD_MONTHLY ?? env.DODO_PRODUCT_WARD_MONTHLY
        ).trim(),
        annual: (
          process.env.DODO_PRODUCT_WARD_ANNUAL ?? env.DODO_PRODUCT_WARD_ANNUAL
        ).trim(),
      },
      SHIELD: {
        monthly: (
          process.env.DODO_PRODUCT_SHIELD_MONTHLY ?? env.DODO_PRODUCT_SHIELD_MONTHLY
        ).trim(),
        annual: (
          process.env.DODO_PRODUCT_SHIELD_ANNUAL ?? env.DODO_PRODUCT_SHIELD_ANNUAL
        ).trim(),
      },
      CITADEL: {
        monthly: (
          process.env.DODO_PRODUCT_CITADEL_MONTHLY ?? env.DODO_PRODUCT_CITADEL_MONTHLY
        ).trim(),
        annual: (
          process.env.DODO_PRODUCT_CITADEL_ANNUAL ?? env.DODO_PRODUCT_CITADEL_ANNUAL
        ).trim(),
      },
    },
  };
}

export function createDodoClient(cfg: BillingRuntimeConfig): DodoPayments {
  return new DodoPayments({
    bearerToken: cfg.apiKey || "unconfigured",
    webhookKey: cfg.webhookKey || null,
    environment: cfg.environment,
  });
}

function resolveProductToPlan(
  cfg: BillingRuntimeConfig,
  productId: string | undefined
): { tier: PaidPlanTier; interval: BillingInterval } | null {
  if (!productId) return null;
  const tiers: PaidPlanTier[] = ["WARD", "SHIELD", "CITADEL"];
  const intervals: BillingInterval[] = ["monthly", "annual"];
  for (const tier of tiers) {
    for (const interval of intervals) {
      if (cfg.products[tier][interval] && cfg.products[tier][interval] === productId) {
        return { tier, interval };
      }
    }
  }
  return null;
}

function readHeaderString(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const val = headers[name];
  if (typeof val === "string") return val;
  if (Array.isArray(val) && typeof val[0] === "string") return val[0];
  return "";
}

export async function getOrganizationBillingSummary(
  principal: AuthenticatedPrincipal,
  organizationId: string
) {
  const { organization } = await assertOrgRole(principal, organizationId, "READER");
  const cfg = readBillingConfig();

  const [seatsUsed, projectsUsed, dbTargetsUsed, canariesUsed, activeLeases] = await Promise.all([
    prisma.orgMember.count({ where: { organizationId } }),
    prisma.project.count({ where: { organizationId } }),
    prisma.databaseTarget.count({
      where: { project: { organizationId }, isSandbox: false },
    }),
    prisma.canaryToken.count({ where: { organizationId } }),
    prisma.lease.count({ where: { organizationId, status: "ACTIVE" } }),
  ]);

  return {
    organizationId: organization.id,
    organizationName: organization.name,
    planTier: organization.planTier,
    subscriptionStatus: organization.subscriptionStatus,
    billingInterval: organization.billingInterval,
    currentPeriodEnd: organization.currentPeriodEnd,
    hasCustomerPortal: Boolean(organization.dodoCustomerId),
    dodoConfigured: Boolean(cfg.apiKey),
    environment: cfg.environment,
    quotas: PLAN_QUOTAS[organization.planTier],
    allQuotas: PLAN_QUOTAS,
    pricing: PLAN_PRICING,
    usage: {
      seatsUsed,
      projectsUsed,
      dbTargetsUsed,
      canariesUsed,
      activeLeases,
    },
  };
}

export async function createBillingCheckoutSession(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  input: CreateBillingCheckoutInput
) {
  const { organization } = await assertOrgRole(principal, organizationId, "ADMIN");
  const cfg = readBillingConfig();

  // A second checkout would start a second subscription. The webhook ignores
  // subscriptions other than the linked one, so it would be charged and do nothing.
  if (organization.planTier !== "SPARK" && organization.dodoSubscriptionId &&
      ["active", "past_due"].includes(organization.subscriptionStatus)) {
    throw new HttpError(
      409,
      "This workspace already has a subscription. Change or cancel it from Manage billing instead of starting a new checkout.",
      "SUBSCRIPTION_EXISTS"
    );
  }

  if (!cfg.apiKey) {
    throw new HttpError(
      503,
      "Dodo Payments is not configured on this deployment. Set DODO_PAYMENTS_API_KEY and DODO_PRODUCT_* in .env.",
      "BILLING_NOT_CONFIGURED"
    );
  }

  const productId = cfg.products[input.tier][input.interval];
  if (!productId) {
    throw new HttpError(
      503,
      `Product ID for ${input.tier} (${input.interval}) is not configured. Set DODO_PRODUCT_${input.tier}_${input.interval.toUpperCase()} in .env.`,
      "BILLING_NOT_CONFIGURED"
    );
  }

  const client = createDodoClient(cfg);
  const session = await client.checkoutSessions.create({
    product_cart: [{ product_id: productId, quantity: 1 }],
    customer: organization.dodoCustomerId
      ? { customer_id: organization.dodoCustomerId }
      : { email: principal.email, name: principal.name },
    metadata: {
      organization_id: organization.id,
      organization_slug: organization.slug,
      target_tier: input.tier,
      billing_interval: input.interval,
    },
    customization: { theme: "dark" },
    return_url: `${cfg.appBaseUrl}/dashboard/billing?checkout=return`,
  }).catch(() => {
    throw new HttpError(502, "Dodo Payments could not create a checkout session", "BILLING_UPSTREAM_ERROR");
  });

  if (!session.checkout_url) {
    throw new HttpError(
      502,
      "Dodo Payments did not return a checkout URL",
      "BILLING_UPSTREAM_ERROR"
    );
  }

  return {
    sessionId: session.session_id,
    checkoutUrl: session.checkout_url,
    tier: input.tier,
    interval: input.interval,
  };
}

export async function createBillingPortalSession(
  principal: AuthenticatedPrincipal,
  organizationId: string
) {
  const { organization } = await assertOrgRole(principal, organizationId, "ADMIN");
  const cfg = readBillingConfig();

  if (!cfg.apiKey) {
    throw new HttpError(
      503,
      "Dodo Payments is not configured on this deployment.",
      "BILLING_NOT_CONFIGURED"
    );
  }

  if (!organization.dodoCustomerId) {
    throw new HttpError(
      400,
      "This workspace does not have an active Dodo billing profile yet. Upgrade to a paid tier first.",
      "NO_BILLING_CUSTOMER"
    );
  }

  const client = createDodoClient(cfg);
  const portal = await client.customers.customerPortal.create(
    organization.dodoCustomerId,
    {
      send_email: false,
    }
  );

  return {
    portalUrl: portal.link,
  };
}

/**
 * Verifies Standard Webhooks HMAC-SHA256 signatures via `client.webhooks.unwrap`,
 * atomically deduplicates `webhook-id`, reconciles Organization subscription tier
 * & status, and appends a tamper-evident SHA-256 audit entry in the same transaction.
 */
export async function processDodoWebhook(
  rawBody: Buffer,
  headers: Record<string, string | string[] | undefined>
) {
  const cfg = readBillingConfig();
  if (!cfg.webhookKey) {
    throw new HttpError(
      503,
      "DODO_PAYMENTS_WEBHOOK_KEY is not configured",
      "BILLING_NOT_CONFIGURED"
    );
  }

  const webhookId = readHeaderString(headers, "webhook-id");
  const webhookSignature = readHeaderString(headers, "webhook-signature");
  const webhookTimestamp = readHeaderString(headers, "webhook-timestamp");

  if (!webhookId || !webhookSignature || !webhookTimestamp) {
    throw new HttpError(
      401,
      "Missing Standard Webhooks signature headers",
      "INVALID_WEBHOOK_SIGNATURE"
    );
  }

  const client = createDodoClient(cfg);
  let event: ReturnType<typeof client.webhooks.unwrap>;
  try {
    event = client.webhooks.unwrap(rawBody.toString("utf8"), {
      headers: {
        "webhook-id": webhookId,
        "webhook-signature": webhookSignature,
        "webhook-timestamp": webhookTimestamp,
      },
    });
  } catch {
    throw new HttpError(
      401,
      "Invalid Dodo webhook signature or expired timestamp",
      "INVALID_WEBHOOK_SIGNATURE"
    );
  }

  const data = (event.data ?? {}) as unknown as Record<string, unknown>;
  const metadata =
    typeof data.metadata === "object" && data.metadata !== null
      ? (data.metadata as Record<string, string | undefined>)
      : {};
  const customerObj =
    typeof data.customer === "object" && data.customer !== null
      ? (data.customer as Record<string, unknown>)
      : {};

  const subscriptionId =
    typeof data.subscription_id === "string" ? data.subscription_id : undefined;
  const customerId =
    typeof customerObj.customer_id === "string"
      ? customerObj.customer_id
      : typeof data.customer_id === "string"
        ? data.customer_id
        : undefined;
  const productId =
    typeof data.product_id === "string" ? data.product_id : undefined;
  const nextBillingIso =
    typeof data.next_billing_date === "string" ? data.next_billing_date : undefined;

  return prisma.$transaction(async (tx) => {
    const claim = await tx.billingWebhookEvent.createMany({
      data: [{ webhookId, eventType: event.type }],
      skipDuplicates: true,
    });

    if (claim.count === 0) {
      return { received: true, duplicate: true, eventType: event.type };
    }

    // Refunds and disputes carry no subscription, so they don't touch the plan.
    if (event.type.startsWith("refund.") || event.type.startsWith("dispute.")) {
      return applyRefundOrDisputeWebhook(tx, event.type, data, customerId, webhookId);
    }

    // Locate target workspace via metadata.organization_id, subscriptionId, or customerId
    let org = metadata.organization_id
      ? await tx.organization.findUnique({ where: { id: metadata.organization_id } })
      : null;

    if (!org && subscriptionId) {
      org = await tx.organization.findUnique({
        where: { dodoSubscriptionId: subscriptionId },
      });
    }
    if (!org && customerId) {
      org = await tx.organization.findUnique({
        where: { dodoCustomerId: customerId },
      });
    }

    if (!org) {
      return { received: true, matchedOrganization: false, eventType: event.type };
    }

    // Different deliveries for one workspace may arrive concurrently or out of order.
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${org.id} FOR UPDATE`;
    org = await tx.organization.findUniqueOrThrow({ where: { id: org.id } });

    const eventAt = new Date(event.timestamp);
    if (!Number.isFinite(eventAt.getTime())) {
      throw new HttpError(400, "Missing billing event creation time", "INVALID_BILLING_TIME");
    }
    const terminal = event.type === "subscription.cancelled" || event.type === "subscription.expired";
    if (org.billingLastEventAt && (eventAt < org.billingLastEventAt ||
      (eventAt.getTime() === org.billingLastEventAt.getTime() && !terminal))) {
      return { received: true, ignored: "older_or_tied_event", eventType: event.type };
    }
    if (org.dodoCustomerId && customerId && customerId !== org.dodoCustomerId) {
      return { received: true, ignored: "customer_mismatch", eventType: event.type };
    }
    if (org.dodoSubscriptionId && subscriptionId !== org.dodoSubscriptionId) {
      const resubscribing = org.planTier === "SPARK" && event.type === "subscription.active" &&
        customerId && customerId === org.dodoCustomerId && subscriptionId;
      if (!resubscribing) return { received: true, ignored: "different_subscription", eventType: event.type };
    }
    const mappedFromProduct = resolveProductToPlan(cfg, productId);
    const eventPeriodEnd = nextBillingIso ? new Date(nextBillingIso) : null;
    let nextInterval = org.billingInterval;
    let periodEnd = org.currentPeriodEnd;
    let nextPlanTier: PlanTier = org.planTier;
    let nextStatus = org.subscriptionStatus;
    let mutated = false;

    switch (event.type) {
      case "subscription.active":
      case "subscription.renewed":
      case "subscription.plan_changed": {
        if (!mappedFromProduct || !subscriptionId) {
          throw new HttpError(409, "A configured product and subscription are required to grant paid access", "BILLING_RECONCILIATION_REQUIRED");
        }
        nextPlanTier = mappedFromProduct.tier;
        nextInterval = mappedFromProduct.interval;
        if (eventPeriodEnd && Number.isFinite(eventPeriodEnd.getTime())) periodEnd = eventPeriodEnd;
        nextStatus = "active";
        mutated = true;
        break;
      }
      case "dunning.recovered": {
        // Recovery notifications have no product or period. Resume only the already-linked paid plan.
        if (data.status === "recovered" && org.planTier !== "SPARK" && org.subscriptionStatus === "past_due" &&
            subscriptionId && subscriptionId === org.dodoSubscriptionId && customerId && customerId === org.dodoCustomerId) {
          nextStatus = "active";
          mutated = true;
        }
        break;
      }
      case "subscription.on_hold":
      case "subscription.failed": {
        // Keep current tier active during retry/dunning window while surfacing status
        nextStatus = "past_due";
        mutated = true;
        break;
      }
      case "subscription.cancelled":
      case "subscription.expired": {
        nextPlanTier = "SPARK";
        nextInterval = null;
        if (eventPeriodEnd && Number.isFinite(eventPeriodEnd.getTime())) periodEnd = eventPeriodEnd;
        nextStatus = event.type === "subscription.cancelled" ? "cancelled" : "expired";
        mutated = true;
        break;
      }
      default:
        break;
    }

    if (mutated) {
      await tx.organization.update({
        where: { id: org.id },
        data: {
          planTier: nextPlanTier,
          subscriptionStatus: nextStatus,
          billingLastEventAt: eventAt,
          billingInterval: nextInterval,
          currentPeriodEnd: periodEnd,
          ...(customerId ? { dodoCustomerId: customerId } : {}),
          ...(subscriptionId ? { dodoSubscriptionId: subscriptionId } : {}),
        },
      });

      await recordAuditEvent(
        {
          organizationId: org.id,
          actor: "system:dodo-payments",
          action: "BILLING_SUBSCRIPTION_UPDATED",
          targetId: subscriptionId ?? org.id,
          metadata: {
            eventType: event.type,
            previousTier: org.planTier,
            newTier: nextPlanTier,
            subscriptionStatus: nextStatus,
            billingInterval: nextInterval,
            webhookId,
          },
        },
        tx
      );
    }

    return {
      received: true,
      duplicate: false,
      matchedOrganization: true,
      eventType: event.type,
      planTier: nextPlanTier,
      subscriptionStatus: nextStatus,
    };
  });
}
