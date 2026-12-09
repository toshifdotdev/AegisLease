import crypto from "node:crypto";
import type { AuditAction, CreateProjectWebhookInput } from "@aegislease/shared";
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
import { scheduleWebhookDeliveryRetry } from "../reaper/reaper.queue";

const WEBHOOK_FETCH_TIMEOUT_MS = 8000;
const WEBHOOK_MAX_ATTEMPTS = 5;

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

  await assertOrgRole(principal, project.organizationId, "ADMIN");
  requireApprovedHttpDestination(input.url, { kind: "webhook", projectId: project.id });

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
  await assertOrgRole(principal, project.organizationId, "READER");

  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [webhooks, total] = await Promise.all([
    prisma.projectWebhook.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
      select: {
        id: true,
        url: true,
        description: true,
        events: true,
        isActive: true,
        lastTriggeredAt: true,
        lastStatusCode: true,
        createdAt: true,
      },
    }),
    prisma.projectWebhook.count({ where: { projectId } }),
  ]);

  return { webhooks, pagination: buildPagination(total, offset, limit) };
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
  await assertOrgRole(principal, project.organizationId, "READER");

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
      select: {
        id: true,
        event: true,
        attempt: true,
        maxAttempts: true,
        statusCode: true,
        ok: true,
        error: true,
        lastAttemptAt: true,
        completedAt: true,
        createdAt: true,
      },
    }),
    prisma.webhookDelivery.count({ where: { webhookId } }),
  ]);

  return { deliveries, pagination: buildPagination(total, offset, limit) };
}

export async function deleteProjectWebhook(
  principal: AuthenticatedPrincipal,
  projectId: string,
  webhookId: string
) {
  assertServiceTokenScope(principal, projectId, undefined, { isMutation: true });
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "ADMIN");

  const deleted = await prisma.projectWebhook.deleteMany({
    where: { id: webhookId, projectId },
  });
  if (deleted.count === 0) {
    throw new HttpError(404, "Webhook endpoint not found", "NOT_FOUND");
  }

  return { id: webhookId, deleted: true };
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
    requireApprovedHttpDestination(hook.url, destination);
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
      throw new Error(`receiver answered HTTP ${status}`);
    }
  } catch (err) {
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
    },
  });

  if (hooks.length === 0) return 0;

  const timestampSec = Math.floor(Date.now() / 1000);
  const bodyJson = JSON.stringify({
    id: `evt_${crypto.randomBytes(12).toString("hex")}`,
    event,
    projectId,
    timestamp: new Date(timestampSec * 1000).toISOString(),
    data,
  });

  await Promise.all(
    hooks.map(async (hook) => {
      const delivery = await prisma.webhookDelivery.create({
        data: {
          webhookId: hook.id,
          event,
          payload: bodyJson,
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
