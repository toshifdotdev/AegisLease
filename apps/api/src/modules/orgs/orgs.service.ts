import crypto from "node:crypto";
import type { UpdateOrganizationInput } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { log } from "../../utils/logger";
import { recordAuditEvent } from "../audit/audit.service";
import { assertOrgRole, type AuthenticatedPrincipal } from "../auth/auth.middleware";
import { sanitizeImage } from "../media/images";
import {
  deleteMediaObject,
  getMediaObject,
  mediaKey,
  mediaVersion,
  putMediaObject,
  readMediaStorageConfig,
  requireMediaStorage,
} from "../media/storage";

export const logoVersionOf = (org: { logoKey: string | null; logoUpdatedAt: Date | null }) =>
  mediaVersion(org.logoKey, org.logoUpdatedAt);

export async function getWorkspace(principal: AuthenticatedPrincipal, organizationId: string) {
  const { organization: o } = await assertOrgRole(principal, organizationId, "READER");
  return {
    id: o.id,
    name: o.name,
    slug: o.slug,
    planTier: o.planTier,
    createdAt: o.createdAt,
    logoVersion: logoVersionOf(o),
    logoUploadsEnabled: readMediaStorageConfig() !== null,
  };
}

export async function renameWorkspace(principal: AuthenticatedPrincipal, organizationId: string, input: UpdateOrganizationInput) {
  const { organization } = await assertOrgRole(principal, organizationId, "ADMIN");
  if (organization.name === input.name) {
    return { id: organization.id, name: organization.name };
  }
  const updated = await prisma.organization.update({
    where: { id: organization.id },
    data: { name: input.name },
    select: { id: true, name: true },
  });
  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "ORG_UPDATED",
    targetId: organization.id,
    metadata: { name: input.name, previousName: organization.name },
  });
  return updated;
}

export async function uploadWorkspaceLogo(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  body: unknown,
  contentType: string | undefined
) {
  const { organization } = await assertOrgRole(principal, organizationId, "ADMIN");
  const cfg = requireMediaStorage();
  const image = await sanitizeImage(body, contentType);

  // A new key per upload: old URLs stay cacheable and a failed write never
  // replaces the logo people currently see.
  const key = mediaKey(cfg, "workspace-logos", organization.id, crypto.randomUUID());
  await putMediaObject(cfg, key, image.bytes, image.contentType);

  const updated = await prisma.organization.update({
    where: { id: organization.id },
    data: { logoKey: key, logoContentType: image.contentType, logoUpdatedAt: new Date() },
    select: { logoKey: true, logoUpdatedAt: true },
  });

  if (organization.logoKey && organization.logoKey !== key && !(await deleteMediaObject(cfg, organization.logoKey))) {
    log("warn", "previous workspace logo could not be deleted", { organizationId, key: organization.logoKey });
  }

  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "ORG_LOGO_UPDATED",
    targetId: organization.id,
    metadata: { width: image.width, height: image.height, bytes: image.bytes.length },
  });

  return { logoVersion: logoVersionOf(updated) };
}

export async function removeWorkspaceLogo(principal: AuthenticatedPrincipal, organizationId: string) {
  const { organization } = await assertOrgRole(principal, organizationId, "ADMIN");
  if (!organization.logoKey) {
    return { logoVersion: null };
  }
  await prisma.organization.update({
    where: { id: organization.id },
    data: { logoKey: null, logoContentType: null, logoUpdatedAt: null },
  });
  const cfg = readMediaStorageConfig();
  if (cfg && !(await deleteMediaObject(cfg, organization.logoKey))) {
    log("warn", "removed workspace logo could not be deleted from storage", { organizationId, key: organization.logoKey });
  }
  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "ORG_LOGO_REMOVED",
    targetId: organization.id,
    metadata: {},
  });
  return { logoVersion: null };
}

export async function readWorkspaceLogo(principal: AuthenticatedPrincipal, organizationId: string) {
  const { organization } = await assertOrgRole(principal, organizationId, "READER");
  if (!organization.logoKey || !organization.logoContentType) {
    throw new HttpError(404, "This workspace has no logo.", "NOT_FOUND");
  }
  const bytes = await getMediaObject(requireMediaStorage(), organization.logoKey);
  return { bytes, contentType: organization.logoContentType, version: logoVersionOf(organization) };
}
