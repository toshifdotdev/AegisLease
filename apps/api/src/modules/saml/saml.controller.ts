import type { Request, Response } from "express";
import { ConfigureSamlSchema } from "@aegislease/shared";
import { z } from "zod";
import { env } from "../../config/env";
import { getRequiredPrincipal } from "../auth/auth.middleware";
import * as samlService from "./saml.service";
import * as scimService from "../scim/scim.service";

const OrgIdParams = z.object({ orgId: z.string().uuid() });

export async function handleConfigureSaml(req: Request, res: Response) {
  const { orgId } = OrgIdParams.parse(req.params);
  const input = ConfigureSamlSchema.parse(req.body);
  res.json(
    await samlService.configureSaml(getRequiredPrincipal(req), orgId, input)
  );
}

export async function handleGetSamlConfig(req: Request, res: Response) {
  const { orgId } = OrgIdParams.parse(req.params);
  res.json(await samlService.getSamlConfig(getRequiredPrincipal(req), orgId));
}

export async function handleDeleteSamlConfig(req: Request, res: Response) {
  const { orgId } = OrgIdParams.parse(req.params);
  res.json(
    await samlService.deleteSamlConfig(getRequiredPrincipal(req), orgId)
  );
}

export function handleGetSpMetadata(req: Request, res: Response) {
  const { orgId } = OrgIdParams.parse(req.params);
  res.setHeader("Content-Type", "application/samlmetadata+xml");
  res.send(samlService.buildSpMetadata(orgId));
}

export async function handleStartSamlLogin(req: Request, res: Response) {
  const orgIdOrSlug = z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9-]+$/)
    .parse(req.params.orgId);
  const { format } = z
    .object({ format: z.enum(["redirect", "json"]).default("redirect") })
    .parse(req.query);
  const { redirectUrl, requestId } = await samlService.startSamlLogin(orgIdOrSlug);
  if (format === "json") {
    res.json({ redirectUrl, requestId });
    return;
  }
  res.redirect(302, redirectUrl);
}

export async function handleConsumeSamlResponse(req: Request, res: Response) {
  const { orgId } = OrgIdParams.parse(req.params);
  const { SAMLResponse } = z
    .object({ SAMLResponse: z.string().min(10).max(600_000) })
    .parse(req.body);
  const result = await samlService.consumeSamlResponse({
    organizationId: orgId,
    samlResponseBase64: SAMLResponse,
  });
  res.redirect(
    302,
    `${env.APP_BASE_URL}/oidc-complete#access_token=${encodeURIComponent(
      result.accessToken
    )}&refresh_token=${encodeURIComponent(result.refreshToken)}`
  );
}

export async function handleCreateScimToken(req: Request, res: Response) {
  const { orgId } = OrgIdParams.parse(req.params);
  res
    .status(201)
    .json(await scimService.createScimToken(getRequiredPrincipal(req), orgId));
}

export async function handleListScimTokens(req: Request, res: Response) {
  const { orgId } = OrgIdParams.parse(req.params);
  res.json(await scimService.listScimTokens(getRequiredPrincipal(req), orgId));
}

export async function handleRevokeScimToken(req: Request, res: Response) {
  const { orgId } = OrgIdParams.parse(req.params);
  const tokenId = z.string().uuid().parse(req.params.tokenId);
  res.json(
    await scimService.revokeScimToken(getRequiredPrincipal(req), orgId, tokenId)
  );
}
