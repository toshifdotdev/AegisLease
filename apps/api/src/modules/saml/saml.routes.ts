import express, { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as samlController from "./saml.controller";

export const samlRouter = Router();

samlRouter.post(
  "/orgs/:orgId/saml/config",
  requireAuth,
  asyncHandler(samlController.handleConfigureSaml)
);
samlRouter.get(
  "/orgs/:orgId/saml/config",
  requireAuth,
  asyncHandler(samlController.handleGetSamlConfig)
);
samlRouter.delete(
  "/orgs/:orgId/saml/config",
  requireAuth,
  asyncHandler(samlController.handleDeleteSamlConfig)
);

samlRouter.get(
  "/auth/saml/:orgId/metadata",
  samlController.handleGetSpMetadata
);
samlRouter.get(
  "/auth/saml/:orgId/login",
  asyncHandler(samlController.handleStartSamlLogin)
);

// HTTP-POST binding sends SAMLResponse as an application/x-www-form-urlencoded body
samlRouter.post(
  "/auth/saml/:orgId/acs",
  express.urlencoded({ extended: false, limit: "512kb" }),
  asyncHandler(samlController.handleConsumeSamlResponse)
);

export const scimTokenRouter = Router();

scimTokenRouter.post(
  "/orgs/:orgId/scim/tokens",
  requireAuth,
  asyncHandler(samlController.handleCreateScimToken)
);
scimTokenRouter.get(
  "/orgs/:orgId/scim/tokens",
  requireAuth,
  asyncHandler(samlController.handleListScimTokens)
);
scimTokenRouter.delete(
  "/orgs/:orgId/scim/tokens/:tokenId",
  requireAuth,
  asyncHandler(samlController.handleRevokeScimToken)
);
