# AegisLease market research

> **Follow-up, 10 Dec 2026 (branch `web/console-redesign`).** Done: I1 (`aegis_query`, `POST /api/leases/query`), I6 (the MCP server ends its leases with the session), G2 (approved existing-role leases), C1 (README table replaced), C2 (the password-returning MCP tool is opt-in and never on the hosted endpoint), C3 (the dollar limit is described as an estimate everywhere), C5 (revocation reassigns objects instead of dropping them) and C6 (proxy token in the `X-Aegis-Proxy-Token` header; the path form is deprecated). Decided: G1 in [decision 0001](decisions/0001-private-network-connector.md). I2 (signed revocation receipts and stalled-revocation alerts) followed on 18 Dec; see [FEATURE_GAPS.md](FEATURE_GAPS.md). I5 (revocation drills) and G3/I4 (spend caps reserved before each call and settled on real token usage) followed on 19–20 Dec. Still open: I3, I5, I7, C4 on the plan page beyond the new FAQ entry, C7 and C8.

December 2026 · Checkout `audit/commercial-readiness` · Builds on [COMPETITOR_REVIEW.md](COMPETITOR_REVIEW.md) and [COMMERCIAL_AUDIT.md](COMMERCIAL_AUDIT.md). Those documents already cover change-request approval, GitHub OIDC, repository scanning, environment labels, the revocation screen, safe disconnect and Doppler/Infisical seat pricing. This document only adds to those topics where new evidence changes the picture.

Evidence labels used below:

- **Problem evidence:** someone reported that the failure happens.
- **Demand evidence:** people asked for a fix (upvotes, feature requests, a vendor shipping it after a request).
- **Payment evidence:** someone pays for it (paid tier gating, acquisition, pricing).

Public sources rarely give payment evidence. No customer interviews were done for this document.

---

## 1. Summary

In 2026 the market moved toward AegisLease's ground, and part of it moved past AegisLease. Infisical now has an agent credential proxy ([Agent Vault](https://infisical.com/docs/documentation/platform/agent-vault/how-it-works)), session-recording PAM for PostgreSQL ([PAM](https://infisical.com/docs/documentation/platform/pam/overview)) and Neon branch leases ([Neon](https://infisical.com/docs/documentation/platform/dynamic-secrets/neon)). As a result, "vault + DB leases + agent proxy in one product" no longer sets AegisLease apart. Large vendors bought most of the specialist access and agent-security companies:

