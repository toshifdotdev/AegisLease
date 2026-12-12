# HTTP contract inventory

At audit time, the Express declarations contained **114 method/path registrations**. **84** have at least a method/path match in the checked-in OpenAPI document and **30** lack a matching method/path entry. OpenAPI contains **92** method/path entries across **80** paths. Express ALL counts as one registration. Parameter names are normalized. The two wildcard registrations have partial coverage for the documented methods. Matching verifies route presence only. Schemas, examples, business authorization and provider behavior need their own tests.

The entry column identifies router middleware only. Endpoint-specific checks include public routes, signed billing events, opaque bearer links, OAuth callbacks and controller authorization. No requests to a deployed service were made to build this inventory.

## Agents

Source `apps/api/src/modules/agents/agents.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| POST | `/api/projects/:projectId/agents` | Human or PAT | `handleCreateAgentIdentity` | Missing / different |
| GET | `/api/projects/:projectId/agents` | Human or PAT | `handleListProjectAgents` | Missing / different |
| DELETE | `/api/projects/:projectId/agents/:agentId` | Human or PAT | `handleRevokeAgentIdentity` | Missing / different |

## Audit

Source `apps/api/src/modules/audit/audit.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| GET | `/api/orgs/:orgId/audit` | Human or PAT | `handleListOrganizationAuditLogs` | Present |
| GET | `/api/orgs/:orgId/audit/verify` | Human or PAT | `handleVerifyOrganizationAuditChain` | Present |
| GET | `/api/orgs/:orgId/audit/stream` | Human or PAT | `allowQueryTokenForSse` | Present |
| PATCH | `/api/orgs/:orgId/audit/retention` | Human or PAT | `handleUpdateAuditRetentionPolicy` | Present |
| GET | `/api/orgs/:orgId/audit/export` | Human or PAT | `handleExportAuditLogs` | Present |

## Auth

