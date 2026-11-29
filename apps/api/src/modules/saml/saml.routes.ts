import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../utils/async-handler";
import { env } from "../../config/env";
import { getRequiredPrincipal, requireAuth } from "../auth/auth.middleware";
import * as samlService from "./saml.service";
import * as scimService from "../scim/scim.service";

/**
 * SAML SP routes: per-org IdP configuration (admin), SP metadata, login
 * initiation, and the ACS endpoint (browser POST from the IdP).
 */
export const samlRouter = Router();

samlRouter.post(
  "/orgs/:orgId/saml/config",
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const input = z
      .object({
        idpEntityId: z.string().trim().min(3).max(512),
        ssoUrl: z.string().trim().url().max(512),
        certificate: z.string().trim().min(100),
      })
      .parse(req.body);
    const result = await samlService.configureSaml(
      getRequiredPrincipal(req),
      orgId,
      input
    );
    res.json(result);
  })
);

samlRouter.get(
  "/orgs/:orgId/saml/config",
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    res.json(await samlService.getSamlConfig(getRequiredPrincipal(req), orgId));
  })
);

samlRouter.delete(
  "/orgs/:orgId/saml/config",
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    res.json(await samlService.deleteSamlConfig(getRequiredPrincipal(req), orgId));
  })
);

samlRouter.get("/auth/saml/:orgId/metadata", (req, res) => {
  const orgId = z.string().uuid().parse(req.params.orgId);
  res.setHeader("Content-Type", "application/xml");
  res.send(samlService.buildSpMetadata(orgId));
});

samlRouter.get(
  "/auth/saml/:orgId/login",
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const result = await samlService.startSamlLogin(orgId);
    res.redirect(result.redirectUrl);
  })
);

samlRouter.post(
  "/auth/saml/:orgId/acs",
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const body = z
      .object({ SAMLResponse: z.string().min(10) })
      .parse(req.body);
    const result = await samlService.consumeSamlResponse({
      organizationId: orgId,
      samlResponseBase64: body.SAMLResponse,
    });
    // Tokens travel in the URL fragment (fragments are never sent to servers)
    // — the SPA landing page picks them up exactly like the OIDC flow.
    res.redirect(
      `${env.APP_BASE_URL}/oidc-complete#access_token=${encodeURIComponent(
        result.accessToken
      )}&refresh_token=${encodeURIComponent(result.refreshToken)}`
    );
  })
);

/**
 * SCIM token management (admin, under /api) — bearer tokens for the /scim/v2
 * endpoints that IdPs (Okta/Entra) call for lifecycle automation.
 */
export const scimTokenRouter = Router();

scimTokenRouter.post(
  "/orgs/:orgId/scim/tokens",
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    res.status(201).json(await scimService.createScimToken(getRequiredPrincipal(req), orgId));
  })
);

scimTokenRouter.get(
  "/orgs/:orgId/scim/tokens",
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    res.json(await scimService.listScimTokens(getRequiredPrincipal(req), orgId));
  })
);

scimTokenRouter.delete(
  "/orgs/:orgId/scim/tokens/:tokenId",
  requireAuth,
  asyncHandler(async (req, res) => {
    const orgId = z.string().uuid().parse(req.params.orgId);
    const tokenId = z.string().uuid().parse(req.params.tokenId);
    res.json(
      await scimService.revokeScimToken(getRequiredPrincipal(req), orgId, tokenId)
    );
  })
);
