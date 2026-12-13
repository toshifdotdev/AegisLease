import crypto from "node:crypto";
import { PLAN_QUOTAS, PlanTierSchema, hasMinimumOrgRole, type AuditAction, type PlanTier, type CreateProjectWebhookInput, type UpdateProjectWebhookInput } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { requireApprovedHttpDestination, requestApprovedHttpDestination } from "../../utils/http-egress";
import { parseListPagination, buildPagination } from "../../utils/pagination";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  assertServiceTokenScope,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { decryptSecret, encryptSecret } from "../crypto/envelope";
import { keyring } from "../crypto/keyring";
import { getOrgKek, resolveEnvelopeKek } from "../crypto/org-kek";
import { assertPlanFeature } from "../billing/plan-lock";
import { scheduleWebhookDeliveryRetry } from "../reaper/reaper.queue";
import { formatWebhookPayload } from "./access-review-payload";

const WEBHOOK_FETCH_TIMEOUT_MS = 8000;
const WEBHOOK_MAX_ATTEMPTS = 5;
// A workspace that moves below these plans keeps its webhooks, but nothing is sent.
const WEBHOOK_TIERS = PlanTierSchema.options.filter((tier) => PLAN_QUOTAS[tier].allowWebhooks);

const assertWebhooksIncluded = (organization: { planTier: PlanTier }) =>
  assertPlanFeature(organization.planTier, "allowWebhooks", "Webhooks");

/** The receiver answered, but not with 2xx. Thrown so the queue retries. */
class ReceiverRejected extends Error {}

export async function createProjectWebhook(
  principal: AuthenticatedPrincipal,
  input: CreateProjectWebhookInput
) {
  assertServiceTokenScope(principal, input.projectId, undefined, {
    isMutation: true,
  });

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
  });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }

  const { organization } = await assertOrgRole(principal, project.organizationId, "ADMIN");
  assertWebhooksIncluded(organization);
  await requireApprovedHttpDestination(input.url, { kind: "webhook", projectId: project.id });

  const rawSigningSecret = `whsec_${crypto.randomBytes(24).toString("hex")}`;
  const orgKek = await getOrgKek(project.organizationId);
  const envelope = encryptSecret(
    rawSigningSecret,
    orgKek.hex,
    orgKek.version,
    "org"
  );

  const webhook = await prisma.projectWebhook.create({
    data: {
      organizationId: project.organizationId,
      projectId: project.id,
      url: input.url,
      description: input.description,
      events: input.events,
      ...envelope,
    },
    select: {
      id: true,
      projectId: true,
      url: true,
      description: true,
      events: true,
      isActive: true,
      createdAt: true,
    },
  });

  await recordAuditEvent({
    organizationId: project.organizationId,
    projectId: project.id,
    actor: principal.email,
    action: "WEBHOOK_ENDPOINT_CREATED",
    targetId: webhook.id,
    metadata: {
      url: webhook.url,
      events: webhook.events,
    },
  });

  return {
    ...webhook,
    signingSecret: rawSigningSecret, // Shown once!
  };
}

export async function listProjectWebhooks(
  principal: AuthenticatedPrincipal,
  projectId: string,
  pagination?: { offset: number; limit: number }
) {
  assertServiceTokenScope(principal, projectId);
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  const { membership } = await assertOrgRole(principal, project.organizationId, "READER");
  // Slack and Teams put a secret in the URL path, so only admins see more than the host.
  const fullUrls = hasMinimumOrgRole(membership.role, "ADMIN");

  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [webhooks, total] = await Promise.all([
    prisma.projectWebhook.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
      select: WEBHOOK_FIELDS,
    }),
    prisma.projectWebhook.count({ where: { projectId } }),
  ]);

  return {
    // A plain origin stays a valid URL; the flag tells the console a path was left out.
    webhooks: fullUrls ? webhooks : webhooks.map((w) => ({ ...w, url: new URL(w.url).origin, urlPathHidden: true })),
    pagination: buildPagination(total, offset, limit),
  };
}