Source `apps/api/src/modules/auth/auth.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| POST | `/api/auth/register` | Endpoint-specific | `handleRegisterUser` | Present |
| POST | `/api/auth/login` | Endpoint-specific | `handleLoginUser` | Present |
| POST | `/api/auth/refresh` | Endpoint-specific | `handleRefreshToken` | Present |
| GET | `/api/auth/verify-email` | Endpoint-specific | `handleVerifyEmail` | Present |
| POST | `/api/auth/forgot-password` | Endpoint-specific | `handleForgotPassword` | Present |
| POST | `/api/auth/reset-password` | Endpoint-specific | `handleResetPassword` | Present |
| POST | `/api/auth/resend-verification` | Human or PAT | `handleResendVerification` | Present |
| GET | `/api/auth/me` | Machine or human | `handleGetCurrentUser` | Present |
| POST | `/api/auth/2fa/enroll` | Human or PAT | `handleEnrollTwoFactor` | Present |
| POST | `/api/auth/2fa/confirm` | Human or PAT | `handleConfirmTwoFactor` | Present |
| POST | `/api/auth/2fa/disable` | Human or PAT | `handleDisableTwoFactor` | Present |
| POST | `/api/auth/2fa/sso` | Public (sign-in ticket) | `completeSsoTwoFactor` | Present |
| POST | `/api/auth/2fa/recovery-codes` | Human or PAT | `handleRegenerateRecoveryCodes` | Present |
| GET | `/api/auth/sessions` | Human or PAT | `handleListSessions` | Present |
| POST | `/api/auth/sessions/revoke-all` | Human or PAT | `handleRevokeAllSessions` | Present |
| GET | `/api/auth/oauth/:provider` | Endpoint-specific | `handleSocialOAuthAuthorize` | Present |
| GET | `/api/auth/oauth/:provider/callback` | Endpoint-specific | `handleSocialOAuthCallback` | Present |
| GET | `/api/auth/oidc/authorize` | Endpoint-specific | `handleOidcAuthorize` | Missing / different |
| GET | `/api/auth/oidc/callback` | Endpoint-specific | `handleOidcCallbackGet` | Missing / different |
| POST | `/api/auth/oidc/callback` | Endpoint-specific | `handleOidcCallbackPost` | Missing / different |
| DELETE | `/api/auth/sessions/:sessionId` | Human or PAT | `handleRevokeSession` | Present |
| GET | `/api/orgs/:orgId/members` | Human or PAT | `handleListOrgMembers` | Missing / different |
| PATCH | `/api/orgs/:orgId/members/:userId` | Human or PAT | `handleUpdateOrgMemberRole` | Present |
| DELETE | `/api/orgs/:orgId/members/:userId` | Human or PAT | `handleRemoveOrgMember` | Present |
| POST | `/api/orgs/:orgId/invites` | Human or PAT | `handleCreateOrgInvite` | Present |
| GET | `/api/orgs/:orgId/invites` | Human or PAT | `handleListOrgInvites` | Present |
| POST | `/api/orgs/:orgId/invites/:inviteId/resend` | Human or PAT | `handleResendOrgInvite` | Present |
| DELETE | `/api/orgs/:orgId/invites/:inviteId` | Human or PAT | `handleRevokeOrgInvite` | Present |
| POST | `/api/orgs/invites/accept` | Human or PAT | `handleAcceptOrgInvite` | Present |
| POST | `/api/orgs` | Human or PAT | `handleCreateOrganization` | Present |
| POST | `/api/orgs/:orgId/members` | Human or PAT | `handleAddOrganizationMember` | Present |
| POST | `/api/orgs/:orgId/tokens` | Human or PAT | `handleCreateCliApiToken` | Present |
| GET | `/api/orgs/:orgId/tokens` | Human or PAT | `handleListCliApiTokens` | Missing / different |
| DELETE | `/api/orgs/:orgId/tokens/:tokenId` | Human or PAT | `handleRevokeCliApiToken` | Present |
| POST | `/api/projects/:projectId/service-tokens` | Human or PAT | `handleCreateServiceToken` | Present |
| GET | `/api/projects/:projectId/service-tokens` | Human or PAT | `handleListServiceTokens` | Present |
| DELETE | `/api/projects/:projectId/service-tokens/:tokenId` | Human or PAT | `handleRevokeServiceToken` | Present |

## Billing

Source `apps/api/src/modules/billing/billing.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| POST | `/api/webhooks/dodo` | Endpoint-specific | `handleDodoWebhook` | Present |
| GET | `/api/orgs/:orgId/billing` | Human or PAT | `handleGetOrganizationBilling` | Present |
| POST | `/api/orgs/:orgId/billing/checkout` | Human or PAT | `handleCreateBillingCheckout` | Present |
| POST | `/api/orgs/:orgId/billing/portal` | Human or PAT | `handleCreateBillingPortal` | Present |

## Burn

Source `apps/api/src/modules/burn/burn.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| POST | `/api/burn` | Endpoint-specific | `optionalAuth` | Present |
| GET | `/api/burn/:token/meta` | Endpoint-specific | `handlePeekBurnLinkMetadata` | Present |
| POST | `/api/burn/:token/consume` | Endpoint-specific | `handleConsumeBurnLink` | Present |

## Canary

Source `apps/api/src/modules/canary/canary.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| ALL | `/api/canary/:rawToken*` | Endpoint-specific | `handleTriggerCanaryTrap` | Partial (wildcard) |
| POST | `/api/canaries` | Human or PAT | `handleCreateCanarySecret` | Present |
| GET | `/api/projects/:projectId/canaries` | Human or PAT | `handleListProjectCanaries` | Present |
| GET | `/api/canaries/:canaryId/trips` | Human or PAT | `handleListCanaryTrips` | Present |
| POST | `/api/canaries/:canaryId/acknowledge` | Human or PAT | `handleAcknowledgeCanaryTrip` | Present |
| DELETE | `/api/canaries/:canaryId` | Human or PAT | `handleRemoveCanary` | Present |

## Jit

