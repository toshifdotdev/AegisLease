# AegisLease — Feature Log

> **Living document.** Every feature that lands in the product gets a line here.
> Update this file in the same commit that introduces the feature, grouped under
> the matching section below. Newest additions are marked with the branch or
> release that delivered them.

- Last updated: 2026-12-01 (`main` — Dodo Payments Merchant-of-Record SaaS billing + signed Standard Webhooks reconciliation, custom GLSL WebGL Monochrome Noir landing experience, full 2FA/OIDC/SAML/recovery/Honey-Burn web flows, and 11-module security console)

---

## Identity & Access Management

_(branch `account-access-hardening`)_

- **Transactional email service (Resend)** — `email.service.ts` sends verification, password-reset, and invite emails via the Resend REST API. With no `RESEND_API_KEY` configured the API runs in **dev mode**: emails are printed to the server log and new accounts are auto-verified, so local dev and CI never need an inbox.
- **Email verification** — logins are gated behind `emailVerified` when a mail provider is configured (`403 EMAIL_NOT_VERIFIED`); `GET /api/auth/verify-email?token=…` consumes single-use 24 h tokens (hashed in Redis); `POST /api/auth/resend-verification` re-issues links; verification is written to the audit ledger (`EMAIL_VERIFIED`).
- **Password reset** — `POST /api/auth/forgot-password` (enumeration-safe, per-address throttle of 5/hour + per-IP limiter) → single-use 15-minute token → `POST /api/auth/reset-password` rotates the password, **revokes every active session**, clears lockout counters, and audits `PASSWORD_RESET`.
- **Two-factor authentication (TOTP, RFC 6238)** — zero-dependency implementation in `totp.ts` (`node:crypto` HMAC-SHA1, 6 digits, 30 s, ±1 step drift window) compatible with Google Authenticator / 1Password / Aegis. Flow: `POST /auth/2fa/enroll` (base32 secret + `otpauth://` URL, secret stored **envelope-encrypted with the active Master KEK**) → `POST /auth/2fa/confirm` (enables 2FA, returns **8 one-time recovery codes** once — only SHA-256 hashes stored) → login requires `totpCode` or single-use `recoveryCode` (`401 TWO_FACTOR_REQUIRED/INVALID`) → `POST /auth/2fa/disable` requires password confirmation. Machine tokens (PAT/service tokens) cannot manage 2FA.
- **Session/device management** — `GET /auth/sessions` lists active refresh sessions with user-agent/IP/last-used metadata (schema extended); `DELETE /auth/sessions/:id` revokes one; `POST /auth/sessions/revoke-all` signs out everywhere; every revocation audited (`SESSION_REVOKED`).
- **Member management (list / role change / remove)** — `GET /orgs/:orgId/members` (READER+); `PATCH …/members/:userId` with role-weight guards (cannot touch equal/higher roles, only OWNER grants OWNER, cannot change own role) and last-OWNER protection; `DELETE …/members/:userId` removes the member **and revokes all their refresh sessions + org PATs** (O(1) Redis revocation), blocked for self-removal and the last OWNER. All audited (`MEMBER_REMOVED`, `MEMBER_ROLE_CHANGED`).
- **Email invites** — `POST /orgs/:orgId/invites` sends a 7-day single-use invite link (`agl_inv_…`, stored hashed); accepting works at registration (`inviteToken` field) or afterwards via `POST /orgs/invites/accept`; pending invites are listed, re-sendable (rotates the token), and revocable; invites reserve seats against the plan quota; dev mode returns the raw link (`devInviteUrl`). Audited (`MEMBER_INVITED`, `MEMBER_INVITE_REVOKED`).
- **Per-account brute-force lockout** — failed logins on a known account are counted per-email in Redis (`aegis:acctlock:<sha256(email)>`); at `AEGIS_ACCOUNT_LOCKOUT_MAX_ATTEMPTS` (default 5) within `AEGIS_ACCOUNT_LOCKOUT_WINDOW_SECONDS` (default 900 s) the account answers `423 ACCOUNT_LOCKED` with a retry hint — even for correct passwords — and clears on success or password reset.
- **Every plaintext reveal is audited** — `revealSecretValue` now writes `SECRET_REVEALED` (key, environment, version) into the SHA-256 tamper-evident chain; previously reveals were invisible to the ledger. Exports, which decrypt a whole environment, write `SECRETS_EXPORTED` (environment, format, secret count).
- **Audit action set extended** — `EMAIL_VERIFIED`, `PASSWORD_RESET`, `MEMBER_INVITED`, `MEMBER_INVITE_REVOKED`, `MEMBER_REMOVED`, `MEMBER_ROLE_CHANGED`, `TWO_FACTOR_ENABLED`, `TWO_FACTOR_DISABLED`, `SESSION_REVOKED`, `SECRET_REVEALED` (Prisma enum + shared Zod enum, all webhook-filterable).

