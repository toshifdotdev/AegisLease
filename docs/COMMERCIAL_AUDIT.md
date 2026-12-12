# AegisLease commercial readiness audit

**Decision on 3 December 2026 — NO-GO for a paid multi-tenant launch.** The first customer would entrust the service with credentials that can create database users. Before accepting that trust, demonstrate on an isolated target that access ends on time, including an already-open connection, and that a restored broker agrees with the target about who still has access. The Phase 1 baseline subsequently verified live-session termination by the project kill switch. Phase 2 adds durable issuance and cleanup, target inventory, and integration tests for held-open expiry, interruption and target outages. The Phase 2 Docker run passed 116 tests and the fresh migration drift check. A full backup restore and staging validation remain open.

The branch contains defensive repairs and regression coverage. It also holds enterprise directory sign-in and provisioning outside tests. A tenant-controlled identity provider was able, by code design, to identify an existing global account by email. A session for that account could reach other memberships. Holding these paths is the appropriate release decision even if it postpones the Citadel offer. There is no incident evidence in this audit. If any pre-fix deployment enabled the integration, an operator should review its identity activity and existing sessions.

Baseline `33dfc75`. Changes are in the separate checkout on `audit/commercial-readiness`. No production operations, charges, customer data access, package publication, push or merge took place. Evidence below distinguishes executed checks, source inspection and proposed acceptance tests.

## Product and feature inventory

AegisLease combines a workspace secret vault with expiring credentials for PostgreSQL and an HTTP proxy for using an upstream secret. A Next.js client, CLI, SDK, MCP server and GitHub Action consume a TypeScript/Express API. Prisma/PostgreSQL stores identities, memberships, key envelopes, versions, leases and audit records. Redis and BullMQ hold revocation state, budgets, ephemeral capabilities and scheduled work. A second PostgreSQL instance serves the public demo. The Prisma schema contains 22 models.

| Customer workflow | Implementation traced | What is still needed to accept it |
|---|---|---|
| Account setup and recovery | Email registration, verification, password recovery, TOTP, session list and revocation. Social and deployment OIDC callbacks are separate paths. | Deliver and redeem staging messages, check rotated refresh sessions, challenge/error states and verified claims with each enabled provider. |
| Workspace and team | Organization creation, owner/admin/developer/reader roles, membership changes, email invite, resend, revoke and accept. PATs are organization-bound. | Two real synthetic workspaces. Verify accept at the seat boundary, concurrent role changes, last-owner protection and continued access to independent memberships. |
| Vault | Projects have dev, staging and prod environments. The API supports create/update, version reveal, rollback, deletion, tags, folders, environment comparison, dotenv import/export and personal overrides. | Verify role-by-environment rules through UI and CLI, especially imports, reveal, rollback, deletion and recovery. Check version history when an update races with rollback or key rotation. |
| Database access | Register a PostgreSQL target, issue a dynamic role, renew, heartbeat, revoke, list, bulk kill and rotate the backing credential. A public sandbox uses a separate target. | Rehearse a role lifecycle on a disposable database, including a live connection at expiry, worker restart, network loss during revoke, orphan detection and isolation of the public sandbox. |
| CI and agents | Organization PAT, project/environment service token, agent registry, usage, SDK, CLI, stdio/HTTP MCP and the repository GitHub Action. | Clean consumer install, token revocation on an active workflow and a CI run from a separate synthetic project. Package manifests currently constrain distribution. |
| Proxy | Paid scoped proxy issuance, method/path restrictions, request count, RPM, dollar caps metered on provider token usage (reserve, then settle) or a fixed price per request, SSE forwarding and revocation. | Confirm approved upstream destinations and network policy, token limits during Redis failover, cancellation/timeout of stalled upstreams and behavior on downgrade. |
| Temporary sharing and approval | Burn link creation and one-time consumption, JIT request/approval/claim, canary creation and trigger. | Exercise simultaneous legitimate claims, link previews and failure delivery with staging Redis/email. A consumed burn link should remain consumed after recovery. A restore or duplicate action is inappropriate for this capability. |
| Audit and notifications | Hash-linked per-tenant history, verification, stream, JSONL/CEF export, retention, project webhooks and signed external delivery. | Compare a restored ledger with an independent checkpoint, test a slow export alongside lease traffic, verify webhook retries and make redelivery visible to operators. |
| Billing and enterprise | Dodo checkout, portal, signed webhook, workspace plan and usage. Existing SAML/SCIM source is held. Operator-configured KMS and OIDC are deployment-wide. | Dodo test-mode lifecycle and product catalog reconciliation. Vetted tenant identity design and provider interoperability before making an enterprise sign-in commitment. |