Source `apps/api/src/modules/jit/jit.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| POST | `/api/access-requests` | Human or PAT | `handleCreateAccessRequest` | Present |
| GET | `/api/projects/:projectId/access-requests` | Human or PAT | `handleListProjectAccessRequests` | Present |
| POST | `/api/access-requests/:requestId/review` | Human or PAT | `handleReviewAccessRequest` | Present |
| POST | `/api/access-requests/:requestId/claim` | Human or PAT | `handleClaimAccessRequestCredentials` | Present |

## Leases

Source `apps/api/src/modules/leases/lease.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| POST | `/api/projects` | Human or PAT | `handleCreateProject` | Present |
| POST | `/api/projects/:projectId/db-targets` | Human or PAT | `handleRegisterDatabaseTarget` | Present |
| POST | `/api/leases` | Machine or human | `handleIssueDynamicLease` | Present |
| POST | `/api/leases/:leaseId/heartbeat` | Machine or human | `handleRecordLeaseHeartbeat` | Present |
| POST | `/api/leases/:leaseId/renew` | Machine or human | `handleRenewLease` | Present |
| GET | `/api/projects/:projectId/leases` | Human or PAT | `handleListProjectLeases` | Present |
| POST | `/api/leases/:leaseId/revoke` | Machine or human | `handleRevokeSingleLease` | Present |
| POST | `/api/projects/:projectId/kill-switch` | Human or PAT | `handleTriggerProjectKillSwitch` | Present |
| POST | `/api/projects/:projectId/db-targets/:targetId/rotate` | Human or PAT | `handleRotateDatabaseTarget` | Missing / different |
| GET | `/api/leases/:leaseId/usage` | Human or PAT | `handleLeaseUsage` | Missing / different |
| GET | `/api/projects/:projectId/agent-usage` | Human or PAT | `handleAgentUsage` | Missing / different |

## Mcp

Source `apps/api/src/modules/mcp/mcp.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| POST | `/api/mcp` | Machine or human | `handleMcpHttpMessage` | Missing / different |

## Proxy

Source `apps/api/src/modules/proxy/proxy.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| POST | `/api/leases/scoped-proxy` | Machine or human | `handleIssueScopedProxyLease` | Present |
| ALL | `/api/proxy/:proxyToken` | Endpoint-specific | `handleProxyForward` | Present |
| ALL | `/api/proxy/:proxyToken/*` | Endpoint-specific | `handleProxyForward` | Partial (wildcard) |

## Saml

Source `apps/api/src/modules/saml/saml.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| POST | `/api/orgs/:orgId/saml/config` | Human or PAT | `handleConfigureSaml` | Missing / different |
| GET | `/api/orgs/:orgId/saml/config` | Human or PAT | `handleGetSamlConfig` | Missing / different |
| DELETE | `/api/orgs/:orgId/saml/config` | Human or PAT | `handleDeleteSamlConfig` | Missing / different |
| GET | `/api/auth/saml/:orgId/metadata` | Endpoint-specific | `handleGetSpMetadata` | Missing / different |
| GET | `/api/auth/saml/:orgId/login` | Endpoint-specific | `handleStartSamlLogin` | Missing / different |
| POST | `/api/auth/saml/:orgId/acs` | Endpoint-specific | `handleConsumeSamlResponse` | Missing / different |
| POST | `/api/orgs/:orgId/scim/tokens` | Human or PAT | `handleCreateScimToken` | Missing / different |
| GET | `/api/orgs/:orgId/scim/tokens` | Human or PAT | `handleListScimTokens` | Missing / different |
| DELETE | `/api/orgs/:orgId/scim/tokens/:tokenId` | Human or PAT | `handleRevokeScimToken` | Missing / different |

## Sandbox

Source `apps/api/src/modules/sandbox/sandbox.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| POST | `/api/sandbox/lease` | Endpoint-specific | `handleIssueSandboxLease` | Present |
| POST | `/api/sandbox/query` | Endpoint-specific | `handleExecuteSandboxQuery` | Present |
| POST | `/api/sandbox/leases/:leaseId/kill` | Endpoint-specific | `handleKillSandboxLease` | Present |
| GET | `/api/sandbox/audit` | Endpoint-specific | `handleGetSandboxAuditTrail` | Present |

## Scim

