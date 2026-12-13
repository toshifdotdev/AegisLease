# Plans and what each one includes

Each workspace has its own plan. Every limit below counts across the whole workspace, over all of its projects. The numbers come from `PLAN_QUOTAS` in `packages/shared/src/index.ts`. The API enforces them, and the pricing page and the console's Billing page read them from the same place.

## Prices

| | Spark | Ward | Shield | Citadel |
|---|---:|---:|---:|---:|
| Monthly, USD | 0 | 29 | 99 | 249 |
| Yearly, USD (per month) | 0 | 288 (24) | 948 (79) | 2,388 (199) |

## Limits

| Limit | Spark | Ward | Shield | Citadel | Checked when |
|---|---:|---:|---:|---:|---|
| Seats | 3 | 5 | 15 | 50 | Adding a member, sending or accepting an invite, SAML and SCIM provisioning |
| Projects | 2 | 5 | 20 | Unlimited | Creating a project |
| Secrets per project | 25 | 150 | 1,000 | 100,000 | Creating a secret, bulk import, planting a canary |
| PostgreSQL databases | 1 | 3 | 10 | Unlimited | Registering a database, direct or behind a connector. The sandbox doesn't count |
| Longest lease | 1 hour | 4 hours | 24 hours | 7 days | Issuing and renewing any lease, including approved access requests. Longer requests are shortened, not refused |
| Canary keys | 1 | 10 | 50 | Unlimited | Planting a canary |
| Audit history | 1 year | 1 year | 3 years | 10 years | Choosing a retention period |

"Unlimited" is a ceiling of 1,000 or more in `PLAN_QUOTAS`. Citadel teams that need more than 50 seats can ask; a per-workspace seat limit above the plan's isn't built yet.

## Features

### Every plan

- Encrypted vault, personal overrides, drift view and burn-after-reading links
- Dynamic PostgreSQL leases, including grants of approved existing roles
- Private-network connector for databases that aren't reachable from the internet
- Signed revocation receipts and alerts when a revocation can't be confirmed
- Revocation drills on demand
- Kill switch with a preview of what it ends, and expiring-soon notices
- MCP server, its read-only mode, and the read-only SQL tool `aegis_query`
- Break-glass access requests with one approver
- Hash-chained audit log, verification, live stream and JSONL or CEF export
- CLI and CI service tokens
- Admin password rotation with rollback, for directly connected databases
- Google and GitHub sign-in, two-factor authentication, session management
- Exporting your data and deleting projects, workspaces and accounts

### Ward and above

- AI proxy tokens, with spend caps, response scrubbing, labels, refusal accounting and the spend forecast
- Signed webhooks, including the Slack and Teams review links for access requests

### Shield and above

- Revocation drills on a schedule
- Approval policies: named emergency approvers and two approvals for production
- Workspace key rotation
- Workspace SAML sign-in

### Citadel

- SCIM 2.0 directory provisioning

## Free workspaces

Because limits are per workspace, the free limits would multiply with every new free workspace. A person can create a new workspace only while they own no free one (`FREE_WORKSPACES_PER_OWNER` is 1). To create another, they upgrade the free one or delete it. Only workspaces where they are an owner count, including a paid workspace that moved back to Spark. Being a member of someone else's workspace doesn't count, and nothing already owned is taken away.

## Moving to a lower plan

Nothing is deleted when a workspace moves down.

- **Over a limit:** existing projects, secrets, databases, members and canaries stay. Nothing new of that kind can be added until the workspace is back under the limit.
- **AI proxy tokens:** tokens already issued work until they expire. New ones need Ward.
- **Webhooks:** they stay listed and can be paused or deleted, but nothing is sent to them, and they can't be edited, tested or re-keyed.
- **Scheduled drills:** the schedule is kept but doesn't run. It can be turned off, and drills still run on demand.
- **Approval policies:** a saved policy keeps applying, because removing it silently would weaken production approvals. An owner can clear it, but can't add people or turn two approvals back on.
- **Audit history:** the saved retention period stays, so a plan change never prunes entries. A longer period can't be chosen.
- **Lease length:** new leases and renewals use the new plan's maximum. Running leases keep their end time.

## Where this is enforced

| Gate | Code |
|---|---|
| Counted limits | `lockWorkspacePlan` in `apps/api/src/modules/billing/plan-lock.ts`, called inside the create transaction so a plan change and a create can't interleave |
| Feature checks | `assertPlanFeature` in the same file, which names the lowest plan with the feature in the 403 `PLAN_QUOTA_EXCEEDED` message |
| Webhook sending | `dispatchProjectWebhooks` only selects webhooks of workspaces whose plan includes them |
| Scheduled drills | `runDueRevocationDrills` only selects databases in workspaces whose plan includes them |
| Free workspaces | `createOrganization` in `apps/api/src/modules/auth/auth.service.ts`, under a lock on the user row |
| SAML and SCIM | `allowSaml` and `allowScim` checks in the SAML and SCIM services. Setup also passes `requireIsolatedDirectoryTest` in `apps/api/src/modules/auth/enterprise-directory.ts`, which refuses it outside the test suite until the directory test in the launch checklist passes |

The integration tests in `apps/api/test/plan-entitlements.test.ts` and `apps/api/test/billing.test.ts` cover the feature checks, the downgrade behaviour, the workspace-wide canary count and the free-workspace rule.