export async function listWebhookDeliveries(
  principal: AuthenticatedPrincipal,
  projectId: string,
  webhookId: string,
  pagination?: { offset: number; limit: number }
) {
  assertServiceTokenScope(principal, projectId);
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  // Delivery bodies hold event details, including review links and receipts.
  await assertOrgRole(principal, project.organizationId, "ADMIN");

  const webhook = await prisma.projectWebhook.findFirst({
    where: { id: webhookId, projectId },
    select: { id: true },
  });
  if (!webhook) {
    throw new HttpError(404, "Webhook endpoint not found", "NOT_FOUND");
  }

  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [deliveries, total] = await Promise.all([
    prisma.webhookDelivery.findMany({
      where: { webhookId },
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
      select: DELIVERY_FIELDS,
    }),
    prisma.webhookDelivery.count({ where: { webhookId } }),
  ]);

  return { deliveries, pagination: buildPagination(total, offset, limit) };
}

const WEBHOOK_FIELDS = {
  id: true,
  url: true,
  description: true,
  events: true,
  isActive: true,
  lastTriggeredAt: true,
  lastStatusCode: true,
  createdAt: true,
} as const;

async function loadWebhookForAdmin(principal: AuthenticatedPrincipal, projectId: string, webhookId: string) {
  assertServiceTokenScope(principal, projectId, undefined, { isMutation: true });
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  const { organization } = await assertOrgRole(principal, project.organizationId, "ADMIN");
  const webhook = await prisma.projectWebhook.findFirst({ where: { id: webhookId, projectId } });
  if (!webhook) {
    throw new HttpError(404, "Webhook endpoint not found", "NOT_FOUND");
  }
  return { project, organization, webhook };
}

export async function deleteProjectWebhook(
  principal: AuthenticatedPrincipal,
  projectId: string,
  webhookId: string
) {
  const { project, webhook } = await loadWebhookForAdmin(principal, projectId, webhookId);
  await prisma.$transaction(async (tx) => {
    await tx.projectWebhook.delete({ where: { id: webhook.id } });
    await recordAuditEvent({
      organizationId: project.organizationId,
      projectId: project.id,
      actor: principal.email,
      action: "WEBHOOK_ENDPOINT_DELETED",
      targetId: webhook.id,
      metadata: { url: webhook.url, events: webhook.events },
    }, tx);
  });
  return { id: webhookId, deleted: true };
}

/** Changes the events, the note, or pauses and resumes a webhook. */
export async function updateProjectWebhook(
  principal: AuthenticatedPrincipal,
  projectId: string,
  webhookId: string,
  input: UpdateProjectWebhookInput
) {
  const { project, organization, webhook } = await loadWebhookForAdmin(principal, projectId, webhookId);
  // Pausing stays possible after a downgrade; everything else needs the plan.
  const onlyPauses = input.isActive === false && input.events === undefined && input.description === undefined;
  if (!onlyPauses) assertWebhooksIncluded(organization);
  const data = {
    ...(input.description !== undefined && { description: input.description || null }),
    ...(input.events && { events: [...new Set(input.events)] }),
    ...(input.isActive !== undefined && { isActive: input.isActive }),
  };
  return prisma.$transaction(async (tx) => {
    const updated = await tx.projectWebhook.update({ where: { id: webhook.id }, data, select: WEBHOOK_FIELDS });
    await recordAuditEvent({
      organizationId: project.organizationId,
      projectId: project.id,
      actor: principal.email,
      action: "WEBHOOK_ENDPOINT_UPDATED",
      targetId: webhook.id,
      metadata: {
        url: webhook.url,
        ...(data.events && { events: data.events, previousEvents: webhook.events }),
        ...(data.isActive !== undefined && { isActive: data.isActive }),
        ...(data.description !== undefined && { descriptionChanged: true }),
      },
    }, tx);
    return updated;
  });
}

/** Replaces the signing secret. The old one stops verifying at once; the new one is shown once. */
export async function rotateWebhookSigningSecret(principal: AuthenticatedPrincipal, projectId: string, webhookId: string) {
  const { project, organization, webhook } = await loadWebhookForAdmin(principal, projectId, webhookId);
  assertWebhooksIncluded(organization);
  const rawSigningSecret = `whsec_${crypto.randomBytes(24).toString("hex")}`;
  const orgKek = await getOrgKek(project.organizationId);
  const envelope = encryptSecret(rawSigningSecret, orgKek.hex, orgKek.version, "org");
  await prisma.$transaction(async (tx) => {
    await tx.projectWebhook.update({ where: { id: webhook.id }, data: envelope });
    await recordAuditEvent({
      organizationId: project.organizationId,
      projectId: project.id,
      actor: principal.email,
      action: "WEBHOOK_SECRET_ROTATED",
      targetId: webhook.id,
      metadata: { url: webhook.url },
    }, tx);
  });
  return { id: webhook.id, signingSecret: rawSigningSecret };
}

