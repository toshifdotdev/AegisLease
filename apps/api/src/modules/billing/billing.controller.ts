import type { Request, Response } from "express";
import { CreateBillingCheckoutSchema } from "@aegislease/shared";
import { z } from "zod";
import { HttpError } from "../../utils/http-error";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import * as billingService from "./billing.service";

export async function handleGetOrganizationBilling(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const summary = await billingService.getOrganizationBillingSummary(
    getRequiredPrincipal(req),
    orgId
  );
  res.json(summary);
}

export async function handleCreateBillingCheckout(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const input = CreateBillingCheckoutSchema.safeParse(req.body ?? {});
  if (!input.success) throw new z.ZodError(input.error.issues);
  const session = await billingService.createBillingCheckoutSession(
    getRequiredPrincipal(req),
    orgId,
    input.data
  );
  res.status(201).json(session);
}

export async function handleCreateBillingPortal(req: Request, res: Response) {
  const orgId = z.string().uuid().parse(req.params.orgId);
  const portal = await billingService.createBillingPortalSession(
    getRequiredPrincipal(req),
    orgId
  );
  res.json(portal);
}

export async function handleDodoWebhook(req: Request, res: Response) {
  if (!Buffer.isBuffer(req.body)) {
    throw new HttpError(
      400,
      "Expected raw JSON payload buffer for webhook signature verification",
      "INVALID_WEBHOOK_PAYLOAD"
    );
  }
  const result = await billingService.processDodoWebhook(req.body, req.headers);
  res.status(200).json(result);
}