The API inventory identifies each registered method/path, router entry guard, handler and OpenAPI coverage. Of 114 registrations, 84 match at least part of the published contract and 30 have no matching entry. Wildcard methods account for partial matches. A route declaration or a compiled page supplies structural evidence only. [HTTP contract inventory](API_INVENTORY.md)

## Market, customer fit and packaging

The best initial buyer hypothesis is a small engineering team with PostgreSQL, a CI pipeline and recurring short-term access requests. The pilot task is specific enough to observe: connect a disposable target, issue a read-only role, connect from a real client, revoke it and confirm that the session ended. Record time to first successful connection and to verified revocation. This audit had no customer interviews, conversion data or support-cost measurements.

| Alternative | Buyer and product | Public commercial evidence | Implication for AegisLease |
|---|---|---|---|
| Doppler | Developer teams distributing configuration and managing secret changes. Team includes environment roles, rotation and SAML. | Developer includes three users and charges $8/month for each extra human. Team lists $21/user/month. Non-human identities are free. [Pricing](https://www.doppler.com/pricing) | At five people, Developer is $16/month and Team is $105/month. Ward is $24/month. The buyer's requirements determine which comparison applies. |
| Infisical | Teams that want broad integrations, workspace vaults and more advanced access controls. | Free includes five human or machine identities and unlimited projects. Pro lists $20 annually billed equivalent or $23 monthly per identity. Advanced lists $40 or $46 and includes dynamic secrets. Enterprise includes SCIM. [Pricing](https://infisical.com/pricing) | Spark's single seat makes collaborative evaluation harder. Its included PostgreSQL target gives an individual a specific reason to try it. Tool count alone is a weak reason to switch. |
| StrongDM | Infrastructure teams authorizing access across protocols, with approvals and session recording. | The published StrongDM offering describes a per-user model and directs buyers to sales. The reviewed material supplies no dollar quote. [Product pricing](https://www.strongdm.com/pricing/) | A PostgreSQL-focused pilot can compete on setup and transparency. Session recording and broad protocol coverage matter to a different buying decision. |
| HashiCorp Vault / HCP Vault Dedicated | Platform teams operating a general-purpose secrets system with dynamic database credentials. | Managed cluster pricing varies by tier, cluster size and region. Production tiers can also have a client charge. [Database engine](https://developer.hashicorp.com/vault/docs/secrets/databases) · [HCP tiers and billing](https://developer.hashicorp.com/vault/cloud/get-started/deployment-considerations/tiers-and-features) | A universal cluster-cost or savings claim is unsupported. Compare a specific customer's managed or self-hosted configuration and staff time. |

Practitioners describe confusion across environments, shared dotenv files and concern about production changes. This supports testing a guided first connection and persistent environment labels. The comments are anecdotes and provide no estimate of market size, purchasing intent or willingness to pay. [Practitioner discussion](https://www.reddit.com/r/devops/comments/1y8iiug/how_are_you_managing_secrets_across_multiple/)

## Prices, entitlements and unit economics

| Effective capability or limit | Spark | Ward | Shield | Citadel | Enforcement and caveat |
|---|---:|---:|---:|---:|---|
| Monthly price, USD | 0 | 24 | 69 | 249 | Shared price catalog. Dodo requires matching operator-configured products. |
| Annual invoice, USD | 0 | 228 | 708 | 2,388 | Monthly equivalents 0, 19, 59 and 199. |
| Seats | 1 | 5 | 15 | 10,000 | Direct membership creation and invite acceptance recheck the current tier under a workspace lock. Outstanding invite reservations still need concurrency testing. |
| Projects | 2 | 5 | 20 | 10,000 | Current tier, count and insert share one transaction on the create path. |
| Secrets per project | 25 | 150 | 1,000 | 100,000 | Single write and bulk import use the same workspace lock. Existing keys may be updated above a reduced cap. |
| Customer database targets | 1 | 3 | 10 | 1,000 | Registration counts customer targets inside the write transaction. Sandbox targets are excluded consistently with billing usage. |
| Maximum lease TTL | 1 hour | 4 hours | 24 hours | 7 days | Request, target and environment policy may lower it. Test actual cutoff on the target. |
| Canary keys | 1 | 10 | 50 | 10,000 | Counted across the workspace under the plan lock, before the decoy is planted and again before the canary row is written. |
| Longest audit retention | 1 year | 1 year | 3 years | 10 years | Checked when the period is changed. A longer period saved on a higher plan is kept after a downgrade, so a plan change never prunes. |
| Scoped secret proxy issuance | — | Yes | Yes | Yes | Server checks the organization's tier. Proxy leases issued before a downgrade run until they expire. |
| Webhooks, including Slack and Teams review links | — | Yes | Yes | Yes | Create, edit, test, re-key and retry check the tier. Dispatch skips workspaces below Ward; pausing and deleting stay open. |
| Scheduled revocation drills | — | — | Yes | Yes | Enabling or shortening a schedule checks the tier. The scheduler skips workspaces below Shield. On-demand drills run on every plan. |
| Approval policies (named emergency approvers, two production approvers) | — | — | Yes | Yes | Adding approvers or turning on two approvals checks the tier. A saved policy keeps applying after a downgrade and can be cleared. |
| Workspace KEK rotation | — | — | Yes | Yes | Server-side permission plus tier check. Deployment root recovery is a separate operator procedure. |
| Free workspaces per owner | 1 | — | — | — | Creating a workspace is refused while the person owns a Spark workspace, under a lock on the user row. |
| MCP, read-only SQL, connector, receipts, on-demand drills, JIT requests, DB admin credential rotation, audit export | Yes | Yes | Yes | Yes | Included on every plan. Each action enforces its own role permissions. |
| Workspace SAML sign-in / SCIM writes | — | — | — | On hold | Intended Citadel entitlement. Production flow blocked. Existing SCIM credential authentication also rechecks current tier. |
| KMS auto-unseal and custom OIDC | Deployment | Deployment | Deployment | Deployment | Operator configuration controls availability across the installation. |

The full plan reference, including downgrade behaviour, is [PLANS.md](PLANS.md).

**Pricing decision.** Retain current prices during the pilot. Ward covers five people for $4.80 per seat at full utilization on monthly billing. At a hypothetical 70% contribution margin, its annual plan leaves $5.70 per workspace-month for variable infrastructure, provider fees and attributable support. Shield leaves $17.70 on annual billing under the same assumption. These are spending ceilings, not measured margins. Capture target connections, jobs, database and Redis capacity, egress, email and support minutes by workspace. Spark has real costs even with zero revenue. A second trial seat or a guided joint evaluation deserves an experiment after the controls hold. Citadel's size limits and enterprise claims need capacity and identity evidence.

The pricing page now uses actual AegisLease rates and team size. The unsupported industry dollar matrix and savings projections were removed. No plan price changed. Approval is needed for changes to tier boundaries, grace periods, SLAs, trials or overage policy.

## Security and tenant isolation

Severity describes the potential effect of the source behavior. “Repaired in branch” distinguishes implementation from verification in a deployed environment.

| Severity / status | Root cause and customer impact | Remediation and outstanding evidence |
|---|---|---|
| **Critical · contained** | A workspace's SAML provider could link an asserted email to a global user and issue a generally usable session. A user can hold unrelated memberships. | Block workspace SAML configuration, login and callbacks outside isolated tests. Existing sessions are a separate exposure if this was ever deployed. Require organization-scoped identity and session provenance before reopening. |
| **High · contained** | SCIM provisioning altered global user attributes or account state in response to a tenant directory action. Deactivation could affect another workspace. | Block directory writes and token issuance. Keep controlled inspection/revocation for operators. Current plan is checked when accepting an existing token. Test one subject in two independently administered directories. |
| **High · repaired in branch** | Machine principals could pass human-style role checks on routes beyond their intended scope. Leases lacked issuing-token ownership. | Default-deny route entry for service tokens. Opt-in routes verify scoped organization/project/environment as applicable. Lease renew, revoke and heartbeat use the issuing token. Legacy null-owner leases cannot be adopted by a machine. Focused tests cover the ownership decisions. |
| **High · repaired in branch** | Direct membership addition did not apply the owner-grant rule used by invitations. Removing a member revoked global refresh sessions. | Owner-only grant through direct addition, workspace-bound PAT revocation, current membership checks on subsequent workspace access. Updated integration scenario includes refresh followed by denial in the removed workspace. Database execution outstanding. |
| **High · protective change** | Email-based global account linking accepted provider responses without explicit verification in the reviewed OIDC/Microsoft flows. | Require a verified email claim. Some Microsoft configurations omit it and will fail to sign in. Move to issuer-and-subject binding or separately verified linking before advertising broad support. [OpenID Connect](https://openid.net/specs/openid-connect-core-1_0.html) · [Microsoft claims](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference) |
| **High · repaired in branch** | Some production boot paths admitted development crypto material, incomplete KMS setup or the local email fallback. | Validate the effective unwrapped key, refuse incomplete provider configuration and require production mail credentials. Exercise a real staging KMS unwrap and independent restore with historical key versions. |
| **High · repaired in branch** | Proxy and webhook destinations could be chosen without operator approval. | The API requires an approved project and origin at creation and delivery. Proxy approval also binds the environment. HTTP delivery connects to the configured IP, verifies HTTPS against the origin hostname and refuses redirects. Deploy corresponding network rules and validate them before hosted use. |
| **High · open** | At the audit baseline, PostgreSQL role creation preceded the metadata insert. Phase 2 persists provisioning intent, tags newly created roles and retries unfinished cleanup. Password expiry by itself does not terminate a session that is already connected. | Persist a provisioning intent, reconcile both directions, and verify session termination. Run with an isolated target and interrupted worker before accepting customer credentials. |
| **High · partial** | An older Dodo lifecycle event could overwrite a later cancellation. Passive update events and metadata fallback could grant paid status. | Serialize entitlement changes, check creation time, customer and subscription, require a mapped product and deduplicate signed events. Five focused decision tests passed. First events on legacy rows, tied timestamps, ignored events and missing provider deliveries still need provider reconciliation and alerting. [Dodo webhooks](https://docs.dodopayments.com/developer-resources/webhooks) |
| **Medium · partial** | Read/count/write gaps permitted concurrent creations to exceed caps. Delayed invites could outlive a downgrade. | Workspace locking for projects, targets, secrets and membership acceptance. Acceptance also claims the still-valid invite atomically. Stress the limits on PostgreSQL. Outstanding invite reservation, last-owner races and other mutation paths remain to be exercised. |
| **Medium · partial** | A fixed scan window could overlook overdue leases and a delayed expiry job could act after renewal. | Filter for overdue candidates before limiting, and recheck the persisted expiry in delayed work. Test watchdog/renew races, competing workers and queue loss with live connections. |
| **Low · repaired in branch** | Some form fields and mobile navigation controls lacked accessible labels. | Added label associations and names. Screen-reader, keyboard, zoom, contrast and touch acceptance remains outstanding. |

The design for reopening enterprise identity should key a federated identity by organization, provider, issuer and immutable subject. Store membership lifecycle and directory-owned display attributes per workspace. Carry the organization and authentication source through access and refresh tokens and enforce them on every entry path. Require independent proof before linking to an existing account. Historical email equality is insufficient for backfill. Rehearse the rollout with one human in two tenants, conflicting email claims, deprovisioning in one tenant, downgrade, provider change and session revocation. This is a design decision and acceptance plan, not an implemented replacement.

The review used OWASP's application and API risk categories to organize checks of object authorization, trust boundaries, authentication, request validation and business operations. No formal ASVS certification, penetration-test attestation or legal compliance opinion follows from this work. Cloud IAM, production TLS, actual egress rules, secrets redaction in deployed logs and the ultimate retention of backups remain unverified. [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) · [OWASP API Security](https://owasp.org/API-Security/) · [OWASP Top 10](https://owasp.org/Top10/)

### Item 3 operator configuration and remaining review

With `AEGIS_EGRESS_MODE=public` (the default), customers add webhook receivers and proxy upstreams themselves: each must be an `https://` hostname that resolves only to public internet addresses, checked and pinned again on every request ([FEATURES_DEEP_DIVE.md](FEATURES_DEEP_DIVE.md)). Operator routes take precedence in that mode, and are the only way through with `AEGIS_EGRESS_MODE=allowlist`. The rest of this section describes those routes.

Set `AEGIS_HTTP_EGRESS_ROUTES` on the API and any worker that delivers webhooks. The JSON keys are project IDs. Each project can contain `proxy` maps keyed by `dev`, `staging` or `prod`, and a `webhook` map for project-wide delivery. Each map uses the exact HTTPS origin as its key and one operator-verified public IP as its value. Include the port for nondefault HTTPS ports. Entries approve an origin and its paths. Approve only origins authorized to receive that project's payloads or the specified environment's credentials.

In allowlist mode the default `{}` denies delivery. Inventory saved webhooks and active proxy leases before deploying the policy, and add approvals for the destinations that should remain usable. Every attempt checks the current settings, including retries and leases issued before this change. Distribute route updates to all API and worker processes together, and update deployment egress rules to match.

JIT claim checks now require current workspace membership and an active, matching lease. Personal override deletion checks the owning workspace and its environment write role. Service-token environment checks and PAT workspace checks reject missing scope.

The disposable local run passed 153 API tests across 25 files, including 17 new authorization and HTTP destination checks. It skipped the PostgreSQL route test that requires distinct container IPs. All six migrations applied with zero schema drift, and the API typecheck and production Compose configuration check passed. An earlier run passed the assertions but exited with a Redis connection rejection during Phase 2 teardown. The fresh run exited successfully and removed its containers and network.

PostgreSQL targets now belong to one environment within their project. Registration requires `environment` (`dev`, `staging`, or `prod`). Migration `20261209000000_database_target_environment` adds a nullable binding and leaves all saved customer targets unassigned. It preserves connector material, leases, and audit history. The platform-owned public sandbox uses its designated `dev` environment.

An admin can assign an existing customer target in the dashboard or send `POST /api/projects/{projectId}/db-targets/{targetId}/assign-environment` with `{"environment":"staging"}` after checking the underlying database. The first assignment is audited. A retry for the same environment succeeds, and changing the assignment requires disconnecting and registering again. Apply the migration and bring all API instances onto the new code before allowing issuance. An old instance could still use the previous project-wide rules during a mixed-version rollout.

Direct issuance and JIT requests require an available target in the selected environment. Automatic selection considers only targets in that environment. Legacy PostgreSQL credentials already delivered remain valid until expiry, revocation, or an existing heartbeat timeout. The API refuses renewal, heartbeat and unclaimed JIT credentials while the target is unassigned or belongs to a different environment. A matching assignment restores those operations for leases that are still active. Revocation, expiry, connector rotation, inventory and disconnect remain available for unassigned targets. Revoke older leases before assigning if the target needs immediate separation from prior grants.

The environment-binding rehearsal applied the migration to a pre-existing target and active lease record, preserving both and rejecting an environment absent from the target’s project. The internal-network run passed 157 tests across 26 files, including successful connections to two distinct PostgreSQL targets, denial in both cross-environment directions, revocation of an open legacy session, and cleanup of an unassigned target. The previously skipped route check connected to an approved PostgreSQL destination and denied the vault IP. All seven migrations applied with zero schema drift. The API and dashboard typechecks passed.

## Reliability, scale and operating the service

| Area | What the repository shows | Release evidence required |
|---|---|---|
| Schema and rollout | The tracked initial migration created 12 tables while the application expects 22 models. The branch restores the missing historical evolution and adds nullable lease-owner and billing-event fields. CI now exercises versioned migrations on a fresh PostgreSQL service and checks drift. Compose/Helm still contain schema-push paths. | Rehearse three distinct cases: empty DB, last tracked migration, and a restored database previously deployed with schema push. Compare tables, indexes, existing data, migration history and Prisma diff. Only baseline migrations positively identified as already reflected in that database. Keep a restorable pre-change snapshot. |
| Availability | PostgreSQL and Redis share state across replicas. The API's health endpoint reports process liveness. Retention and overdue sweeps are scheduled by processes. The Helm chart includes sample database credentials/configuration, a pre-install migration hook that depends on its database, and no HPA template in the inspected chart. | Use operator-managed secrets, production service endpoints and separate dependency readiness. Rehearse fresh install, upgrade and rollback. Test two API/workers under queued expiry, one replica loss, a Redis outage and a primary failover. Record audit/lease consistency, pool saturation and queue lag. |
| Performance | Audit recording takes an organization-level advisory lock. Target role DDL uses a lock. A large export can load up to 100,000 entries, and non-SSE proxy responses are buffered. Workspace quota locking trades write concurrency within one workspace for consistent enforcement. | Exercise one busy workspace alongside a quiet one. Measure p50/p95/p99 issue/revoke and dashboard latency, time to revoke a live connection, oldest due job, queue backlog, memory and DB connection count. Run mixed workloads at observed pilot volume, then a burst. No numeric production capacity is established. |
| Data recovery | PostgreSQL, Redis, deployment keys and customer targets have distinct recovery points. A valid audit hash chain is compatible with a truncated historical snapshot. A restored Redis snapshot can revive an already consumed capability. | Restore a backup into isolation, compare independent audit checkpoints and role inventory, exercise old and new key versions, invalidate uncertain ephemeral grants and measure RPO/RTO. Keep credentials and backup material independently recoverable. |
| Billing and email | Email setup is now required for production boot. Successful provider acceptance, delivery and mailbox receipt are distinct. Dodo retries do not cover missing events forever. The application records past-due state while retaining the existing tier. | Test message delivery, link expiry, renewal, failure, cancellation, duplicate and delayed events using synthetic accounts. Compare the provider subscription with the local plan after each step. Define grace, retry and manual reconciliation ownership before charging. |
| Monitoring and support | Request IDs, logs, metrics, audit history and webhook records exist. Alert delivery, ownership, paging and customer response times were not demonstrated. | Trigger and acknowledge alerts for overdue lease, failed revoke, backlog, dependency outage and failed billing reconciliation. Designate incident and customer support owners. Keep diagnostics free of upstream credentials, DSNs, opaque links and tokens. |
| Supply chain and operating cost | Package lock and Docker/CI files exist. The web build uses Next.js 14.2.35 and build-time Google font downloads. A registry advisory scan could not resolve the npm endpoint. No root license file was found. | On a connected clean runner, run npm audit, image/SBOM and license review, resolve applicable findings, choose a supported Next.js release and test the upgrade. Verify rights and package contents before public release. [Next.js support policy](https://nextjs.org/support-policy) |

The public sandbox must be operationally separate from the control plane and paid customer targets. A chart with multiple API replicas still depends on its data services and workers. A CI microbenchmark characterizes its harness only. The repository's benchmark numbers were not reproduced in this audit. Keep historical measurements labeled with runner, date, workload and percentile.

**Rollback.** Rehearse the new application against the forward schema and the previous application against a copy of that schema. Reverting the deployment to an older binary can reopen contained identity paths. Preserve the ingress hold on those paths during a rollback. Restore the backup into isolation when a data rollback is needed and reconcile external roles, Dodo state and one-time credentials before resuming service. A production operator retains the deployment decision.

## Interface, onboarding and documentation

The rendered public HTML and component source establish headings, field labels, navigation structure and copy. The browser could not reach the isolated server. The user confirmed that no staging URL exists. Visual quality at specific breakpoints, keyboard behavior, authentic signed-in states and network failure recovery remain open.

| Surface | Observed in markup or source | Specific change or acceptance criterion |
|---|---|---|
| Home | “Secrets that evaporate when the clock hits zero” gives a memorable promise. The command workbench directly supports it. Spotlight cards, dark gradients, animated panels, generic shields and several equally prominent benchmark numbers compete for attention. | Make one example the focal point: show the exact role, environment, expiry, and the confirmation that an open session ended. Label any demo simulation and historical benchmark. Reserve animation for state changes. The wording must distinguish a revoked grant from an already copied static secret. |
| Pricing | The old estimator combined speculative per-seat prices and made a general savings claim. The plan tiles, estimator and detailed matrix repeated overlapping information. | The branch keeps an estimator based on team seats and actual workspace prices. Keep annual invoice totals adjacent to the equivalent monthly price. During mobile testing, verify that feature names stay visible as the tier matrix scrolls. |
| Account entry | The initial login form leads with provider and protocol terminology. A markup check caught a password field with a visible label but no association. Registration's consent checkbox is wrapped in its label. | The branch associates the password label and the other account fields. Expose only configured sign-in choices and provide actionable recovery for a provider without a verified claim. Verify errors, focus return, password-manager autofill and visible focus on a real phone. |
| Dashboard | Grouped sidebar, command palette and multiple feature areas share a dashboard page. Section clicks previously updated component state while leaving the URL behind. Sidebar controls now have accessible names. | The branch records selected sections in the URL and handles browser history. Keep workspace, project and environment visible before reveal, revoke or change. Prioritize Vault, Access and Audit in a future navigation design. Make the detail of a particular lease available from an audit event. |
| Docs, security and trust | Public pages introduce many product terms before the first task. The API spec has coverage gaps. Marketing can present CI numbers as if they describe customer deployments. | Add role-based quickstarts and record expected output and common failures for the first connection. Put measured timings beside their benchmark method. On security pages expose trust boundaries, current limitations, and a staffed reporting channel. |
| Responsive and accessibility acceptance | Static pages built. The dashboard's initial HTML contains a client shell, so signed-in behavior requires a running backend and session. | At 390, 768 and 1440 px test sign-in, validation, workspace/env switching, create secret, issue and revoke, mobile menu, tables and billing return. Verify keyboard-only and reduced-motion use, dialogs, focus, 200% zoom, long project names, loading/empty/error states and absence of unintended horizontal scroll. |

The product has distinctive material in its lease lifecycle, target role and revocation evidence. I recommend using those details as its visual identity. A major redesign remains a reviewable proposal. Small label, navigation and inaccurate-claim repairs are already on the branch.

The launch and recovery guides now use runtime configuration names, distinguish deployment root from workspace key rotation, describe test-mode billing, and correct package publication and liveness instructions. Gaps remain in operator-run deletion/offboarding, how to change or disconnect a registered target safely, incident support, Microsoft linking limitations and field-level API examples. Project deletion with active credentials needs dependency checks, revoke confirmation and an auditable completion record. Ordinary soft-delete/restore controls would be unsafe for consumed links and expired access grants. Decide customer data retention, subprocessor disclosures, backup deletion timelines and any contract/SLA language with the appropriate owners. An implemented privacy page alone does not establish compliance.

## Verification and phase tracker

| Check | Actual result |
|---|---|
| Initial source and tooling | Clean baseline on main. Six npm workspaces. Existing unit baseline passed 11 tests. |
| Focused tests on the repaired API | **31/31 passed** with Vitest 3.2.7. Four files cover 14 authorization/containment/seat tests, seven KMS tests, five envelope tests and five billing decision tests. Billing decisions use a provider mock after verification. PostgreSQL and Redis behavior require separate integration evidence. |
| Types and application builds | All six workspace typechecks passed. Shared, CLI, SDK, MCP and API TypeScript builds passed. The Next.js production build completed all 18 page-generation steps using cached versions of the requested fonts. A retry after precreating output directories resolved a local Windows filesystem error. |
| Prisma | Client generated with Prisma 6.19.3 and schema validation passed using a synthetic URL. The schema diff was used to prepare migration SQL. On 3 December 2026 the full four-migration chain applied to a fresh PostgreSQL database with zero Prisma drift. Historical upgrades, rollback and recovery remain open. |
| Release configuration and lint | Patch whitespace checked. There is no standalone root lint script. A Next production build ran its configured checks. The npm production-dependency audit failed at DNS resolution of the registry, so no vulnerability count is reported. |
| Public surface | Inspected generated HTML of home, pricing, sign-in, registration, password recovery, docs and dashboard shell. An HTML parser confirmed that all 12 visible input controls across sign-in, registration, password recovery/reset and pricing had an explicit or wrapping label. The local dev server started, but interactive browser and direct loopback access were unavailable. |
| End-to-end and operations | Phase 1 subsequently ran the full API workspace suite against disposable PostgreSQL and Redis. All 108 tests passed. Hosted browser flows, provider email, SSO/directory interoperability, Dodo checkout, backup restore, load, multi-replica and failover remain **unverified**. CI workflow changes have not run on the remote runner. |

| Phase | Disposition |
|---|---|
| 1. Baseline | Complete. The Docker baseline passed all 108 tests across 18 files. [Phase 1 evidence](BACKEND_BASELINE.md) |
| 2–3. Market and commercial model | Four alternatives researched, customer feedback sampled, prices and enforcement reconciled. No customer validation or measured margins. |
| 4–5. Feature completeness and docs | Inventory, operation gaps and contract coverage recorded. Release, recovery and HA guidance corrected. |
| 6–8. Entitlements, security, tenants | Code-level repairs and focused tests complete for the cases listed. Enterprise identity replacement, multi-tenant integration and deployment controls remain open. |
| 9–11. Reliability, wiring, scale | Service/API/worker paths traced, reaper, billing and quota issues addressed. Cross-store recovery and horizontal scale need real-service rehearsal. |
| 12. Frontend | Source and built markup reviewed. Small repairs implemented. Interactive, authenticated and viewport acceptance blocked. |
| 13–14. Operations and release | Checks and migration history documented. Staging evidence, provider rehearsal and owner sign-off required before a paid launch. |

## Priorities and decisions

Effort estimates are relative engineering estimates. Small denotes a bounded change or single rehearsal. Medium spans more than one component. Large includes a migration, external provider, recovery or rollout design.

| Priority | Work and accountable role | Effort | Evidence to close |
|---|---|---|---|
| P0 | Platform and security owners establish disposable staging, target egress controls and a least-privileged target connector account. | Medium | A synthetic tenant cannot reach protected infrastructure. The target can perform exactly the intended lease lifecycle. |
| P0 | Broker owner implements durable provisioning intent and reconciles both target roles and connected sessions after a crash. | Large | Independent target inspection after issue, expiry, manual revoke, worker loss and restore agrees with the lease ledger. |
| P0 | Release owner rehearses fresh migration, upgrade, data restore, artifact rollback and a current dependency scan. | Medium | Recorded commands, versions, recovery point, elapsed time, counts, audit checkpoint and remediation of applicable findings. |
| P0 | Billing owner rehearses the test catalog and all lifecycle events. Product owner sets past-due grace and existing-grant downgrade policy. | Medium | Provider and local tier agree after unordered, missing and retried events. Over-cap customers keep access to existing data and receive a clear explanation of blocked growth. |
| P0 for enterprise | Identity owner builds isolated federation and directory membership lifecycle. Keep Citadel directory claims on hold until then. | Large | Cross-tenant identity and session cases pass with separate real test IdPs. Legacy sessions are accounted for. |
| P0 for paid pilot | Product and QA owners complete the first PostgreSQL journey, role-based access checks and desktop/phone acceptance; provide a working target-offboarding procedure. | Medium | Pilot operator can onboard, revoke and disconnect without leaving a live credential or relying on developer intervention. |
| P1 | Guided PostgreSQL and GitHub Actions quickstarts with a clearly scoped CI identity. Add destination and permission diagnostics. | Medium | Measure completion and time to first connection with pilot teams. This addresses reported environment confusion and an existing feature with distribution friction. |
| P1 | Finish the missing OpenAPI entries; add consumer-install and integration contract checks. Build tenant-visible delivery failure status. | Medium | A new developer can use the documented flow from an empty project, and operators can diagnose a missed notification. |
| P2 | Prototype a signed revocation receipt with lease identity, target observation, timing, and an explicit unknown state during outages. | Medium–large | A customer can verify what was actually revoked without exposing a credential. Validate willingness to use this before productizing it. |
| P3 | Consider additional database engines, session recording and a richer policy editor only after repeated pilot demand. | Large | Named buyers need the capability and the team can support the additional drivers, storage and recovery cases. |

**Approval decisions.** Keep the current price points. Retain the enterprise containment now, with a separate review for the identity migration and production rollout. Seek product approval before a new trial, feature reallocation, signed receipts, additional engines or major UI changes. Obtain release authorization only after staging evidence exists. A synthetic internal demonstration is appropriate now. A paid hosted pilot and a public multi-tenant launch remain on hold.

## Change record

Each implementation commit is separately reviewable from the baseline. The final documentation commit records this assessment and the verification ledger.

| Commit | Change |
|---|---|
| `659ef66` | Record audit baseline and phase tracker |
| `7ace92d` | Restore missing schema history and record lease token ownership |
| `cfc25fd` | Scope service-token authority and contain unsafe directory federation |
| `aef1a40` | Validate production keys and email settings and wire provider configuration |
| `20be840` | Correct tier claims and label account forms and mobile navigation |
| `3db9241` | Keep membership changes within the workspace and recheck seats at acceptance |
| `e760237` | Serialize workspace quota checks with project, target and secret writes |
| `d35c263` | Order subscription events and bind paid upgrades to configured products |
| `ee11068` | Use consistent paths and restrict forwarded credentials on the proxy |
| `dddbfd3` | Base the pricing estimate on published workspace rates and limits |
| `62a52e6` | Rehearse versioned migrations in CI and correct launch and recovery guidance |
| `16e5b0b` | Inventory the mounted HTTP API and reconcile OpenAPI coverage |
| `e58c5ed` | Preserve dashboard section history and label the sign-in password |
| `478dd5e` | Resolve the migration drift check from the API workspace |

### Files changed against the baseline

- `.github/workflows/ci.yml`
- `apps/api/prisma/migrations/20261203000000_complete_lease_and_identity_schema/migration.sql`
- `apps/api/prisma/migrations/20261203000100_lease_token_ownership/migration.sql`
- `apps/api/prisma/migrations/20261203000200_billing_event_order/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/scripts/kms-wrap.ts`
- `apps/api/src/config/env.ts`
- `apps/api/src/modules/auth/auth.middleware.ts`
- `apps/api/src/modules/auth/auth.routes.ts`
- `apps/api/src/modules/auth/auth.service.ts`
- `apps/api/src/modules/auth/enterprise-directory.ts`
- `apps/api/src/modules/auth/oauth.service.ts`
- `apps/api/src/modules/auth/oidc.service.ts`
- `apps/api/src/modules/billing/billing.service.ts`
- `apps/api/src/modules/billing/plan-lock.ts`
- `apps/api/src/modules/crypto/kms.ts`
- `apps/api/src/modules/leases/lease.routes.ts`
- `apps/api/src/modules/leases/lease.service.ts`
- `apps/api/src/modules/mcp/mcp.routes.ts`
- `apps/api/src/modules/proxy/proxy.routes.ts`
- `apps/api/src/modules/proxy/proxy.service.ts`
- `apps/api/src/modules/reaper/reaper.queue.ts`
- `apps/api/src/modules/saml/saml.service.ts`
- `apps/api/src/modules/scim/scim.controller.ts`
- `apps/api/src/modules/scim/scim.service.ts`
- `apps/api/src/modules/vault/vault.routes.ts`
- `apps/api/src/modules/vault/vault.service.ts`
- `apps/api/src/modules/webhooks/webhook.service.ts`
- `apps/api/test/auth-access.test.ts`
- `apps/api/test/billing-order.test.ts`
- `apps/api/test/billing.test.ts`
- `apps/api/test/commercial-readiness.test.ts`
- `apps/api/test/kms.test.ts`
- `apps/api/test/oidc.test.ts`
- `apps/web/src/app/dashboard/page.tsx`
- `apps/web/src/app/forgot-password/page.tsx`
- `apps/web/src/app/login/page.tsx`
- `apps/web/src/app/pricing/page.tsx`
- `apps/web/src/app/register/page.tsx`
- `apps/web/src/app/reset-password/page.tsx`
- `apps/web/src/components/navbar.tsx`
- `docker-compose.prod.yml`
- `docs/API_INVENTORY.md`
- `docs/COMMERCIAL_AUDIT.md`
- `docs/HIGH_AVAILABILITY.md`
- `docs/LAUNCH_CHECKLIST.md`
- `docs/RECOVERY.md`