const DELIVERY_FIELDS = {
  id: true,
  event: true,
  attempt: true,
  maxAttempts: true,
  statusCode: true,
  ok: true,
  error: true,
  payload: true,
  lastAttemptAt: true,
  completedAt: true,
  createdAt: true,
} as const;

/**
 * Sends one signed WEBHOOK_TEST event to this webhook only, waits for the
 * answer and returns the delivery. Test deliveries are not retried.
 */
export async function sendTestWebhook(principal: AuthenticatedPrincipal, projectId: string, webhookId: string) {
  const { organization, webhook } = await loadWebhookForAdmin(principal, projectId, webhookId);
  assertWebhooksIncluded(organization);
  if (!webhook.isActive) {
    throw new HttpError(409, "This webhook is paused. Resume it to send a test.", "WEBHOOK_PAUSED");
  }
  const timestamp = new Date();
  const delivery = await prisma.webhookDelivery.create({
    data: {
      webhookId: webhook.id,
      event: "WEBHOOK_TEST",
      payload: JSON.stringify({
        id: `evt_${crypto.randomBytes(12).toString("hex")}`,
        event: "WEBHOOK_TEST",
        projectId,
        timestamp: timestamp.toISOString(),
        data: { message: "Test event from AegisLease. No action is needed.", requestedBy: principal.email },
      }),
      attempt: 1,
      maxAttempts: 1,
    },
  });
  await performWebhookDelivery(delivery.id, 1).catch(() => undefined);
  return prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id }, select: DELIVERY_FIELDS });
}

/** Tries a delivery that used every retry once more, right now. */
export async function retryWebhookDelivery(principal: AuthenticatedPrincipal, projectId: string, webhookId: string, deliveryId: string) {
  const { organization, webhook } = await loadWebhookForAdmin(principal, projectId, webhookId);
  assertWebhooksIncluded(organization);
  const delivery = await prisma.webhookDelivery.findFirst({ where: { id: deliveryId, webhookId: webhook.id } });
  if (!delivery) {
    throw new HttpError(404, "Delivery not found", "NOT_FOUND");
  }
  if (delivery.ok) {
    throw new HttpError(409, "This delivery already arrived", "ALREADY_DELIVERED");
  }
  // Retries still scheduled would race this one, so only finished failures qualify.
  if (delivery.attempt < delivery.maxAttempts) {
    throw new HttpError(409, "This delivery is still being retried automatically", "STILL_RETRYING");
  }
  if (!webhook.isActive) {
    throw new HttpError(409, "This webhook is paused. Resume it to retry.", "WEBHOOK_PAUSED");
  }
  const attempt = delivery.attempt + 1;
  // Raising the limit with the attempt keeps a failed retry counted as given up.
  await prisma.webhookDelivery.update({ where: { id: delivery.id }, data: { maxAttempts: attempt } });
  await performWebhookDelivery(delivery.id, attempt).catch(() => undefined);
  return prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id }, select: DELIVERY_FIELDS });
}

/**
 * Computes HMAC-SHA256 signature (`t=<unix>,v1=<hex>`) so receivers can verify
 * webhook authenticity identically to Stripe / Dodo Payments.
 */
export function signWebhookPayload(
  signingSecret: string,
  timestampSec: number,
  rawBody: string
): string {
  const mac = crypto
    .createHmac("sha256", signingSecret)
    .update(`${timestampSec}.${rawBody}`, "utf8")
    .digest("hex");
  return `t=${timestampSec},v1=${mac}`;
}

/**
 * Executes one delivery attempt against the receiving endpoint and records it.
 * Throws on failure so the BullMQ worker retries with exponential backoff.
 */