## Core Vault

- Two-layer **AES-256-GCM envelope encryption** — unique 256-bit DEK per secret version, wrapped by a versioned Master KEK (`crypto/envelope.ts`).
- **Zero-re-encryption KEK rotation** — `POST /api/orgs/:orgId/rotate-kek` re-wraps DEKs only (secrets, DB target URLs, personal overrides, webhook signing secrets) without decrypting a single secret value; SHIELD tier+.
- **Versioned secrets** with rollback (`POST /api/secrets/:id/rollback`), metadata-only listing (no plaintext for READER), plaintext reveal for DEVELOPER+/ADMIN+ on prod.
- **`.env` bulk import / export** — `parseDotenvContent` (comments, quotes, escaped values, inline comments) and `${VAR}` interpolation with cycle detection (`400 CIRCULAR_SECRET_REFERENCE`).
- **Cross-environment drift matrix** — `GET /api/projects/:projectId/secrets/compare` (metadata-only, READER-safe).
- **Personal developer overrides** — per-user encrypted overrides overlaid before interpolation on env-bundle leases.
- **Env-bundle leases** — `POST /api/leases/env-bundle` issues decrypted, interpolated secret bundles in RAM.

## Dynamic PostgreSQL Leasing

- **Ephemeral least-privilege roles** — `pg_advisory_lock(918273645)`-serialized `CREATE ROLE … VALID UNTIL … CONNECTION LIMIT 3` with `statement_timeout`, scoped GRANTs (READ_ONLY / READ_WRITE) (`pg-provisioner.ts`).
- **Heartbeat Dead-Man's Switch** — leases with heartbeats are reaped after 3 missed intervals (`heartbeat_missed_deadman_switch`).
- **Lease renewal & revocation** — `ALTER ROLE … VALID UNTIL` renewals bounded by org/env TTL policy; instant revocation terminates backends and drops roles.
- **Emergency Kill Switch** — project-wide termination of every active Postgres role and proxy token, also auto-fired by canaries.
- **BullMQ TTL reaper** — per-lease delayed expiry jobs (4 attempts, exponential backoff) + periodic drift reconciliation sweep.

## Scoped AI/API Proxy Firewall

- **Policy firewall in atomic Redis Lua** — kill switch → millisecond expiry → HTTP method allowlist → URL path prefix allowlist → per-minute RPM → total quota decrement (`CONSUME_PROXY_QUOTA_LUA`); 403/429 responses with quota headers.
- **Ephemeral proxy tokens (`lse_pxy_…`)** — real upstream API keys never leave the vault; per-request header injection in RAM.
- **Kill Switch integration** — proxy lease revocation is checked O(1) inside the Lua gate.

## Secret Sharing (Burn Links)

- **Burn-after-reading links** — AES-256-GCM encrypted payload in Redis RAM, atomic `GETDEL` single-read semantics (under N concurrent consumes: strictly 1 × 200, N−1 × 410).
- **Bot-safe metadata preview** — `GET /api/burn/:token/meta` never burns the secret (Slack/WhatsApp preview-proof).

## Just-In-Time Break-Glass

- **Access requests** with mandatory incident reason; admin review (approve/deny); approved credentials parked in Redis with matching TTL.
- **One-time atomic claim** — only the original requester can `POST …/claim`; Redis `GETDEL` guarantees single retrieval.

## Intrusion Detection

- **Canary tripwires** — honey-secrets pointing at `/api/canary/cny_…`; hits return a convincing decoy, log `CRITICAL` audit events, fire signed webhooks, and auto-trigger the project Kill Switch.

## Audit & Observability

- **SHA-256 hash-chained audit ledger** — `pg_advisory_xact_lock`-sequenced entries with `prevHash`/`entryHash`; tamper verification pinpoints `brokenAtSequence`.
- **Live SSE audit stream** — Redis Pub/Sub → `GET /api/orgs/:orgId/audit/stream` (`text/event-stream`, token via query param for EventSource).
- **Signed outbound webhooks** — HMAC-SHA256 `x-aegis-signature: t=…,v1=…` (Stripe/Dodo format), event-filtered per project.

## CLI (`@aegislease/cli`)

- `aegislease login / whoami / run` — RAM-only secret injection into child processes, optional dynamic Postgres lease, heartbeats, and **stdout/stderr redaction** (`[REDACTED:AEGIS]`, longest-value-first, buffers wiped on exit).

## Public SQL Sandbox

- **Zero-login demo leasing** — `POST /api/sandbox/lease` provisions real ephemeral roles on a public sandbox DB (service-level IP limiter, SQL-guarded queries, kill endpoint, public audit trail).

## Production Hardening & Infrastructure

_(branch `account-access-hardening`, batch 2 — reliability, observability, operability)_

