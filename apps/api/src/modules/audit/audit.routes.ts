import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import { requireAuth } from "../auth/auth.middleware";
import * as auditController from "./audit.controller";

export const auditRouter = Router();

auditRouter.get(
  "/orgs/:orgId/audit",
  requireAuth,
  asyncHandler(auditController.handleListOrganizationAuditLogs)
);

auditRouter.get(
  "/orgs/:orgId/audit/verify",
  requireAuth,
  asyncHandler(auditController.handleVerifyOrganizationAuditChain)
);

auditRouter.get(
  "/orgs/:orgId/audit/stream",
  auditController.allowQueryTokenForSse,
  requireAuth,
  asyncHandler(auditController.handleStreamOrganizationAuditLogs)
);

auditRouter.patch(
  "/orgs/:orgId/audit/retention",
  requireAuth,
  asyncHandler(auditController.handleUpdateAuditRetentionPolicy)
);

auditRouter.get(
  "/orgs/:orgId/audit/export",
  requireAuth,
  asyncHandler(auditController.handleExportAuditLogs)
);
