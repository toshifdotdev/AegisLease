import express, { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as billingController from "./billing.controller";

/**
 * Mounted BEFORE `app.use(express.json())` so Dodo's Standard Webhooks
 * HMAC-SHA256 verifier receives the exact raw request bytes.
 */
export const billingWebhookRouter = Router();

billingWebhookRouter.post(
  "/webhooks/dodo",
  express.raw({ type: "application/json", limit: "256kb" }),
  asyncHandler(billingController.handleDodoWebhook)
);

/**
 * Authenticated SaaS billing endpoints for workspace owners & admins.
 */
export const billingRouter = Router();

billingRouter.get(
  "/orgs/:orgId/billing",
  requireAuth,
  asyncHandler(billingController.handleGetOrganizationBilling)
);
billingRouter.post(
  "/orgs/:orgId/billing/checkout",
  requireAuth,
  asyncHandler(billingController.handleCreateBillingCheckout)
);
billingRouter.post(
  "/orgs/:orgId/billing/portal",
  requireAuth,
  asyncHandler(billingController.handleCreateBillingPortal)
);