Source `apps/api/src/modules/scim/scim.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| GET | `/scim/v2/ServiceProviderConfig` | Endpoint-specific | `handleGetServiceProviderConfig` | Missing / different |
| GET | `/scim/v2/Users` | SCIM bearer | `handleListUsers` | Missing / different |
| GET | `/scim/v2/Users/:id` | SCIM bearer | `handleGetUser` | Missing / different |
| POST | `/scim/v2/Users` | SCIM bearer | `handleCreateUser` | Missing / different |
| PUT | `/scim/v2/Users/:id` | SCIM bearer | `handleUpdateUser` | Missing / different |
| PATCH | `/scim/v2/Users/:id` | SCIM bearer | `handlePatchUser` | Missing / different |
| DELETE | `/scim/v2/Users/:id` | SCIM bearer | `handleDeleteUser` | Missing / different |

## Vault

Source `apps/api/src/modules/vault/vault.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| GET | `/api/orgs/:orgId/projects` | Machine or human | `handleListOrgProjects` | Present |
| PATCH | `/api/projects/:projectId/environments/:envName` | Human or PAT | `handleUpdateEnvironmentPolicy` | Present |
| POST | `/api/secrets` | Human or PAT | `handleUpsertSecret` | Present |
| POST | `/api/secrets/bulk-import` | Human or PAT | `handleBulkImportSecrets` | Present |
| DELETE | `/api/secrets/:secretId` | Human or PAT | `handleDeleteSecret` | Present |
| GET | `/api/projects/:projectId/environments/:envName/secrets` | Machine or human | `handleListEnvironmentSecrets` | Present |
| GET | `/api/projects/:projectId/environments/:envName/export` | Machine or human | `handleExportEnvironmentSecrets` | Present |
| GET | `/api/projects/:projectId/secrets/compare` | Human or PAT | `handleCompareEnvironments` | Present |
| POST | `/api/secrets/personal-overrides` | Human or PAT | `handleUpsertPersonalOverride` | Present |
| GET | `/api/projects/:projectId/environments/:envName/personal-overrides` | Human or PAT | `handleListPersonalOverrides` | Present |
| DELETE | `/api/secrets/personal-overrides/:overrideId` | Human or PAT | `handleDeletePersonalOverride` | Present |
| GET | `/api/secrets/:secretId/reveal` | Machine or human | `handleRevealSecret` | Present |
| POST | `/api/secrets/:secretId/rollback` | Human or PAT | `handleRollbackSecret` | Present |
| POST | `/api/leases/env-bundle` | Machine or human | `handleIssueEnvBundleLease` | Present |
| POST | `/api/orgs/:orgId/rotate-kek` | Human or PAT | `handleRotateMasterKek` | Present |

## Webhooks

Source `apps/api/src/modules/webhooks/webhook.routes.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| POST | `/api/projects/:projectId/webhooks` | Human or PAT | `handleCreateProjectWebhook` | Present |
| GET | `/api/projects/:projectId/webhooks` | Human or PAT | `handleListProjectWebhooks` | Present |
| GET | `/api/projects/:projectId/webhooks/:webhookId/deliveries` | Human or PAT | `handleListWebhookDeliveries` | Present |
| DELETE | `/api/projects/:projectId/webhooks/:webhookId` | Human or PAT | `handleDeleteProjectWebhook` | Present |
| PATCH | `/api/projects/:projectId/webhooks/:webhookId` | Human or PAT | `handleUpdateProjectWebhook` | Present |
| POST | `/api/projects/:projectId/webhooks/:webhookId/rotate-secret` | Human or PAT | `handleRotateWebhookSecret` | Present |
| POST | `/api/projects/:projectId/webhooks/:webhookId/test` | Human or PAT | `handleSendTestWebhook` | Present |
| POST | `/api/projects/:projectId/webhooks/:webhookId/deliveries/:deliveryId/retry` | Human or PAT | `handleRetryWebhookDelivery` | Present |

## Platform

Source `apps/api/src/app.ts`.

| Method | Path | Entry | Handler | OpenAPI |
|---|---|---|---|---|
| GET | `/metrics` | Endpoint-specific | `Inline / controller` | Present |
| GET | `/api/health` | Endpoint-specific | `Inline / controller` | Present |
| GET | `/api/openapi.json` | Endpoint-specific | `Inline / controller` | Present |

## Wildcard reconciliation

The five documented proxy verbs on `/api/proxy/{proxyToken}/{subPath}` resolve to the Express wildcard route. The documented canary GET resolves to the canary wildcard. All six specification entries have a code path. Additional wildcard methods and responses still need contract review.
