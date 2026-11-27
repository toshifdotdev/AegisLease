import crypto from "node:crypto";
import type { AuditAction, CreateProjectWebhookInput } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  assertServiceTokenScope,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { decryptSecret, encryptSecret } from "../crypto/envelope";
import { keyring } from "../crypto/keyring";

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

  const rawSigningSecret = `whsec_${crypto.randomBytes(24).toString("hex")}`;
  const activeKek = keyring.getActiveKek();
  const envelope = encryptSecret(
    rawSigningSecret,
    activeKek.hex,
    activeKek.version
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
  projectId: string
) {
  assertServiceTokenScope(principal, projectId);
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "READER");

  return prisma.projectWebhook.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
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
  });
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
 * Dispatches signed outbound webhooks subscribed to `event` for `projectId`.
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
      try {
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
          keyring.getKekForVersion(hook.kekVersion)
        );
        const signatureHeader = signWebhookPayload(
          signingSecret,
          timestampSec,
          bodyJson
        );

        const res = await fetch(hook.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-aegis-event": event,
            "x-aegis-signature": signatureHeader,
          },
          body: bodyJson,
          signal: AbortSignal.timeout(4000),
        });

        await prisma.projectWebhook.update({
          where: { id: hook.id },
          data: {
            lastTriggeredAt: new Date(),
            lastStatusCode: res.status,
          },
        });
      } catch {
        await prisma.projectWebhook
          .update({
            where: { id: hook.id },
            data: {
              lastTriggeredAt: new Date(),
              lastStatusCode: 0,
            },
          })
          .catch(() => undefined);
      }
    })
  );

  return hooks.length;
}
