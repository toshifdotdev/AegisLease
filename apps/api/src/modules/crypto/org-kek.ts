import crypto from "node:crypto";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { decryptSecret, encryptSecret } from "./envelope";
import { keyring } from "./keyring";
import type { SecretEnvelope } from "@aegislease/shared";

/**
 * Per-tenant key hierarchy ("embedded vault"):
 *
 *   deployment Master KEK (env, versioned keyring)
 *     └── wraps each organization's own KEK (orgKekEnvelope, JSON envelope)
 *           └── wraps every DEK of that org's secrets / db targets / webhooks
 *
 * A stolen database dump therefore yields org KEKs that are themselves
 * encrypted — and each tenant's DEKs are wrapped by a DIFFERENT key, so one
 * tenant's compromise never cross-decrypts another tenant's data.
 *
 * Legacy rows (created before this feature) carry no keyType and continue to
 * decrypt with the deployment keyring — resolution is fully backwards
 * compatible.
 */

const DEPLOYMENT = "deployment" as const;

export async function getOrgKek(
  organizationId: string
): Promise<{ version: number; hex: string }> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { orgKekEnvelope: true, dataKekVersion: true },
  });
  if (!org) {
    throw new HttpError(404, "Organization not found", "NOT_FOUND");
  }

  if (org.orgKekEnvelope) {
    const envelope = JSON.parse(org.orgKekEnvelope) as SecretEnvelope;
    const hex = decryptSecret(
      envelope,
      keyring.getKekForVersion(envelope.kekVersion)
    );
    return { version: org.dataKekVersion, hex };
  }

  // First use: mint this tenant's own 256-bit KEK and wrap it with the
  // deployment Master KEK before storing.
  const hex = crypto.randomBytes(32).toString("hex");
  const activeDeploymentKek = keyring.getActiveKek();
  const wrapped = encryptSecret(
    hex,
    activeDeploymentKek.hex,
    activeDeploymentKek.version,
    DEPLOYMENT
  );
  await prisma.organization.update({
    where: { id: organizationId },
    data: { orgKekEnvelope: JSON.stringify(wrapped) },
  });
  return { version: org.dataKekVersion, hex };
}

/**
 * Resolves the wrapping KEK for an envelope row. Org-scoped envelopes
 * (keyType "org") resolve to that organization's tenant KEK; legacy /
 * deployment envelopes resolve through the deployment keyring.
 */
export async function resolveEnvelopeKek(
  row: { kekVersion: number; keyType?: string | null },
  organizationId: string | null | undefined
): Promise<string> {
  if (row.keyType === "org") {
    if (!organizationId) {
      throw new HttpError(
        500,
        "Org-scoped envelope encountered without organization context",
        "ORG_KEK_CONTEXT_MISSING"
      );
    }
    const orgKek = await getOrgKek(organizationId);
    if (orgKek.version !== row.kekVersion) {
      throw new HttpError(
        500,
        `Tenant KEK version ${row.kekVersion} is not the active version ${orgKek.version} — rotation incomplete`,
        "ORG_KEK_VERSION_MISSING"
      );
    }
    return orgKek.hex;
  }
  return keyring.getKekForVersion(row.kekVersion);
}
