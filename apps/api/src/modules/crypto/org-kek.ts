import crypto from "node:crypto";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { decryptSecret, encryptSecret } from "./envelope";
import { keyring } from "./keyring";
import type { SecretEnvelope } from "@aegislease/shared";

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

  // First use: mint a 256-bit tenant KEK and persist atomically with CAS
  // (`orgKekEnvelope: null`) so concurrent first-use requests never overwrite
  // each other's tenant KEK.
  const hex = crypto.randomBytes(32).toString("hex");
  const activeDeploymentKek = keyring.getActiveKek();
  const wrapped = encryptSecret(
    hex,
    activeDeploymentKek.hex,
    activeDeploymentKek.version,
    DEPLOYMENT
  );

  const cas = await prisma.organization.updateMany({
    where: { id: organizationId, orgKekEnvelope: null },
    data: { orgKekEnvelope: JSON.stringify(wrapped) },
  });

  if (cas.count === 0) {
    const reloaded = await prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { orgKekEnvelope: true, dataKekVersion: true },
    });
    const winnerEnvelope = JSON.parse(reloaded.orgKekEnvelope!) as SecretEnvelope;
    const winnerHex = decryptSecret(
      winnerEnvelope,
      keyring.getKekForVersion(winnerEnvelope.kekVersion)
    );
    return { version: reloaded.dataKekVersion, hex: winnerHex };
  }

  return { version: org.dataKekVersion, hex };
}

/**
 * For decrypting many envelopes of one organization (an export, an environment bundle):
 * reads and unwraps its tenant KEK once, instead of once per secret.
 */
export function envelopeKekResolver(organizationId: string) {
  let orgKek: Promise<{ version: number; hex: string }> | undefined;
  return async (row: { kekVersion: number; keyType?: string | null }): Promise<string> => {
    if (row.keyType !== "org") return keyring.getKekForVersion(row.kekVersion);
    orgKek ??= getOrgKek(organizationId);
    const kek = await orgKek;
    if (kek.version !== row.kekVersion) {
      throw new HttpError(
        500,
        `Tenant KEK version ${row.kekVersion} is not the active version ${kek.version} — rotation incomplete`,
        "ORG_KEK_VERSION_MISSING"
      );
    }
    return kek.hex;
  };
}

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
