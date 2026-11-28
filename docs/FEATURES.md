# AegisLease — Feature Log

> **Living document.** Every feature that lands in the product gets a line here.
> Update this file in the same commit that introduces the feature, grouped under
> the matching section below. Newest additions are marked with the branch or
> release that delivered them.

- Last updated: 2026-11-28 (`account-access-hardening` branch — batch 2: webhook retries, pagination, fail-fast, metrics, logging, burn CLI, recovery runbook)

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
- **Every plaintext reveal is audited** — `revealSecretValue` now writes `SECRET_REVEALED` (key, environment, version) into the SHA-256 tamper-evident chain; previously reveals were invisible to the ledger.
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

## Roadmap (tracked separately — see PR descriptions)

- Remaining P0: billing wiring (Dodo Payments — other lane), JIT/webhook/2FA dashboard UI (frontend lane).
- Post-launch: OIDC SSO, folders/tags/search, Node SDK + GitHub Action, importers, SIEM export, MCP-native agent leasing, verified secret rotation with auto-rollback, Terraform provider, k8s operator.