- **Reliable signed webhook deliveries** — attempt 1 runs inline; failures are retried up to 4 more times with exponential backoff (1s/2s/4s/8s) on a BullMQ queue. Every attempt is persisted in a **`WebhookDelivery` log** (event, attempt number, status code, error, timestamps) queryable at `GET /api/projects/:projectId/webhooks/:webhookId/deliveries`; delivery workers start with the API and drain during graceful shutdown.
- **Pagination on every list endpoint** — shared `?offset=&limit=` contract (max 200) with a `pagination { total, offset, limit, hasMore }` block next to the existing array key: org projects, environment secrets, project leases, webhooks, webhook deliveries, canaries, service tokens, org members, org invites, access requests, and audit entries (old clients keep working — no params still returns data).
- **Production fail-fast config guard** — the API **refuses to boot** in `NODE_ENV=production` on the public development `AEGIS_MASTER_KEK` or `JWT_SECRET` defaults (`assertProductionSecretSafety`).
- **Rate limiter fail mode** — `AEGIS_RATE_LIMIT_FAIL_MODE=open|closed`: the auth surface can fail **closed** (503 `RATE_LIMIT_UNAVAILABLE`) during a Redis outage instead of serving un-metered login attempts; burn/sandbox stay fail-open for availability.
- **Prometheus `/metrics` endpoint** — zero-dependency exposition: `aegislease_http_requests_total{method,route,status}`, `aegislease_http_request_duration_ms` histogram (standard buckets), uptime + heap gauges; route labels are Express route templates (bounded cardinality), unmatched 404 paths collapse into `route="unmatched"`.
- **Structured JSON logging** — `utils/logger.ts`; unhandled errors log with the `x-request-id` correlation id (matching the response header), shutdown/bootstrap/limiter failures emit JSON lines instead of free-text console output.
- **KEK break-glass & backup runbook** — `docs/RECOVERY.md`: offline KEK backup procedure (split knowledge), break-glass steps when a KEK version goes missing, rotation-with-archive guidance, Vault DB pg_dump/PITR backup + restore runbook with audit-chain verification, Redis persistence semantics, and a full-stack recovery checklist; production boot warns when `AEGIS_KEK_ARCHIVE` is unset.
- **`aegislease burn` CLI command** — `npx aegislease burn --payload <text> | --file <path> [--ttl 15m|--label …]` (the landing page's advertised command): human-duration parsing (30s/15m/1h/24h or seconds), file payloads, anonymous or token-scoped creation, prints the shareable `/burn/<token>` URL + expiry. New `createBurnLink` in the CLI API client.

_(branch `infra-hardening`, merged to `main`)_

- **HTTP security headers + request correlation** — nosniff, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy, HSTS (prod-only), `x-powered-by` disabled; `x-request-id` minted or propagated on every request/response.
- **Redis Lua sliding-window rate limiting** — `createRedisRateLimiter` on `/api/auth/login`, `/api/auth/register`, `/api/auth/forgot-password`, `/api/sandbox/*`, `/api/burn/*` with `X-RateLimit-*` / `Retry-After` and `429 RATE_LIMITED`; 120 req/min defaults, env-tunable (`AEGIS_RATE_LIMIT_*_MAX`); sandbox-route namespace deliberately disjoint from the service-level sandbox limiter.
- **Graceful shutdown** — SIGTERM/SIGINT drains HTTP (incl. idle keep-alive sockets), BullMQ worker + queue, Redis, and Prisma with a 10 s forced-exit guard.
- **Production Docker images** — multi-stage non-root Node 22 Alpine images for API (HEALTHCHECK `/api/health`, OpenAPI baked in) and Web; `.dockerignore`; `docker-compose.prod.yml` (vault DB, sandbox DB, Redis, one-shot Prisma migrate, API, Web — all healthchecked).
- **Cloud CI** — `ci.yml` runs typecheck + full Vitest integration suites + builds + both Docker image builds on `main` and `infra-hardening`; `benchmark.yml` runs the cloud benchmark suite and records measured numbers into `docs/BENCHMARKS.md` (auto-committed).
- **Cloud benchmarks** — real runner numbers for envelope crypto, KEK re-wrapping, concurrent PG role provisioning/revocation (advisory-locked), the 300-vs-100 Lua firewall race (strict invariants), and the 200-way GETDEL burn race.
- **OpenAPI 3.1 contract** — `docs/openapi.json` served read-only at `GET /api/openapi.json` (72 paths).
- **PRAGMA hardening test suite** — `hardening.test.ts` verifies security headers, request-id propagation, rate-limit headers, and atomic 429 behavior; `auth-access.test.ts` covers verification, reset, 2FA, sessions, members, invites, and lockout end-to-end.

## Developer Integrations & Token Security (P1)

_(branch `platform-integrations`)_

- **Refresh-token reuse detection (session-family revocation)** — replaying an already-rotated refresh token instantly revokes **every** session of that user, audits `REFRESH_TOKEN_REUSE`, and answers `401 REFRESH_TOKEN_REUSE`.
  **Why:** refresh tokens are the keys that never leave your laptop. If one is stolen (malicious npm package, cloned disk, misconfigured backup), the attacker's first redemption silently replaces yours. Without detection, the thief owns a rolling 30-day identity forever while the real user never notices — their own session keeps "working". With detection, one replay = total lockout + a CRITICAL email, which is exactly how Stripe/Auth0 treat it. Real life: the 2023 CircleCI breach — attackers stole injected CI secrets; reuse detection is the tripwire that turns a silent theft into a loud lockout.
- **Per-token rate limiting (leaked-credential defense)** — every authenticated request consumes a per-token sliding-window quota (`AEGIS_RATE_LIMIT_PRINCIPAL_MAX`, default 600/min), keyed by the token itself, independent of IP.
  **Why:** IP rate limits are useless against a leaked `agl_st_` token: the attacker runs from their own server. Without it, one hardcoded token in a public repo (28.65M secrets leaked on GitHub in 2025 alone) means unbounded secret downloads until a human notices. With it, abuse trips 429 within a minute and the audit trail shows exactly which token. What happens without: your "read-only" CI token exfiltrates your entire env-bundle at 600 requests/second from a datacenter you can't block.
- **Audit retention policy + SIEM export (JSONL / CEF)** — org-level `auditRetentionDays` (PATCH), hourly prune sweep on the reaper timer, and `GET /api/orgs/:orgId/audit/export?format=jsonl|cef` (sequence-ordered, hash chain included, 100k cap). Pruning removes only the oldest part of the chain, logs itself as `AUDIT_PRUNED`, and keeps the last removed hash as the anchor verification starts from; before this, any pruned workspace failed verification. JSON lines carry every hash input (including `organizationId` and `projectId`), so a SIEM can recompute the chain itself.
  **Why:** compliance teams don't read dashboards — they ingest into Splunk/Sentinel. Without export, every SOC2/ISO auditor asks "show me 13 months of access logs" and the answer is "copy-paste from the UI". Without retention, the audit table grows forever (or gets wiped wholesale, destroying evidence). What happens without: a customer's security review stalls on the exact feature Vault sells as "audit everything", and a 2-year-old vault becomes a 400 GB table nobody can afford to query.
- **Secret folders + tags + search** — `folder` (path-like) and `tags` (max 10) on secrets, `?search=&folder=&tag=` filters on the metadata list.
  **Why:** at 40+ secrets per project, a flat alphabetical list is where prod credentials get pasted into the wrong service. Folders (`payments/stripe`) and tags (`billing`) give structure and blast-radius clarity; search finds "which env has the Resend key" in one query. What happens without: engineers stop maintaining the vault because it's unusable at scale, and secrets regress to `.env` files on laptops — the exact failure mode AegisLease exists to kill.
- **`@aegislease/sdk` Node package** — the typed API client extracted from the CLI (env-bundle leases, dynamic PG leases, heartbeats, renew/revoke, burn links, whoami), now shared by the CLI and available to any Node/TS service.
  **Why:** every backend team eventually needs secrets programmatically (worker starts, queue consumers, cron jobs). Without an SDK, they curl raw endpoints with hand-rolled auth and forget heartbeats — so Dead-Man's Switch kills their job at hour 2 of a 4-hour run. With it, one typed call provisions a least-privilege role with correct cleanup, the same way the CLI does. What happens without: SDK-shaped pressure pushes teams back to static `DATABASE_URL`s.
- **Official GitHub Action (`integrations/github-action`)** — composite action: injects ephemeral secrets (and optional ephemeral PG lease) into the job's process RAM, redacts leaks to `[REDACTED:AEGIS]`, auto-revokes on exit, heartbeats supported.
  **Why:** GitHub `secrets:` are masked but *static* — anything echoed into a build artifact or read by a dependency lives forever. Without this, "just paste the prod database URL into repo secrets" remains the default because the safe path is harder than the unsafe path. What happens without: CI becomes the largest standing collection of long-lived production credentials in the company (see: CircleCI 2023, Travis CI 2021).
- **`aegislease export` CLI command** — prints resolved env (personal overrides + `${VAR}` interpolation) as dotenv/JSON **to stdout**, then immediately revokes the lease. RAM-only, nothing on disk.
  **Why:** some tools can't run under `aegislease run` (debuggers, IDE launchers). Without export, the escape hatch becomes "download the .env file" — a permanent plaintext copy on disk that outlives the project. With it, even the exception path stays ephemeral.
- **Breach-list password screening (HIBP k-anonymity)** — `AEGIS_PASSWORD_BREACH_CHECK=on` screens registration/reset passwords against known breaches using only a 5-char SHA-1 prefix (the password never leaves the process); fail-open on API outage.
  **Why:** credential stuffing replays billions of leaked password pairs; a strong-looking password that was already pwned elsewhere is the #1 account-takeover vector. NIST SP 800-63B explicitly requires checking new passwords against breach corpora. What happens without: `CorrectHorse9!` gets used on the vault that holds every other credential — single point of total compromise via a password reused from a 2019 forum leak.
- **CRITICAL-event email alerts** — canary trips, kill switches, and refresh-token reuse email every OWNER/ADMIN immediately (via Resend), suppressed 5 minutes per (org, action, target) so alert storms can't repeat.
  **Why:** a canary trip at 3 AM is worthless as a dashboard row. Without push alerts, the mean-time-to-notice for an active intrusion is "whenever someone opens the audit tab" — days. What happens without: the Kill Switch fires, the attacker's sessions die, they retry hourly for a week until someone looks — and the vault that detected the breach still couldn't tell a human.

## Agentic Vault (P2)

_(branch `agentic-vault`)_

- **`@aegislease/mcp-server` — credentials for AI agents over the Model Context Protocol.** Hand-rolled stdio JSON-RPC MCP server (zero runtime deps beyond the SDK). Tools: `aegis_whoami`, `aegis_list_projects`, `aegis_list_secret_keys` (metadata only — never values), `aegis_query` (read-only SQL run server-side), `aegis_proxy_call`, `aegis_revoke_lease`, `aegis_heartbeat`, `aegis_list_agents`, `aegis_share_burn_link`. `aegis_lease_database`, which returns a temporary database password, is offered only when `AEGIS_MCP_ALLOW_DB_CREDENTIALS=1` is set on a local stdio server and never on the hosted endpoint.
  **Why:** MCP is how AI tools (Claude, Cursor, VS Code agents) connect to systems — and today that means pasting static API keys into agent configs. **Without it:** every AI worker holds a permanent copy of your strongest secrets in a config file (the .env problem reborn at agent scale). **With it:** an agent reads data through `aegis_query` (`POST /api/leases/query`): the server issues a 60-second read-only login, runs one statement in a read-only transaction through a cursor (the extended protocol rejects a second statement), returns at most `maxRows` rows and revokes the login before answering, so no credential enters the model's context. The stdio server also tracks every lease it issued, keeps them alive with heartbeats while the session runs, and revokes them when the client closes the session or the process gets SIGTERM; if it dies without cleaning up, the missed heartbeats end the leases.
- **Existing-role leases.** Admins approve existing database roles per target (`PUT /api/projects/:projectId/db-targets/:targetId/roles`, each with a declared access level). A lease or `aegis_query` call can then ask for `grantRole` instead of the built-in scope: the lease role inherits that role's privileges (on PostgreSQL 16+ without the right to `SET ROLE` to it). Roles with SUPERUSER, CREATEROLE, REPLICATION or BYPASSRLS, directly or through inheritance, and the server-file or signal predefined roles are refused, both when approved and again at issue time.
- **Revocation keeps what a lease created.** If a lease owned objects (possible on PostgreSQL 14 and older, or clusters that kept `CREATE` on `public`), revocation reassigns them to the connector role before dropping the lease role, and records `keptObjects` in the audit entry, instead of dropping them with `DROP OWNED BY`.
- **Verified database-target credential rotation with auto-rollback.** `POST /api/projects/:projectId/db-targets/:targetId/rotate`: prove the current credential → `ALTER ROLE` to a fresh 192-bit password → **open a brand-new connection with the candidate credential to prove it works** → only then persist the re-encrypted URL → audit `DB_TARGET_ROTATED` + webhook. Any failure after the ALTER rolls the password back before the caller sees an error (ALTER ROLE is transactional in PostgreSQL).
  **Why:** credential rotation is the security practice everyone skips because a botched rotation bricks the target at 2 AM. **Without it:** a leaked admin URL stays live for months. **With it:** rotation becomes a safe weekly cron — the test-connection step guarantees the stored URL can never go stale.
- **Dead-Man's Switch for AI-agent proxy leases.** Scoped proxy leases now accept `heartbeatIntervalSeconds`; a proxy lease whose agent stops heartbeating is reaped after 3 missed intervals (reason `heartbeat_missed_deadman_switch`), killing the proxy token even though its quota and TTL are unspent.
  **Why:** an AI agent that crashes mid-loop leaves its proxy token fully armed — quota still burning against the upstream. **Without it:** TTL is the only death, and TTLs are long enough to be expensive. **With it:** the token dies minutes after the agent does.
- **Agent usage reporting.** The proxy Lua firewall counts `usedRequests` atomically per call; `GET /api/leases/:leaseId/usage` returns per-lease burn-down (used/remaining/max) and `GET /api/projects/:projectId/agent-usage` aggregates by agent identity (`issuedTo`), sorted by spend.
  **Why:** "which agent burned our OpenAI budget this weekend?" is currently unanswerable. **Without it:** proxy tokens are anonymous black boxes. **With it:** per-agent cost attribution, anomaly detection, and one-click revocation of the offending agent's lease.
- **Honey-burn links.** `POST /api/burn` with `honey: { projectId, autoKillSwitch }`: the burn link reveals its bait payload normally (the intruder suspects nothing) but the reveal raises a `CRITICAL` `CANARY_TRIGGERED` audit event + signed webhook, and optionally fires the project Emergency Kill Switch. Creation requires ADMIN on the baited project.
  **Why:** Slack/DM-shared credentials are the top leak vector — this turns the leak vector into a sensor: whoever reveals the bait proves they trafficked in stolen credentials, and the response is automatic.
- **SDK grew with the platform:** `listOrgProjects`, `listEnvironmentSecretMetadata`, `getLeaseUsage` — and the MCP server is built entirely on `@aegislease/sdk`, proving the SDK surface.

## Per-Tenant Vault & Agent Streaming (P2, continued)

_(branch `agentic-vault`)_

- **Per-tenant embedded vault (per-org KEK hierarchy)** — every organization now mints its **own 256-bit tenant KEK** on first use, wrapped by the deployment Master KEK (`Organization.orgKekEnvelope` + `dataKekVersion`). All org-scoped data — secret versions, database-target URLs, webhook signing secrets, JIT claim credentials — is DEK-wrapped by **that org's KEK** (`keyType: "org"` on every envelope; legacy rows without keyType keep decrypting via the deployment keyring, fully backwards compatible). `POST /orgs/:orgId/rotate-kek` now rotates the **tenant** KEK and re-wraps the org's DEKs in one transaction — deployment key changes never touch tenant DEKs (the keyring archive covers old org-KEK wrappers).
  **Why:** multi-tenancy previously meant shared infrastructure but a shared encryption key — one keyring compromise exposed every tenant. **With it:** tenant A's compromise is cryptographically contained; a SaaS builder can hand auditors per-tenant key boundaries; and this is the foundation the embedded-vault product needs.
- **Proxy SSE streaming passthrough** — upstream `text/event-stream` responses (OpenAI/Anthropic token streaming) now pipe through the proxy **chunk by chunk** instead of buffering; every chunk still passes through the same Lua firewall decision made up front.
  **Why:** AI clients (and the agents using them) depend on token-by-token streaming — a buffering proxy turns a 1-second first token into a 30-second blank screen and breaks SSE client libraries outright.
- **Estimated spend limits for agent proxy leases** — `costPerRequestUsd` + `spendCapUsd` on scoped proxy leases, enforced **atomically inside the Lua firewall** (micro-USD integer math): a request whose estimated spend (requests so far + 1, × the price per request you set) would pass the limit answers `429 SPEND_CAP_EXCEEDED` before any upstream call. Usage endpoints report `spentUsd` per lease and agent. This is an estimate: upstream token usage is not read, so one long completion and one short one count the same.
  **Why:** a dollar ceiling is easier to reason about than a request count. **Limit:** it only matches real spend when calls cost about the same; metering actual `usage` from responses is planned.
- **Hosted MCP HTTP transport** — `POST /api/mcp` speaks the MCP protocol directly (JSON-RPC over HTTP, bearer/PAT auth): agents connect to the hosted endpoint without running the stdio server locally. Every tool call rides the normal auth, RBAC, per-token rate limit, and audit stack.

- **Agent identity registry** — `POST/GET/DELETE /api/projects/:projectId/agents`: named persistent identities per project. Scoped proxy leases accept `agentId` and link to the identity (`issuedTo` becomes `agent:<name>`, `Lease.agentIdentityId`), so usage reports aggregate by registered agent name and revoking an identity blocks any new lease under it. Audited (`AGENT_IDENTITY_CREATED` / `AGENT_IDENTITY_REVOKED`).
  **Why:** free-text `issuedTo` strings are unenforceable — any caller could claim to be any agent. A registry makes spend attribution tamper-evident and gives ops a clean kill switch per agent.
- **`aegis_proxy_call` MCP tool** — agents call third-party APIs (OpenAI, Stripe, ...) through the scoped proxy: AegisLease injects the vault-stored credential **server-side**; the agent's conversation only ever sees the upstream response. Lease caching mints/reuses one proxy lease per (project, env, secret, upstream), re-minting transparently on expiry; optional `agentId` attributes spend to a registered identity. Verified in CI: the tool output contains the upstream answer and **never** the API key.
  **Why:** without this, an AI agent that needs to call OpenAI must hold `sk_live_...` in plaintext config/context — readable by the model, exfiltratable via prompt injection, and impossible to revoke selectively. With it, the key stays in the vault behind the Lua firewall (method/path allowlists, quota, dead-man switch, spend cap).

## Kubernetes Self-Hosting & HA (P3 triage — "needed now" tier)

_(branch `agentic-vault`)_

- **Helm chart (`charts/aegislease`)** — full K8s deployment of the stack: Vault + Sandbox PostgreSQL StatefulSets (PVCs), Redis (AOF), a **pre-install/pre-upgrade Prisma migration Job** (built from the API Dockerfile's `build` stage, which carries the Prisma CLI), the API Deployment (**2 replicas, rolling updates with `maxUnavailable: 0`**, readiness/liveness probes on `/api/health`, **PodDisruptionBudget**), the web dashboard, and an optional Ingress routing `/api` to the API and `/` to the web. Credentials via a chart-managed Secret or bring-your-own (ExternalSecrets/SealedSecrets compatible); in-chart databases can be disabled in favor of managed PostgreSQL/Redis.
  **Why:** self-hosting previously meant docker compose — anyone running Kubernetes had to hand-write YAML for the whole stack, which is exactly the friction that makes people skip self-hosting (and stay on inferior managed tools). **Without it:** a K8s team evaluating AegisLease stalls at deployment, the first step of the evaluation. **With it:** `helm install` one command, production knobs (managed DB mode, BYO-Secret, API scaling) documented.
- **`docs/HIGH_AVAILABILITY.md`** — where state lives and what's safe to lose, the reference architecture (stateless API replicas + managed PostgreSQL PITR + Redis), zero-downtime deploy flow (additive pre-upgrade migrations + SIGTERM draining + rolling `maxUnavailable: 0` + PDB), a failure-modes table, and a scaling checklist (per-process metrics scraping, PgBouncer, `fail-closed` posture).
  **Why:** "is this production-ready?" is the first enterprise question, and the answer must be a runbook, not vibes. **Without it:** every deploy is a white-knuckle event and a DB failover is a recovery project instead of a 15-minute verified restore. **With it:** HA is achieved through *architecture that already exists* — stateless API replicas, Redis with acceptable-by-design loss, managed Postgres with PITR — documented instead of hand-waved.

## Enterprise SSO & KMS Auto-Unseal (P3 gates, implemented)

_(branch `agentic-vault`)_

- **OIDC SSO — authorization-code flow with PKCE, zero dependencies.** `GET /api/auth/oidc/authorize` (redirect or `?format=json` for SPAs) → provider login → `GET/POST /api/auth/oidc/callback`. Works with any standard provider (Okta, Entra ID, Google, GitLab, Auth0) via its discovery document. Identity confirmed through the provider's userinfo endpoint (single-use code + PKCE verifier prove the caller — no JWKS machinery needed). Accounts **link by verified email**: existing users log in, new emails get an SSO-only account (unusable random password, personal workspace, `emailVerified` from the provider). Unverified provider emails are rejected (`403 OIDC_EMAIL_NOT_VERIFIED`). State is single-use in Redis (10 min) — CSRF + replay protection. Every SSO login audited (`OIDC_LOGIN`).
  **Why:** SSO is the enterprise procurement gate — companies above ~100 employees will not buy a security product whose credentials live outside their IdP. **Without it:** every developer gets a *second* password (weakest-link problem — reused breach passwords are the #1 ATO vector, which is exactly why we added breach screening), and offboarding misses the vault: an employee leaves the company, Okta disables them, but the static AegisLease password keeps working. **With it:** deprovisioning in the IdP instantly locks the vault; MFA and device policies are inherited from the provider.
- **KMS-wrapped Master KEK ("auto-unseal")** — the deployment Master KEK no longer needs to live in an env var. `scripts/kms-wrap.ts` wraps it once with the configured provider (AWS KMS via hand-rolled SigV4, or HashiCorp Vault Transit — both zero dependencies via `node:crypto` + fetch); the deployment env holds only the **ciphertext envelope** (`AEGIS_MASTER_KEK_ENVELOPE`). At boot the API unwraps it into process memory (`resolveMasterKekFromEnv` runs before the keyring module loads), validating it is a 64-hex key and refusing to boot otherwise. Backwards compatible: no envelope = env-var mode as before; the production fail-fast guard skips the KEK check in KMS mode.
  **Why:** the Master KEK is the one credential that decrypts every tenant's data — leaving it in a `.env` file means a leaked env file (CI logs, misconfigured Docker layers, support screenshots) is a *total* vault compromise, and rotating the env var means touching every deployment. **Without it:** the "no plaintext keys on the host" policy that enterprises enforce (and cloud security reviews check first) is impossible to satisfy — the KEK sits in exactly the storage the product tells customers not to use. **With it:** the plaintext KEK exists only in API memory; env holds ciphertext only decryptable *by the cloud key service*, whose access is IAM-gated, audit-logged by the provider, and revocable — this is Vault's "auto-unseal" equivalent, and a differentiator at our tier (Doppler/Infisical don't expose it).

## SAML 2.0 SSO & SCIM 2.0 Lifecycle Automation (P3 gates, implemented)

_(branch `agentic-vault`)_

- **SAML 2.0 SP** — per-org IdP configuration (`POST/GET/DELETE /api/orgs/:orgId/saml/config`, admin-only: IdP entity ID, SSO URL, X.509 certificate + SHA-256 fingerprint verification), SP metadata (`GET /api/auth/saml/:orgId/metadata`), login initiation via the HTTP-Redirect binding (`GET /api/auth/saml/:orgId/login` — deflate+base64 AuthnRequest), and the ACS endpoint (`POST /api/auth/saml/:orgId/acs`) validating the signed assertion with an in-house **XML-DSig verifier**: exclusive XML canonicalization over the assertion and SignedInfo, RSA-SHA256 signature verification with the IdP X.509 certificate (`crypto.X509Certificate`), digest/Reference checks, condition window + audience + InResponseTo + recipient validation — every rejection a machine-readable code (`DIGEST_MISMATCH`, `AUDIENCE_MISMATCH`, `IN_RESPONSE_TO_UNKNOWN`, `ASSERTION_EXPIRED`...). Accounts link by NameID/email through the same SSO linking used by OIDC; logins audited (`SAML_LOGIN`).
  **Why (beyond OIDC):** OIDC covers modern IdPs, but large enterprises — finance, healthcare, government contractors — run **SAML-only** IdPs (legacy Entra configurations, SAP, Salesforce, Ping). SSO without SAML leaves them out entirely. The verifier targets the mainstream IdP shapes and **requires provider-compat testing (Okta/Entra) before production** — XML-DSig is the one protocol where hand-rolled code must be proven against real IdPs, and we say so explicitly rather than claiming universal compatibility.
- **SCIM 2.0 lifecycle automation (RFC 7644)** — `POST/GET/DELETE /api/orgs/:orgId/scim/tokens` (admin-minted `agl_scim_...` bearer tokens, O(1) revocation) and the full `/scim/v2` surface: ServiceProviderConfig, `POST/GET/PUT/PATCH/DELETE /Users` with the `userName eq "..."` filter IdPs use during imports. **Joiner:** provisioning creates an SSO-style account (provider-verified email, unusable password) linked to the org. **Leaver:** deactivation (`active=false` via PATCH/PUT/DELETE) revokes **every refresh session and org PAT** and blocks login (`403 ACCOUNT_DEACTIVATED`) — enforced in `requireAuth` and the login path. Reactivation restores access.
  **Why (beyond OIDC):** SSO solves *authentication at login*; SCIM solves the *lifecycle around it*. **Without SCIM:** offboarding = IT disables the IdP account, but the vault account keeps its refresh sessions for up to 30 days — a compliance finding, not an edge case. **With it:** the leaver event in Okta/Entra triggers deprovisioning that revokes sessions and tokens in the same transaction, audited in the chain — the answer to "how do you *guarantee* departed employees lose access?"

## SaaS Billing & Monochrome Noir Console (`main`)

- **Dodo Payments Merchant-of-Record Billing (`apps/api/src/modules/billing/`)** — server-mapped subscription checkout sessions (`POST /api/orgs/:orgId/billing/checkout` for `WARD`, `SHIELD`, `CITADEL` across `monthly` and `annual`), 24-hour hosted Customer Portal sessions (`POST /api/orgs/:orgId/billing/portal`), live quota & usage telemetry (`GET /api/orgs/:orgId/billing`), and raw-body Standard Webhooks verification (`POST /api/webhooks/dodo` via `client.webhooks.unwrap` mounted prior to `express.json()`). Webhook deliveries are atomically deduplicated in PostgreSQL (`BillingWebhookEvent`) inside the same transaction that updates `Organization.planTier`/`subscriptionStatus` and appends `BILLING_SUBSCRIPTION_UPDATED` to the `SHA-256` hash-chained audit ledger.
- **Monochrome Noir Web Experience & 11-Module Security Console (`apps/web/`)** — custom GPU GLSL volumetric light-curtain fragment shader (`NoirBeamCanvas` with 2D fallback), split-pane authentication supporting RFC 6238 TOTP / recovery codes / OIDC PKCE / SAML 2.0 / HIBP-screened password reset / email verification, Honey-Burn link generator, `⌘K` command bar, and dedicated console views for Secrets Explorer, Cross-Env Drift Matrix, Dynamic PostgreSQL Leases + Verified Target Rotation, AI Spend-Capped Proxy + Agent Registry + MCP config, JIT Break-Glass, Canary Honey-Secrets, Signed Webhooks + Delivery Retry Logs, Live SSE Audit + JSONL/CEF SIEM export, Team RBAC + Invites + PATs + CI/CD Service Tokens, SAML/SCIM/2FA/Sessions, and Workspace Billing.

## Future Extensions

- Optional IaC & orchestrator ecosystems: Terraform provider (`aegislease_secret`, `aegislease_database_target`), native Kubernetes Operator (`AegisSecretSync` CRD), and WebAuthn hardware passkeys.