export async function performWebhookDelivery(
  deliveryId: string,
  attempt: number
): Promise<void> {
  const delivery = await prisma.webhookDelivery.findUnique({
    where: { id: deliveryId },
    include: { webhook: true },
  });
  if (!delivery || delivery.ok) {
    return; // already delivered (or purged with its webhook) — nothing to do
  }

  const hook = delivery.webhook;
  if (!hook.isActive) {
    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: { error: "webhook endpoint is inactive", lastAttemptAt: new Date() },
    });
    return;
  }

  try {
    const destination = { kind: "webhook" as const, projectId: hook.projectId };
    await requireApprovedHttpDestination(hook.url, destination);
    const signingSecret = decryptSecret(
      {
        ciphertext: hook.ciphertext,
        iv: hook.iv,
        authTag: hook.authTag,
        encryptedDek: hook.encryptedDek,
        dekIv: hook.dekIv,
        dekAuthTag: hook.dekAuthTag,
        kekVersion: hook.kekVersion,
      },
      await resolveEnvelopeKek(hook, hook.organizationId)
    );
    // A fresh timestamp on every attempt keeps the signature replay-window valid.
    const timestampSec = Math.floor(Date.now() / 1000);
    const signatureHeader = signWebhookPayload(
      signingSecret,
      timestampSec,
      delivery.payload
    );

    const res = await requestApprovedHttpDestination(hook.url, destination, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-aegis-event": delivery.event,
        "x-aegis-signature": signatureHeader,
      },
      body: delivery.payload,
      signal: AbortSignal.timeout(WEBHOOK_FETCH_TIMEOUT_MS),
    });

    const status = res.statusCode ?? 0;
    res.destroy();
    const ok = status >= 200 && status < 300;
    await prisma.$transaction([
      prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          attempt,
          statusCode: status,
          ok,
          error: ok ? null : `receiver answered HTTP ${status}`,
          lastAttemptAt: new Date(),
          completedAt: ok ? new Date() : null,
        },
      }),
      prisma.projectWebhook.update({
        where: { id: hook.id },
        data: { lastTriggeredAt: new Date(), lastStatusCode: status },
      }),
    ]);

    if (!ok) {
      throw new ReceiverRejected(`receiver answered HTTP ${status}`);
    }
  } catch (err) {
    // The receiver's status is already recorded; only failures without an answer are written below.
    if (err instanceof ReceiverRejected) throw err;
    const message = err instanceof Error ? err.message : "delivery failed";
    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        attempt,
        statusCode: 0,
        ok: false,
        error: message,
        lastAttemptAt: new Date(),
      },
    });
    await prisma.projectWebhook.update({
      where: { id: hook.id },
      data: { lastTriggeredAt: new Date(), lastStatusCode: 0 },
    });
    throw err;
  }
}

/**
 * Dispatches signed outbound webhooks subscribed to `event` for `projectId`.
 *
 * Attempt 1 runs inline (same request context). Failures are scheduled onto
 * the BullMQ delivery queue for exponential-backoff retries; every attempt is
 * persisted in the WebhookDelivery log (attempt, status, error, timestamps).
 */
export async function dispatchProjectWebhooks(
  projectId: string,
  event: AuditAction,
  data: Record<string, unknown>
): Promise<number> {
  const hooks = await prisma.projectWebhook.findMany({
    where: {
      projectId,
      isActive: true,
      events: { has: event },
      organization: { planTier: { in: WEBHOOK_TIERS } },
    },
  });

  if (hooks.length === 0) return 0;

  const timestampSec = Math.floor(Date.now() / 1000);
  const envelope = {
    id: `evt_${crypto.randomBytes(12).toString("hex")}`,
    event,
    projectId,
    timestamp: new Date(timestampSec * 1000).toISOString(),
    data,
  };

  await Promise.all(
    hooks.map(async (hook) => {
      const delivery = await prisma.webhookDelivery.create({
        data: {
          webhookId: hook.id,
          event,
          payload: JSON.stringify(formatWebhookPayload(hook.url, envelope)),
          attempt: 1,
          maxAttempts: WEBHOOK_MAX_ATTEMPTS,
        },
      });

      try {
        await performWebhookDelivery(delivery.id, 1);
      } catch {
        // First attempt failed — hand off to the retry queue (attempts 2..N).
        await scheduleWebhookDeliveryRetry(delivery.id).catch(() => undefined);
      }
    })
  );

  return hooks.length;
}