- Delinea bought StrongDM ([Delinea](https://delinea.com/news/delinea-acquires-strongdm-to-secure-ai-with-continuous-authorization)).
- Palo Alto Networks bought Portkey ([PANW](https://www.paloaltonetworks.com/company/press/2026/palo-alto-networks-completes-acquisition-of-portkey-to-secure-ai-agents)).
- Cisco bought Astrix ([Astrix](https://astrix.security/)).
- Tailscale bought Border0 ([Tailscale](https://tailscale.com/blog/border0-joins-tailscale)).
- Varonis bought Cyral ([Varonis](https://www.globenewswire.com/news-release/2025/03/17/3044111/0/en/varonis-acquires-cyral-to-reinvent-database-activity-monitoring.html)).

Two AegisLease properties still look uncommon:

- **Verified revocation on a direct connection, with no gateway to deploy.** Revoke sets the role to NOLOGIN, terminates its sessions, waits for them to drain and then confirms the role is gone. The console shows the result as CONFIRMED or PENDING.
- **Atomic per-request enforcement in the agent proxy.** One Redis Lua script checks revocation, expiry, method, path, rate, budget and quota on every request.

The code also contradicts the product's own promise in three places:

- The MCP database tool puts a live connection URL, including the password, into the model's context.
- The "spend cap" multiplies the request count by a fixed price per request. It never reads actual token usage.
- In hosted mode, a customer cannot connect a private database without an operator changing deployment configuration.

**Top recommendations, ranked**

1. **Keep database credentials out of the model's context.** Add a server-side, read-only query tool for agents, and revoke MCP-issued leases when the MCP session ends (§8 I1, I6). This is cheap, fits the product, and the current tool goes against the "secrets nobody holds" promise.
2. **Make the public claims accurate.** Fix the README comparison table, which is out of date for Infisical and Doppler. Either meter actual LLM usage or rename the feature "request budget" (§9 C1, C3; §8 I4).
3. **Let a lease grant an existing database role**, and stop `DROP OWNED BY` from silently deleting objects the lease created (§4 G2, §9 C5). Without this, the first real schema will hit the limits of READ_ONLY/READ_WRITE on a single schema.
4. **Decide how hosted AegisLease reaches private databases before opening self-serve sign-up.** Every PAM competitor uses a gateway inside the customer's network that connects outbound. Until AegisLease has one, run pilots on the Helm chart or on publicly reachable managed Postgres (§4 G1).
5. **Turn verified revocation into something a customer can export and check.** That means a signed receipt per lease, an escalation when a revocation stays PENDING, and a scheduled revocation drill per target (§8 I2, I5). This is the one claim no competitor clearly makes for direct connections.

---

## 2. Capability matrix

Rows are customer jobs. Each column header links to the product overview used to judge its category. Cell values:

- **✓**: documented.
- **partial**: documented with a material limit.
- **✗**: documented absence, or absent from the reviewed docs where the product does the adjacent job.
- **—**: outside the product's category.
- **n/e**: not established in the sources reviewed.

AegisLease cells were checked against the code.

Competitor selection:

- **Kept:** the eight products closest to the jobs AegisLease targets. StrongDM is now part of Delinea.
- **Dropped from the matrix, still cited where relevant:**
  - Akeyless and CyberArk Conjur (enterprise, quote-only).
  - AWS Secrets Manager (single cloud, priced per secret at [$0.40/secret/month](https://aws.amazon.com/secrets-manager/pricing)).
  - Bitwarden Secrets Manager (vault only, [from $6/user](https://bitwarden.com/help/secrets-manager-faqs/)).
  - 1Password ([Environments MCP](https://1password.com/press/2026/may/openai-codex-integration)).
  - Tailscale PAM, which is in beta.
  - Formal and Pomerium.
  - Cyral (acquired).
  - Opal, ConductorOne and Indent. These sell identity governance to IT buyers, not Postgres access to small teams ([Opal](https://www.opal.dev/)).
  - Aembit, Astrix and Arcade/Composio, which are covered in the text.

| Customer job | AegisLease | [Infisical](https://infisical.com/pricing) | [Doppler](https://www.doppler.com/pricing) | [Vault](https://developer.hashicorp.com/vault/docs/secrets/databases) | [Teleport](https://goteleport.com/docs/feature-matrix/) | [StrongDM](https://docs.strongdm.com/) | [Hoop.dev](https://hoop.dev/) | [Keycard](https://www.keycard.ai/) | [LiteLLM](https://docs.litellm.ai/docs/) |
|---|---|---|---|---|---|---|---|---|---|
| Keep team secrets with history and rollback | ✓ [vault.service](../apps/api/src/modules/vault/vault.service.ts) | ✓ [docs](https://infisical.com/docs/documentation/platform/secrets-mgmt/access-control) | ✓ [history](https://community.doppler.com/t/issue-with-secrets-in-doppler-missing-end-periods/1625) | ✓ [KV v2](https://developer.hashicorp.com/vault/docs/secrets/kv/kv-v2) | — | — | — | — | — |
| CI gets secrets without a stored long-lived token | ✗ [action.yml](../integrations/github-action/action.yml) | ✓ [OIDC action](https://github.com/Infisical/secrets-action) | ✓ [Team plan](https://compass.reasonableproduct.com/saas/doppler) | ✓ [JWT auth](https://developer.hashicorp.com/vault/docs/auth/jwt) | partial [Machine ID](https://goteleport.com/docs/machine-workload-identity/access-guides/mcp/) | n/e | n/e | ✓ [workload id](https://www.keycard.ai/) | — |
| Give a person or job a short-lived DB login | ✓ PG only [pg-provisioner](../apps/api/src/modules/leases/pg-provisioner.ts) | ✓ [PG](https://infisical.com/docs/documentation/platform/dynamic-secrets/postgresql), [Neon](https://infisical.com/docs/documentation/platform/dynamic-secrets/neon) | partial, Enterprise, cloud IAM [docs](https://docs.doppler.com/docs/dynamic-secrets) | ✓ [DB engine](https://developer.hashicorp.com/vault/docs/secrets/databases) | ✓ [auto-provision](https://goteleport.com/docs/enroll-resources/database-access/auto-user-provisioning/postgres/) | ✓ [JIT](https://www.securecoding.com/compare/teleport-vs-strongdm/) | partial, gateway holds credential [home](https://hoop.dev/) | — | — |
| Know that access ended, including open sessions | ✓ NOLOGIN, terminate, verify [pg-provisioner](../apps/api/src/modules/leases/pg-provisioner.ts) | partial: PAM ends at disconnect; dynamic-secret SQL is user-written [PAM](https://infisical.com/docs/documentation/platform/pam/concepts/overview) | n/e | partial: user-written revocation SQL [#10681](https://github.com/hashicorp/vault/issues/10681) | ✓ locks end sessions [locking](https://goteleport.com/docs/zero-trust-access/management/security/revoking-access/) | n/e | n/e | — | — |
| Reach a DB in a private network without opening it | ✗ operator route per DB [target-egress](../apps/api/src/modules/leases/target-egress.ts) | ✓ gateway + relay [arch](https://infisical.com/docs/documentation/platform/pam/architecture) | partial, rotation via cloud APIs [AWS PG](https://docs.doppler.com/docs/aws-postgres) | partial, self-host inside network | ✓ [DB service](https://goteleport.com/docs/enroll-resources/database-access/rbac/) | n/e | ✓ sidecar [pricing](https://hoop.dev/pricing) | — | — |
| Request and approve temporary access | partial: one approver, no chat [jit.service](../apps/api/src/modules/jit/jit.service.ts) | ✓ incl. break-glass [docs](https://infisical.com/docs/documentation/platform/pam/access-requests/break-glass) | n/e | n/e | ✓ [access requests](https://goteleport.com/docs/identity-governance/access-requests/) | ✓ Slack/Teams [approvals](https://docs.strongdm.com/admin/access/approval-workflows) | ✓ human hold [AI coding](https://hoop.dev/use-cases/ai-coding) | partial, policy only [home](https://www.keycard.ai/) | — |
| Approve a prod secret change before it applies | ✗ | ✓ [approvals](https://infisical.com/docs/documentation/platform/pr-workflows) | ✓ Team [change requests](https://www.doppler.com/change-requests) | n/e | — | — | — | — | — |
| Record what was done during DB access | ✗ ledger of grants only | ✓ [recording](https://infisical.com/docs/documentation/platform/pam/sessions/session-recording) | — | ✗ | ✓ [demo](https://jhooq.com/aws-bedrock-claude-mcp-server-ai-agent-teleport/) | ✓ [query logs](https://docs.strongdm.com/admin/audit/logs/references) | ✓ session audit [pricing](https://hoop.dev/pricing) | partial, auth events [home](https://www.keycard.ai/) | — |
| Let an agent call an API without seeing the key | ✓ needs URL rewrite [proxy.service](../apps/api/src/modules/proxy/proxy.service.ts) | ✓ no code change [Agent Proxy](https://infisical.com/docs/documentation/platform/agent-sentinel/mcp-servers) | ✗ injects secrets into agent env [agents](https://www.doppler.com/agents) | — | partial, MCP access [MWI](https://goteleport.com/docs/machine-workload-identity/access-guides/mcp/) | partial [MCP gateway](https://docs.strongdm.com/changelog/release-notes) | — | ✓ [home](https://www.keycard.ai/) | ✓ LLM keys [virtual keys](https://docs.litellm.ai/docs/proxy/virtual_keys) |
| Cap an agent's spend | partial: request count × fixed price [proxy.service](../apps/api/src/modules/proxy/proxy.service.ts) | n/e | ✗ | — | — | — | — | n/e | ✓ USD budgets, bypass bugs [#26672](https://github.com/BerriAI/litellm/issues/26672) |
| Give an agent DB access without the credential entering the model's context | ✗ MCP tool returns URL [mcp-server](../packages/mcp-server/src/index.ts) | ✓ [Agent Vault](https://infisical.com/docs/documentation/platform/agent-vault/how-it-works) | ✗ | ✗ | ✓ [blog](https://goteleport.com/blog/secure-ai-agents-zero-code-mcp/) | partial [docs](https://docs.strongdm.com/) | ✓ [AI coding](https://hoop.dev/use-cases/ai-coding) | n/e | — |
| Detect and contain use of a leaked credential | ✓ canary → kill switch [canary.service](../apps/api/src/modules/canary/canary.service.ts) | partial, scanning only [pricing](https://infisical.com/pricing) | n/e | n/e | ✓ manual lock [locking](https://goteleport.com/docs/zero-trust-access/management/security/revoking-access/) | n/e | n/e | ✓ revoke [home](https://www.keycard.ai/) | n/e |
| Prove the audit log wasn't edited; send it to a SIEM | ✓ hash chain, CEF/JSONL, SSE; no native connectors [audit.service](../apps/api/src/modules/audit/audit.service.ts) | ✓ log streams [sessions](https://infisical.com/docs/documentation/platform/agent-vault/sessions) | partial, 3/90-day logs [plans](https://compass.reasonableproduct.com/saas/doppler) | partial: file/syslog/socket devices; HMAC hides values, no hash chain documented [audit devices](https://developer.hashicorp.com/vault/docs/audit) | n/e | ✓ [logs](https://docs.strongdm.com/admin/audit/logs/references) | n/e | ✓ SIEM export [home](https://www.keycard.ai/) | n/e |
| Enterprise SSO and SCIM | partial: deployment OIDC; SAML/SCIM blocked outside tests [enterprise-directory](../apps/api/src/modules/auth/enterprise-directory.ts) | ✓ Enterprise [pricing](https://infisical.com/pricing) | ✓ SAML Team, SCIM Ent. [plans](https://compass.reasonableproduct.com/saas/doppler) | n/e | n/e | n/e | n/e | n/e | n/e |
| Self-host | ✓ Helm [charts](../charts/aegislease) | ✓, some features paid [#9499](https://github.com/Infisical/infisical/discussions/9499) | partial, Enterprise [plans](https://compass.reasonableproduct.com/saas/doppler) | ✓ CE | ✓ CE [pricing](https://cipherssecurity.com/teleport-pricing-alternatives-2026/) | n/e | ✓ MIT sidecar [pricing](https://hoop.dev/pricing) | n/e | ✓ OSS |

**Corrections to the starting capability list (verified in code):**

- **KMS:** auto-unseal supports AWS KMS and Vault Transit only ([kms.ts](../apps/api/src/modules/crypto/kms.ts)).
- **Environments:** exactly three, fixed by a Prisma enum (`dev`, `staging`, `prod`) ([schema.prisma](../apps/api/prisma/schema.prisma)).
- **Lease scopes:** READ_ONLY or READ_WRITE on one schema. No role templates or custom SQL.
- **Proxy spend cap:** `(used+1) × costPerRequestMicroUsd` compared against the cap. Upstream token usage is never read.
- **Hosted MCP:** plain JSON-RPC over POST. It is neither Streamable HTTP nor an OAuth-protected endpoint as defined in the [MCP 2025-11-25 transport spec](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).
- **JIT:** one ADMIN reviewer. Self-approval is limited to OWNER. Notifications go only through webhooks and critical-event email.
- **Canary:** fires only when someone calls the canary URL (`ALL /api/canary/:rawToken*`). Vault reads and proxy use do not fire it.
- **SAML and SCIM:** return 503 unless `NODE_ENV=test`, and are tier-gated to Citadel.
- **GitHub Action:** takes a static token only. There is no OIDC exchange. `integrations/` contains only this action.
- **Additional capabilities:** a public SQL sandbox, `${VAR}` secret interpolation, static env-bundle leases, and output redaction in CLI `run`.

---

## 3. Shared features (table stakes we have)

| Feature | AegisLease | Market reference |
|---|---|---|
| Encrypted secrets, versions, rollback, folders/tags | Implemented | Infisical, Doppler, Vault KV v2 |
| dotenv import/export, CLI `run` injection | Implemented, with output redaction | `doppler run` ([Doppler](https://docs.doppler.com/docs/dynamic-secrets)), Infisical CLI |
| Environment-scoped service tokens, PATs | Implemented | Doppler service tokens ([plans](https://compass.reasonableproduct.com/saas/doppler)) |
| Dynamic PostgreSQL credentials with TTL, renew, revoke | Implemented | Vault, Infisical, Akeyless ([Akeyless](https://docs.akeyless.io/docs/create-dynamic-secret-to-sql-db)) |
| Request/approve/claim temporary access | Implemented (single approver) | Infisical access requests, StrongDM, Teleport |
| Root credential rotation for targets | Implemented | Vault, Infisical PG rotation ([docs](https://infisical.com/docs/documentation/platform/secret-rotation/postgres-credentials)) |
| MCP server for agents | Implemented (stdio, basic HTTP) | Doppler (experimental) ([docs](https://docs.doppler.com/docs/mcp)), Infisical ([docs](https://infisical.com/docs/documentation/platform/mcp-server)), 1Password |
| Signed webhooks, audit export, retention | Implemented | Common in paid tiers |
| TOTP, session list/revoke, refresh-reuse detection | Implemented | Common |
| Self-hosting | Helm chart | Infisical, Vault CE, Teleport CE, Hoop |

An MCP server is now table stakes. Doppler, Infisical and 1Password all ship one. Doppler's MCP server can return secret values and is labelled experimental ([Doppler MCP](https://docs.doppler.com/docs/mcp)). 1Password says its MCP server never returns secret values ([1Password](https://www.1password.com/blog/1password-trusted-access-layer-for-openai-codex)). The design question is now which approach to follow, not whether to have one (§9 C2).

---

## 4. Gaps

Items already analysed in COMPETITOR_REVIEW.md (change requests, GitHub OIDC, repository scanning, managed sync, query capture) appear here only where the new evidence changes the verdict.

### G1. Reach a database inside a private network

- **Who needs it:** any hosted customer whose Postgres sits in a VPC. That covers most production databases.
- **Evidence:**
  - Infisical, Akeyless, Teleport, Tailscale PAM and Hoop all deploy a component inside the customer network. Infisical's gateway connects outbound to a relay ([Infisical architecture](https://infisical.com/docs/documentation/platform/pam/architecture), [Akeyless](https://docs.akeyless.io/docs/create-dynamic-secret-to-sql-db), [Tailscale PAM](https://tailscale.com/docs/privileged-access-management/how-to/access-database)).
  - Doppler advertises DB rotation that needs no internet-exposed database ([Doppler AWS Postgres](https://docs.doppler.com/docs/aws-postgres)).
  - These are vendor design choices (payment evidence by proxy). There is no direct request from AegisLease prospects yet.
- **AegisLease today:** the operator adds each customer host to the deployment-wide `AEGIS_PG_TARGET_ROUTES` and arranges network reach ([FEATURES_DEEP_DIVE](FEATURES_DEEP_DIVE.md), [target-egress.ts](../apps/api/src/modules/leases/target-egress.ts)). Hosted sign-up therefore cannot be self-serve for private databases.
- **Value:** high for hosted. Low for self-hosted Helm users, who run inside their own network.
- **Complexity: L.** A connector would have to run the provisioner, revocation and inventory code from `pg-provisioner.ts` and `target-inventory.ts` remotely, with its own identity, upgrade path and offline semantics. Revocation state must stay PENDING while the connector is unreachable.
- **Fit:** core.
- **Verdict:** **build later, but decide before self-serve hosted launch.** Pilot on Helm or on publicly reachable managed Postgres (Neon, Supabase, RDS with IP allowlists).

### G2. Lease templates: grant an existing role, more than one schema

- **Who needs it:**
  - A team whose tables span schemas.
  - A team that already has `analytics_ro` or `support_rw` roles.
  - A team whose app depends on row-level security tied to role membership.
- **Evidence:**
  - Teleport maps each session to pre-existing database roles (`db_roles`) or object-level grants ([Teleport](https://goteleport.com/docs/enroll-resources/database-access/auto-user-provisioning/postgres/)).
  - Vault and Akeyless accept arbitrary creation SQL ([Vault API](https://developer.hashicorp.com/vault/api-docs/secret/databases/postgresql), [Akeyless](https://docs.akeyless.io/docs/create-dynamic-secret-to-sql-db)).
  - Hand-written SQL causes its own failures: operators struggle to aim revocation at the right database ([HashiCorp forum](https://discuss.hashicorp.com/t/vault-postgres-revocation-statements-not-working-how-to-target-database/34955)), and a missing statement once crashed Vault ([#4963](https://github.com/hashicorp/vault/issues/4963)).
  - This is problem evidence for "custom SQL", and design evidence for "map to an existing role".
- **AegisLease today:** two hard-coded scopes on `defaultSchema` ([pg-provisioner.ts](../apps/api/src/modules/leases/pg-provisioner.ts), `LeaseScope` enum).
- **Value:** high. This is likely the first wall a real schema hits.
- **Complexity: S–M.** `GRANT existing_role TO lease_role` plus a `pg_auth_members` check fits the existing ACL-verification query. Multi-schema support means looping the current grants and revokes. Avoid free-form SQL.
- **Fit:** core.
- **Verdict:** **build now** as "grant one of these existing roles". Don't build free-form SQL.

### G3. Usage-metered LLM spend

- **Who needs it:** teams giving agents an OpenAI or Anthropic key through the proxy.
- **Evidence:**
  - LiteLLM and Portkey cap spend in USD or tokens using the cost of each response ([LiteLLM budgets](https://docs.litellm.ai/blog/save-claude-code-costs-with-litellm), [Portkey](https://docs.portkey.ai/docs/product/ai-gateway/virtual-keys/budget-limits)).
  - Palo Alto Networks bought Portkey (payment evidence for the category) ([PANW](https://www.paloaltonetworks.com/company/press/2026/palo-alto-networks-completes-acquisition-of-portkey-to-secure-ai-agents)).
  - LiteLLM users repeatedly report budgets that are recorded but not enforced ([#26672](https://github.com/BerriAI/litellm/issues/26672), [#12905](https://github.com/BerriAI/litellm/issues/12905), [#27480](https://github.com/BerriAI/litellm/issues/27480), [PR #25549](https://github.com/BerriAI/litellm/pull/25549)).
- **AegisLease today:** the price per request is set by the issuer. A long completion and a 1-token completion cost the same ([proxy.service.ts](../apps/api/src/modules/proxy/proxy.service.ts)).
- **Value:** medium–high if "spend cap" stays in marketing. Low if renamed.
- **Complexity: M.** Read `usage` from the JSON response or from the final SSE chunk. The current non-SSE path buffers responses, so the JSON case is straightforward; streaming needs chunk parsing. Debit the result through a second Lua call. Keep a price table.
- **Fit:** good.
- **Verdict:** **build now** (see the reservation design in §8 I4), or rename the feature immediately.

### G4. MCP Streamable HTTP with OAuth for the hosted MCP server

- **Who needs it:** users adding AegisLease as a remote connector in a hosted AI client instead of a local stdio process.
- **Evidence:**
  - The MCP spec defines Streamable HTTP and an OAuth-based authorization flow for HTTP transports ([transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports), [authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)).
  - Aembit, Keycard and StrongDM build MCP gateways around it ([Aembit](https://docs.aembit.io/user-guide/deploy-install/mcp-identity-gateway/reference-mcp-gateway/), [StrongDM](https://docs.strongdm.com/changelog/release-notes)).
  - This is design evidence. No AegisLease user has asked for it.
- **Complexity: M.** The HTTP route in `apps/api/src/modules/mcp` already reuses the stdio handler. It needs session handling, protected-resource metadata and an authorization server, which can reuse the PAT and OIDC code.
- **Fit:** good.
- **Verdict:** **build later.** Coding agents use stdio today.

### G5. Approve from chat

- **Who needs it:** reviewers who live in Slack.
- **Evidence:** StrongDM and Tailscale PAM approve from Slack or Teams ([StrongDM](https://docs.strongdm.com/admin/access/approval-workflows), [Tailscale PAM beta](https://tailscale.com/blog/tailscale-pam-beta)). This is design evidence; no upvoted request exists.
- **Complexity: M.** It needs a Slack app, signed interaction callbacks and identity mapping. A webhook that carries an approve link is S, because `webhook.service.ts` already signs and retries.
- **Verdict:** **build later**, starting with the link.

### G6. Recording what happened during access

- **Who needs it:** teams with audit obligations.
- **Evidence:**
  - Infisical, StrongDM, Teleport, Hoop and Tailscale PAM all record sessions ([Infisical](https://infisical.com/docs/documentation/platform/pam/sessions/session-recording), [StrongDM](https://docs.strongdm.com/admin/audit/logs/references), [Hoop](https://hoop.dev/pricing)).
  - Several of them sell it in the paid tier, which is payment evidence.
- **Complexity: L.** It needs a wire-protocol proxy, but AegisLease hands out direct credentials. A cheaper partial option is in §8 I3.
- **Fit:** moderate.
- **Verdict:** **don't build a proxy now.** Say plainly what the audit covers.

### G7. More engines and branch-per-lease

- **Who needs it:** MySQL, Mongo, Neon or Supabase users.
- **Evidence:**
  - An Infisical request for Neon leases had 6 upvotes ([#5948](https://github.com/Infisical/infisical/discussions/5948)). Infisical then shipped role and branch leases for Neon ([Neon](https://infisical.com/docs/documentation/platform/dynamic-secrets/neon)).
  - A request to map environments to Supabase branches had 4 upvotes ([#5139](https://github.com/Infisical/infisical/discussions/5139)).
  - The demand evidence is small.
- **Complexity:**
  - M per engine for credentials only.
  - L to give each engine the same verified-termination guarantee.
- **Verdict:** **build later**, driven by lost deals (as COMPETITOR_REVIEW says). Neon branches are the most interesting candidate for agent writes, but the feature is no longer novel.

### G8. Custom or ephemeral environments

- **Who needs it:** teams with more than three stages, or preview environments per pull request.
- **Evidence:**
  - Doppler allows 4 environments on its free plan and 15 on Team ([plans](https://compass.reasonableproduct.com/saas/doppler)).
  - The Supabase and Neon branching requests above.
- **Complexity: M–L.** `EnvironmentName` is an enum used by:
  - service-token scope,
  - environment policy,
  - target binding (`20261209000000_database_target_environment`),
  - the proxy egress map keyed by `dev|staging|prod`,
  - the drift matrix.
- **Verdict:** **don't build now.** The fixed three keep labels simple, and COMPETITOR_REVIEW found that labels already confuse users. Reconsider when a pilot is blocked by it.

---

## 5. Our differentiators

| Differentiator | Confidence | Why | What would change it |
|---|---|---|---|
| **Revocation on a direct connection that the database confirms.** NOLOGIN first, then `pg_terminate_backend`, a drain loop of up to 5 s, and a check that the role is absent. CONFIRMED/PENDING is shown in the console ([pg-provisioner.ts](../apps/api/src/modules/leases/pg-provisioner.ts), [leases-proxy-views.tsx](../apps/web/src/components/dashboard/leases-proxy-views.tsx)). | **Medium** | `VALID UNTIL` only expires the password. It does not end live sessions ([PostgreSQL](https://www.postgresql.org/docs/current/sql-createrole.html)). Vault's default Postgres revocation is a generic drop statement, and users write their own ([Vault API](https://developer.hashicorp.com/vault/api-docs/secret/databases/postgresql)). Live sessions surviving expiry has been reported ([#10681](https://github.com/hashicorp/vault/issues/10681), [forum](https://discuss.hashicorp.com/t/when-watching-a-lease-its-not-getting-revoked/8264)). **But** Teleport, Infisical PAM, StrongDM and Hoop sit in the connection path, so ending a session there is inherent ([Teleport locks](https://goteleport.com/docs/zero-trust-access/management/security/revoking-access/)). The real distinction is "verified end without a gateway". The cost is that AegisLease must be able to reach the database (G1). | Infisical or Akeyless shipping default revocation SQL that terminates sessions and reports the result. Or a hands-on trial showing an equivalent end-to-end receipt. Demand is weak: the Vault issues have 0–1 upvotes. |
| **The proxy enforces revocation and limits on every request.** One Lua script checks revocation, expiry, method, path, RPM, budget and quota before the upstream call. | **Medium** | Infisical's Agent Vault proxy re-checks access once per poll interval, 60 s by default ([sessions](https://infisical.com/docs/documentation/platform/agent-vault/sessions)). LiteLLM writes spend in background tasks after the response ([router architecture](https://docs.litellm.ai/docs/router_architecture)), and its budget-bypass bugs are recurring ([#26672](https://github.com/BerriAI/litellm/issues/26672)). | Infisical shortening its poll interval or adding push revocation. Note that the AegisLease budget is an estimate (G3), so "exact spend" claims are not supported today. |
| **Heartbeat dead-man switch on leases** (reaper sweep in [reaper.queue.ts](../apps/api/src/modules/reaper/reaper.queue.ts)). | **Low–medium** | Proxy-based products end access at disconnect, which gives a similar result. Infisical Agent Vault sessions can be set with no expiry at all ([how it works](https://infisical.com/docs/documentation/platform/agent-vault/how-it-works)). | Evidence that agents keep connections open, or that buyers don't care. Not yet tested. |
| **Canary that automatically fires the kill switch.** | **Medium** on uniqueness, **low** on value | GitGuardian honeytokens alert, and the documented response is manual ([GitGuardian](https://docs.gitguardian.com/honeytoken/respond)). The README's claim that Teleport has no kill switch is wrong: Teleport has manual locks. | Any customer request. Automatic kill on a false positive is a real operational risk. |
| **Transparent small-team pricing with Postgres leases included** (Ward: $24/month, 5 seats). | **Medium** | StrongDM lists $50/user with a 20-user minimum ([G2](https://www.g2.com/products/strongdm/pricing)). Teleport Enterprise is quote-based ([guide](https://cipherssecurity.com/teleport-pricing-alternatives-2026/)). Doppler dynamic secrets are Enterprise-only ([docs](https://docs.doppler.com/docs/dynamic-secrets)). Infisical puts dynamic secrets in the Advanced tier ([COMMERCIAL_AUDIT](COMMERCIAL_AUDIT.md)) and recently enforced its paid gating, which drew complaints ([#9499](https://github.com/Infisical/infisical/discussions/9499)). | Infisical changing its tiers. Consolidation may also push more vendors to sell only to enterprises (see §7). |
| **Vault, leases, proxy and canary in one product** | **Low (no longer a differentiator against Infisical)** | Infisical now covers secrets, dynamic secrets, PAM and Agent Vault. | — |

---

## 6. Better implementations to learn from

| Area | Competitor approach | AegisLease today | What to copy |
|---|---|---|---|
| Agent API proxy | Infisical Agent Proxy hands the agent placeholder credentials and is set via `HTTPS_PROXY`. Agents need no code changes. Sessions carry labels and up to 20 metadata keys, and every request is logged per session ([Agent Proxy](https://infisical.com/docs/documentation/platform/agent-sentinel/mcp-servers), [sessions](https://infisical.com/docs/documentation/platform/agent-vault/sessions)) | The agent has to call `/api/proxy/<token>/<path>`, which means rewriting base URLs. The token sits in the URL path. | Add labels and metadata to proxy leases (cheap). Move the token to a header (§9 C6). Consider a forward-proxy mode later. |
| DB role mapping and cleanup | Teleport assigns existing DB roles. Its `keep` mode strips and locks the user, and `best_effort_drop` drops the user only when nothing depends on it ([Teleport](https://goteleport.com/docs/enroll-resources/database-access/auto-user-provisioning/postgres/)) | Fixed scopes. Revocation always runs `DROP OWNED BY`. | Role mapping (G2). Fall back to "lock" instead of dropping objects (§9 C5). |
| Break-glass | Infisical lets a named responder approve their own request and notifies every skipped approver ([break-glass](https://infisical.com/docs/documentation/platform/pam/access-requests/break-glass)) | Only an OWNER can self-approve. Approvers are not notified that review was skipped. One reviewer per request. | Named responders plus notification to all approvers. S in `jit.service.ts`. For prod, require a configurable number of approvers, as Teleport does with dual authorization ([Teleport](https://goteleport.com/docs/identity-governance/access-requests/)). |
| Read-only MCP mode | Doppler's MCP server has a `--read-only` flag that hides write tools, and its docs say flags do not replace scoped tokens ([Doppler MCP](https://docs.doppler.com/docs/mcp)) | All 9 tools are always listed. | Add a flag that hides `aegis_lease_database` and `aegis_share_burn_link`. |
| Budget integrity | Nobody in the org can edit a Portkey budget once set. Limits can be in tokens or USD ([Portkey](https://docs.portkey.ai/docs/product/ai-gateway/virtual-keys/budget-limits)) | Fixed at issue time. Measured in requests. | Token-based limits (G3). Keep the cap immutable for the life of the lease. |
| Neon | Infisical leases a role or a whole branch, and extends branch expiry on renew ([Neon](https://infisical.com/docs/documentation/platform/dynamic-secrets/neon)) | Not supported. | Reference design if G7 is ever built. |
| Policy decisions | Keycard logs denials with the rule that denied them, and policies are written in Cedar ([Keycard](https://www.keycard.ai/)) | Lua deny codes go back to the caller. The reviewed code did not show whether denials are audited. | Audit proxy denials (METHOD_FORBIDDEN, SPEND_CAP_EXCEEDED) with the lease ID, so the owner can see an agent probing. |

---

## 7. Unmet pain points across the market

1. **Credentials expire, but sessions keep working.** PostgreSQL documents that `VALID UNTIL` expires only the password ([PostgreSQL](https://www.postgresql.org/docs/current/sql-createrole.html)). Users found sessions surviving revocation or expiry ([Vault #10681](https://github.com/hashicorp/vault/issues/10681), [forum 2020](https://discuss.hashicorp.com/t/when-watching-a-lease-its-not-getting-revoked/8264), [Vault #699](https://github.com/hashicorp/vault/issues/699)). One practitioner guide advises checking session views to confirm a rotation took effect, rather than relying on a lack of errors ([nhimg](https://nhimg.org/how-to-rotate-database-credentials-without-downtime)). *Problem evidence. Demand is low-volume.*
2. **Revocation that fails stays failed.** Vault gives up after a fixed number of attempts when a database is down ([#8602](https://github.com/hashicorp/vault/issues/8602)). Slow revocations on RDS time out and leave leases alive indefinitely ([#21558](https://github.com/hashicorp/vault/issues/21558)). HashiCorp publishes a tutorial on irrevocable leases ([tutorial](https://developer.hashicorp.com/vault/tutorials/monitoring/troubleshoot-irrevocable-leases)). *Problem evidence.*
3. **Agents leak the credentials they are given.** Reported cases:
   - GitGuardian counted 24,008 unique secrets in public MCP configuration files, and a roughly 2× higher leak rate in Claude Code-assisted commits ([GitGuardian 2026](https://blog.gitguardian.com/the-state-of-secrets-sprawl-2026-pr/)).
   - Researchers found about 2,500 secrets that developers had approved in Claude Code commands and that ended up in public repos ([The Hacker News, Nov 2026](https://thehackernews.com/2026/11/claude-codes-dont-ask-again-file.html)).
   - In April 2026, an agent used an over-scoped token it found to delete a production volume ([GitGuardian on PocketOS](https://blog.gitguardian.com/ai-agents-security-for-developers-dont-let-your-agents-become-a-liability/)).
   - Infisical's Agent Vault Show HN reached the front page, and one commenter's team had already sketched the same design ([HN](https://news.ycombinator.com/item?id=47865822)).
   
   *Strong problem evidence. Growing demand evidence: several 2026 launches and acquisitions.*
4. **Spend limits that don't enforce.** There are at least seven LiteLLM issues or PRs from 2025–2026 where budgets were stored but not applied ([#26672](https://github.com/BerriAI/litellm/issues/26672), [#12905](https://github.com/BerriAI/litellm/issues/12905), [#27480](https://github.com/BerriAI/litellm/issues/27480), [#45605](https://github.com/BerriAI/litellm/issues/45619/linked_closing_reference?reference_location=REPO_PULLS_INDEX)). *Problem evidence from paying and self-hosting users.*
5. **Hand-written lifecycle SQL.** Operators struggle to get revocation statements right across databases ([forum](https://discuss.hashicorp.com/t/vault-postgres-revocation-statements-not-working-how-to-target-database/34955)). Infisical's own docs warn that a grant covers only tables that exist when it runs, and that CockroachDB can leave behind a user that no lease can revoke ([Infisical PG](https://infisical.com/docs/documentation/platform/dynamic-secrets/postgresql)). *Problem evidence.*
6. **Free features taken back, and vendors disappearing.**
   - Infisical's most-upvoted 2026 discussion (+28) protests features moving behind a license ([#9499](https://github.com/Infisical/infisical/discussions/9499)).
   - HCP Vault Secrets reached end of life on 1 July 2026 ([HashiCorp](https://developer.hashicorp.com/vault/docs/platform/k8s/vso/sources/hvs)).
   - The acquisitions in §1 move tools toward enterprise sales.
   
   *Evidence of distrust, not demand for any specific feature.* The opening for AegisLease is stable pricing and an easy way out (export everything, including audit).
7. **Agents act as the human who launched them.** Teleport, Keycard and a16z's Formal write-up all describe agents that inherit a person's credentials and cannot be told apart from that person ([Teleport](https://goteleport.com/blog/your-ai-agent-needs-to-know-who-you-are/), [a16z](https://a16z.com/announcement/investing-in-formal/)). Aembit cites a survey: 80.9% of teams run agents, but 21.9% give them their own identities ([Aembit](https://aembit.io/blog/aembit-iam-for-agentic-ai-is-now-generally-available/)). The survey comes from a vendor, so treat it as directional.

---

## 8. Innovative opportunities

### I1. A read-only query tool that keeps the DB credential away from the agent

- **Problem:** `aegis_lease_database` returns `connectionUrl` with the password into the model's context ([mcp-server index.ts](../packages/mcp-server/src/index.ts)). Anything in that context can be logged by the client, sent to the model provider or leaked through prompt injection (§7.3).
- **Evidence:** pain point 3. Infisical, Teleport and Hoop all build "the agent never holds the credential", but they need a gateway or CLI on the agent side.
- **Proposal:** add an `aegis_query` tool. The server issues a READ_ONLY lease, runs one statement and returns at most N rows within the existing 5 s `statement_timeout`. It revokes the lease and returns the rows plus the lease ID. The public sandbox already runs queries server-side (`/sandbox/query`), so the pattern exists in the code.
- **Why competitors haven't done it:** gateway products already sit in the path and solve it there. Credential-issuing vaults (Vault, Doppler, Infisical dynamic secrets) don't execute queries.
- **Complexity: M.** Reuse the sandbox query path and `issueLease`/`revokeLease`. Add row and byte caps.
- **Risk:**
  - Result rows still enter the model's context, which matters for PII. Plan for a column denylist later.
  - The API becomes a SQL execution surface, so keep it read-only and use the per-environment target binding.
  - It needs network reach to the target (G1).

### I2. A revocation receipt customers can export and check

- **Problem:** pain point 2. COMPETITOR_REVIEW proposed the screen. The console now shows CONFIRMED/PENDING with the time of the last attempt.
- **Proposal:**
  - When a lease is CONFIRMED, write a receipt containing the lease ID, role name, target fingerprint, check time, terminated session count and "role absent", and add it to the audit hash chain. Make it downloadable and send it as a `lease.revocation.confirmed` webhook.
  - If a lease is still PENDING after X minutes, send `lease.revocation.pending` and a critical email.
- **Why competitors haven't done it:** proxy products show "session ended" instead. Vaults treat a failed revoke as an operator error.
- **Complexity: S–M.** The data already exists (`verification` state, the audit chain, webhooks).
- **Risk:** the receipt only covers what the connector role can see (pg_stat_activity on that cluster). Replicas and poolers such as PgBouncer can hold server connections, so state that scope on the receipt.

### I3. Attribute statements to a lease without a proxy

- **Problem:** G6. Buyers want to know what was done, but a wire proxy is large.
- **Proposal:** when issuing a lease, set `log_statement` (or a pgaudit role setting) on the lease role, so the customer's own Postgres logs record every statement under the lease's role name. AegisLease then maps the role name to the person or agent. Show the setting on the lease.
- **Why competitors haven't done it:** proxy vendors capture queries at the wire. Vaults leave the creation SQL to the customer.
- **Complexity: S** to set. **M** if AegisLease also has to pull logs from RDS, Neon or Supabase.
- **Risk:** `log_statement` is a superuser-level setting. Check whether the connector role can set it per role on RDS (`rds_superuser`), Neon and Supabase before promising it. The logs stay in the customer's system.

### I4. Reserve-then-settle spend caps for LLM upstreams

- **Problem:** pain point 4 and G3.
- **Proposal:**
  1. Before the call, the Lua script reserves a maximum (per-request ceiling, or `max_tokens` × price) atomically against the cap.
  2. After the response, read the actual `usage` and refund the difference.
  3. On a crash, the reservation stays spent. The cap may stop requests early, but it can never be exceeded.
- **Why competitors haven't done it:** LiteLLM accounts for spend after the response, in background tasks ([architecture](https://docs.litellm.ai/docs/router_architecture)). That keeps latency down but allows overshoot and bypass bugs.
- **Complexity: M.** It needs a price table per provider, SSE parsing of the final usage chunk and a second Lua script.
- **Risk:** prices change. Upstreams that omit `usage` have to fall back to the reservation. Requests without `max_tokens` need a configured ceiling.

### I5. A scheduled revocation drill per target

- **Problem:** revocation fails on specific databases, typically because the connector lost a privilege or because RDS has no true superuser ([#21558](https://github.com/hashicorp/vault/issues/21558)). Operators find out during an incident.
- **Proposal:** an opt-in job, dev/staging first, runs four steps:
  1. Issue a lease.
  2. Open a connection.
  3. Revoke.
  4. Confirm the session ended.
  
  Record the result on the target: last drill passed or failed and why, for example a missing `pg_signal_backend` grant or a 5 s drain timeout. Block new prod leases on targets whose last drill failed, if the customer chooses.
- **Why competitors haven't done it:** gateway products don't need it. Vaults don't own revocation SQL quality.
- **Complexity: S–M.** Reuse `inspectLeaseTarget`, the sandbox lifecycle and BullMQ scheduling.
- **Risk:** it creates roles on customer databases and adds load, so keep it opt-in and rate-limited.

### I6. End the lease when the agent session ends

- **Problem:** agents don't log out (a16z on [Formal](https://a16z.com/announcement/investing-in-formal/)). Today the stdio MCP server exits on stdin close without revoking the leases it issued (`rl.on("close")` in [mcp-server index.ts](../packages/mcp-server/src/index.ts)). The heartbeat tool depends on the model remembering to call it.
- **Proposal:**
  - The MCP server tracks every lease it issues, sends heartbeats itself and revokes on close or SIGTERM.
  - The dead-man switch remains the fallback for crashes.
  - Each lease records the MCP client name and agent identity for attribution.
- **Why competitors haven't done it:** Infisical sessions end on TTL or revoke, and can have no expiry ([how it works](https://infisical.com/docs/documentation/platform/agent-vault/how-it-works)). Gateways end on disconnect, but only for traffic through the gateway.
- **Complexity: S.**
- **Risk:** a long-lived MCP host process, such as an IDE, keeps leases alive. The TTL cap still applies.

### I7. Scrub the injected secret from proxy responses

- **Problem:** responses pass through unchanged. A Show HN commenter pointed out that a credential proxy can still leak secrets through response bodies, for example token refresh endpoints, and through endpoints that don't need the credential ([HN](https://news.ycombinator.com/item?id=47865822)).
- **Proposal:**
  - Replace exact matches of the injected secret value in response headers and bodies, which the CLI's `redactSensitiveText` already does for stdout.
  - Let the owner block known token-issuing paths per upstream.
  - Record a `PROXY_SECRET_ECHO` audit event when scrubbing happens.
- **Why competitors haven't done it:** n/e. Infisical acknowledged the refresh-token issue as future work in the same thread.
- **Complexity: S** for buffered responses. **M** for streams, where a match can be split across chunks.
- **Risk:** it doesn't catch derived tokens, such as a new OAuth token. The path blocks are what close that hole.

---

## 9. Challenges to current product decisions

- **C1. The README comparison table is out of date and partly wrong.**
  - It marks Infisical ❌ for ephemeral PostgreSQL roles and for an agent API proxy. Both exist ([PG](https://infisical.com/docs/documentation/platform/dynamic-secrets/postgresql), [Agent Proxy](https://infisical.com/docs/documentation/platform/agent-sentinel/mcp-servers)).
  - It marks Doppler ❌ for ephemeral credentials, but Doppler offers dynamic secrets on Enterprise ([docs](https://docs.doppler.com/docs/dynamic-secrets)).
  - Its "Vault: re-keys" note for KEK rotation is unsupported in this repository.
  
  A buyer who checks one row loses trust in all of them. Replace the table with the §2 rows that AegisLease can back with code links, and date it.
- **C2. The MCP database tool goes against the product promise.** The README says "Secrets nobody holds". `aegis_proxy_call` keeps the key out of the model's context, but `aegis_lease_database` puts a password into it. Use I1 for agents, and keep the URL-returning tool for human-run CLIs.
- **C3. "Spend cap" overstates what the code does.** The cap is `requests × fixed price` chosen by the issuer. Call it a request budget until I4 or G3 ships. The `PLAN_PRICING` tagline for Shield, "AI agent fleets", should not imply cost control.
- **C4. Hosted plan limits assume self-serve targets that hosted mode can't deliver.** Spark includes one customer database target. But each target in hosted mode needs an operator to change deployment-wide configuration, plus network reach ([target-egress.ts](../apps/api/src/modules/leases/target-egress.ts)). Either state that hosted pilots need operator onboarding, or resolve G1 first.
- **C5. Revocation can delete data the lease created.**
  - Revocation runs `DROP OWNED BY` without any check ([pg-provisioner.ts](../apps/api/src/modules/leases/pg-provisioner.ts)).
  - The lease is never granted CREATE. But before PostgreSQL 15, every role could create objects in `public` by default. Clusters upgraded to 15 or later, or restored from a dump, keep those older permissions ([PG 15 release notes](https://www.postgresql.org/docs/release/15.0/)). So on older, upgraded or permissive targets, objects a lease created are silently dropped on revoke.
  - Teleport falls back to locking the user when objects depend on it ([Teleport](https://goteleport.com/docs/enroll-resources/database-access/auto-user-provisioning/postgres/)).
  - Fix options: explicitly revoke CREATE on the schema at issue time, or check `pg_shdepend` and leave the role NOLOGIN with a PENDING note. Verify on PG 13 and 14 targets.
- **C6. The proxy token travels in the URL path** (`/api/proxy/<token>/...`). The API's own metrics use route templates, and no URL logging was found in the API. But ingress controllers and load balancers usually log request paths. Accept the token in a header and deprecate the path form.
- **C7. Positioning.** "Zero-trust secret vault" puts AegisLease against Infisical's whole product with fewer integrations and engines. The evidence supports a narrower claim: *temporary Postgres access for people and agents, with the database confirming when it ended*. Keep the vault, but stop leading with it.
- **C8. Proxy on the free tier.** `allowScopedProxy` is false on Spark. The agent proxy is the likeliest hook for individual developers. Arcade lowered its starter price after users said $50 was too high for prototyping ([Arcade](https://www.arcade.dev/blog/pricing-updates)). That is weak, indirect evidence. Test a small proxy quota on Spark and measure conversion.
- **C9. Keep the three fixed environments for now** (G8). The cost of changing is high and the demand evidence is small.

---

## 10. Sources

Accessed December 2026. Publication dates are given where the source shows them.

**AegisLease code and docs:** [schema.prisma](../apps/api/prisma/schema.prisma) · [pg-provisioner.ts](../apps/api/src/modules/leases/pg-provisioner.ts) · [target-egress.ts](../apps/api/src/modules/leases/target-egress.ts) · [proxy.service.ts](../apps/api/src/modules/proxy/proxy.service.ts) · [kms.ts](../apps/api/src/modules/crypto/kms.ts) · [packages/shared](../packages/shared/src/index.ts) · [mcp-server](../packages/mcp-server/src/index.ts) · [leases-proxy-views.tsx](../apps/web/src/components/dashboard/leases-proxy-views.tsx) · [github-action](../integrations/github-action/action.yml) · [README](../README.md) · [FEATURES_DEEP_DIVE](FEATURES_DEEP_DIVE.md) · [COMPETITOR_REVIEW](COMPETITOR_REVIEW.md) · [COMMERCIAL_AUDIT](COMMERCIAL_AUDIT.md)

**Infisical:**
- Agent Proxy: [overview](https://infisical.com/docs/documentation/platform/agent-sentinel/mcp-servers), [quickstart](https://infisical.com/docs/documentation/platform/agent-proxy/quickstart)
- Agent Vault: [how it works](https://infisical.com/docs/documentation/platform/agent-vault/how-it-works), [sessions](https://infisical.com/docs/documentation/platform/agent-vault/sessions)
- PAM: [overview](https://infisical.com/docs/documentation/platform/pam/overview), [concepts](https://infisical.com/docs/documentation/platform/pam/concepts/overview), [architecture](https://infisical.com/docs/documentation/platform/pam/architecture), [session recording](https://infisical.com/docs/documentation/platform/pam/sessions/session-recording), [break-glass](https://infisical.com/docs/documentation/platform/pam/access-requests/break-glass)
- Dynamic secrets and rotation: [PostgreSQL](https://infisical.com/docs/documentation/platform/dynamic-secrets/postgresql), [Neon](https://infisical.com/docs/documentation/platform/dynamic-secrets/neon), [PG rotation](https://infisical.com/docs/documentation/platform/secret-rotation/postgres-credentials)
- Secrets management: [approvals](https://infisical.com/docs/documentation/platform/pr-workflows), [access control](https://infisical.com/docs/documentation/platform/secrets-mgmt/access-control)
- Other: [MCP server](https://infisical.com/docs/documentation/platform/mcp-server), [pricing](https://infisical.com/pricing), [secrets-action](https://github.com/Infisical/secrets-action)
- GitHub discussions: [#9499 (Nov 2026)](https://github.com/Infisical/infisical/discussions/9499), [#5948](https://github.com/Infisical/infisical/discussions/5948), [#5139](https://github.com/Infisical/infisical/discussions/5139)
- [Show HN: Agent Vault](https://news.ycombinator.com/item?id=47865822)

**Doppler:** [pricing](https://www.doppler.com/pricing) · [plan details (Compass, Nov 2026)](https://compass.reasonableproduct.com/saas/doppler) · [dynamic secrets](https://docs.doppler.com/docs/dynamic-secrets) · [AWS Postgres rotation](https://docs.doppler.com/docs/aws-postgres) · [MCP server](https://docs.doppler.com/docs/mcp) · [agents](https://www.doppler.com/agents) · [change requests](https://www.doppler.com/change-requests) · [community thread](https://community.doppler.com/t/issue-with-secrets-in-doppler-missing-end-periods/1625)

**HashiCorp Vault:**
- Docs: [DB engine](https://developer.hashicorp.com/vault/docs/secrets/databases), [Postgres plugin API](https://developer.hashicorp.com/vault/api-docs/secret/databases/postgresql), [irrevocable leases](https://developer.hashicorp.com/vault/tutorials/monitoring/troubleshoot-irrevocable-leases), [KV v2](https://developer.hashicorp.com/vault/docs/secrets/kv/kv-v2), [JWT auth](https://developer.hashicorp.com/vault/docs/auth/jwt), [audit](https://developer.hashicorp.com/vault/docs/audit), [HVS sunset](https://developer.hashicorp.com/vault/docs/platform/k8s/vso/sources/hvs)
- GitHub issues: [#699](https://github.com/hashicorp/vault/issues/699), [#10681](https://github.com/hashicorp/vault/issues/10681), [#8602](https://github.com/hashicorp/vault/issues/8602), [#21558](https://github.com/hashicorp/vault/issues/21558), [#4963](https://github.com/hashicorp/vault/issues/4963)
- Forum threads: [2020](https://discuss.hashicorp.com/t/when-watching-a-lease-its-not-getting-revoked/8264), [2022](https://discuss.hashicorp.com/t/vault-postgres-revocation-statements-not-working-how-to-target-database/34955)

**PostgreSQL:** [CREATE ROLE](https://www.postgresql.org/docs/current/sql-createrole.html) · [15.0 release notes](https://www.postgresql.org/docs/release/15.0/)

**Teleport:** [Postgres auto-provisioning](https://goteleport.com/docs/enroll-resources/database-access/auto-user-provisioning/postgres/) · [DB RBAC](https://goteleport.com/docs/enroll-resources/database-access/rbac/) · [revoking access / locks](https://goteleport.com/docs/zero-trust-access/management/security/revoking-access/) · [access requests](https://goteleport.com/docs/identity-governance/access-requests/) · [MCP with Machine ID](https://goteleport.com/docs/machine-workload-identity/access-guides/mcp/) · [zero-code MCP blog](https://goteleport.com/blog/secure-ai-agents-zero-code-mcp/) · [agent identity blog](https://goteleport.com/blog/your-ai-agent-needs-to-know-who-you-are/) · [feature matrix](https://goteleport.com/docs/feature-matrix/) · [pricing overview (third party)](https://cipherssecurity.com/teleport-pricing-alternatives-2026/) · [Bedrock demo (third party)](https://jhooq.com/aws-bedrock-claude-mcp-server-ai-agent-teleport/)

**StrongDM / Delinea:** [docs](https://docs.strongdm.com/) · [release notes](https://docs.strongdm.com/changelog/release-notes) · [approvals](https://docs.strongdm.com/admin/access/approval-workflows) · [log reference](https://docs.strongdm.com/admin/audit/logs/references) · [acquisition (Mar 2026)](https://delinea.com/news/delinea-acquires-strongdm-to-secure-ai-with-continuous-authorization) · [G2 pricing](https://www.g2.com/products/strongdm/pricing) · [comparison](https://www.securecoding.com/compare/teleport-vs-strongdm/)

**Other access and agent products:**
- [Hoop.dev](https://hoop.dev/) ([pricing](https://hoop.dev/pricing), [AI coding](https://hoop.dev/use-cases/ai-coding))
- [Tailscale PAM beta (Aug 2026)](https://tailscale.com/blog/tailscale-pam-beta), [Tailscale PAM database docs](https://tailscale.com/docs/privileged-access-management/how-to/access-database), [Border0 joins Tailscale](https://tailscale.com/blog/border0-joins-tailscale)
- [Formal (a16z, Dec 2026)](https://a16z.com/announcement/investing-in-formal/)
- [Varonis/Cyral](https://www.globenewswire.com/news-release/2025/03/17/3044111/0/en/varonis-acquires-cyral-to-reinvent-database-activity-monitoring.html)
- [Akeyless DB dynamic secrets](https://docs.akeyless.io/docs/create-dynamic-secret-to-sql-db), [Akeyless pricing](https://www.akeyless.io/pricing/)
- [Opal](https://www.opal.dev/)
- [Keycard](https://www.keycard.ai/)
- [Aembit MCP gateway](https://docs.aembit.io/user-guide/deploy-install/mcp-identity-gateway/reference-mcp-gateway/), [Aembit GA](https://aembit.io/blog/aembit-iam-for-agentic-ai-is-now-generally-available/)
- [Astrix (now Cisco)](https://astrix.security/)
- [Arcade pricing](https://www.arcade.dev/pricing), [Arcade pricing update](https://www.arcade.dev/blog/pricing-updates)
- [Composio credential isolation](https://composio.dev/content/credential-isolation-ai-agents)
- [1Password Codex MCP](https://www.1password.com/blog/1password-trusted-access-layer-for-openai-codex), [1Password press](https://1password.com/press/2026/may/openai-codex-integration)
- [Bitwarden SM FAQ](https://bitwarden.com/help/secrets-manager-faqs/)
- [AWS Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing)

**LLM gateways:**
- LiteLLM docs: [docs](https://docs.litellm.ai/docs/), [virtual keys](https://docs.litellm.ai/docs/proxy/virtual_keys), [budgets blog](https://docs.litellm.ai/blog/save-claude-code-costs-with-litellm), [router architecture](https://docs.litellm.ai/docs/router_architecture)
- LiteLLM issues and PRs: [#26672](https://github.com/BerriAI/litellm/issues/26672), [#12905](https://github.com/BerriAI/litellm/issues/12905), [#27480](https://github.com/BerriAI/litellm/issues/27480), [PR #25549](https://github.com/BerriAI/litellm/pull/25549), [#45605](https://github.com/BerriAI/litellm/issues/45619/linked_closing_reference?reference_location=REPO_PULLS_INDEX)
- Portkey and Palo Alto: [Portkey budget limits](https://docs.portkey.ai/docs/product/ai-gateway/virtual-keys/budget-limits), [PANW closes Portkey (May 2026)](https://www.paloaltonetworks.com/company/press/2026/palo-alto-networks-completes-acquisition-of-portkey-to-secure-ai-agents)

**MCP spec:** [transports 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · [authorization 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)

**Market evidence:** [GitGuardian State of Secrets Sprawl 2026 (Mar 2026)](https://blog.gitguardian.com/the-state-of-secrets-sprawl-2026-pr/) · [GitGuardian on agent incidents](https://blog.gitguardian.com/ai-agents-security-for-developers-dont-let-your-agents-become-a-liability/) · [GitGuardian honeytoken response](https://docs.gitguardian.com/honeytoken/respond) · [Claude Code settings leak (The Hacker News, Nov 2026)](https://thehackernews.com/2026/11/claude-codes-dont-ask-again-file.html) · [credential rotation guide (nhimg)](https://nhimg.org/how-to-rotate-database-credentials-without-downtime)

Content from external sources was paraphrased for compliance with licensing restrictions. No passage exceeds 30 consecutive words from a source.
