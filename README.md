<div align="center">

# 🛡️ AegisLease

**Zero-Trust Secret Vault & Ephemeral PostgreSQL / API Credential Lease Broker**

Secrets nobody holds. Databases nobody owns. Credentials that die the second they should.

`Express + TypeScript` · `Prisma + PostgreSQL` · `Redis 7 (Lua)` · `BullMQ` · `Next.js` · `AES-256-GCM`

[API Contract](docs/openapi.json) · [Feature Deep Dive](docs/FEATURES_DEEP_DIVE.md) · [Cloud Benchmarks](docs/BENCHMARKS.md)

</div>

---

## Why AegisLease exists

Two broken habits leak production data more than any 0-day:

1. **Static `DATABASE_URL`s.** A shared superuser password on every laptop and CI runner that never expires and can be copied forever.
2. **Raw API keys in `.env` files.** Pasted into Slack, baked into Docker layers, read by every AI coding agent with full method access — including `DELETE`.

AegisLease replaces both with **leased, least-privilege, provably dying credentials**:

- A developer or CI job **leases** a PostgreSQL role that is created for the request (`CREATE ROLE ... VALID UNTIL ... CONNECTION LIMIT 3`), has strictly `SELECT` or `SELECT/INSERT/UPDATE/DELETE` grants, is swept by a **BullMQ reaper** the exact second it expires, and vanishes if the client stops sending heartbeats (**Dead-Man's Switch**).
- An AI agent or contractor calls OpenAI/Stripe through a **scoped proxy token** whose every request is evaluated by an **atomic Redis Lua firewall** (kill switch → expiry → method allowlist → path allowlist → RPM → total quota). The real key never leaves the vault.
- Every secret is encrypted with **two-layer AES-256-GCM envelope encryption** — a unique 256-bit DEK per secret version, wrapped by a versioned Master KEK. KEK rotation re-wraps DEKs only and **never decrypts a single secret value**.
- If anything is suspicious, one call to the **Emergency Kill Switch** (or one hit on a **Canary Tripwire**) terminates every active Postgres backend and proxy token for the project in milliseconds.

## The console

![Database leases: a live read-only login with its time left, Extend and Revoke](docs/screenshots/console-leases.png)

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/console-overview.png" alt="Overview with a failed revocation drill flagged" /><br /><sub>Overview: who has access now, and what needs attention</sub></td>
    <td width="50%"><img src="docs/screenshots/console-receipt.png" alt="Signed revocation receipt" /><br /><sub>A signed receipt proving a login and its sessions are gone</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/console-drill.png" alt="A passed revocation drill" /><br /><sub>Revocation drills test that revoking works on each database</sub></td>
    <td><img src="docs/screenshots/console-access-requests.png" alt="Access requests with two approvals" /><br /><sub>Break-glass access requests, with two approvals for production</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/console-ai-proxy.png" alt="AI proxy tokens" /><br /><sub>AI proxy tokens with request quotas and spend caps</sub></td>
    <td><img src="docs/screenshots/console-secrets.png" alt="Secrets in an environment" /><br /><sub>Secrets with versions, tags and personal overrides</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/console-drift.png" alt="Drift between environments" /><br /><sub>Drift: keys missing or different between environments</sub></td>
    <td><img src="docs/screenshots/console-canaries.png" alt="Canary keys" /><br /><sub>Canary keys that alert, and can run the kill switch, when used</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/console-webhooks.png" alt="Signed webhooks" /><br /><sub>Signed webhooks with delivery history and retries</sub></td>
    <td><img src="docs/screenshots/console-audit.png" alt="Hash-chained audit log" /><br /><sub>A hash-chained audit log, live and verifiable</sub></td>
  </tr>
</table>

Screens show synthetic data.

## How it compares

Checked against public documentation in December 2026. Every cell, with its source, is in [docs/MARKET_RESEARCH.md §2](docs/MARKET_RESEARCH.md#2-capability-matrix). ✅ documented · partial = documented with a real limit · ❌ not offered · — outside the product's category · ? not established in the sources we reviewed.

| What you need | AegisLease | Infisical | Doppler | HashiCorp Vault | Teleport | StrongDM |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Team secrets with history and rollback | ✅ | ✅ | ✅ | ✅ | — | — |
| Short-lived PostgreSQL logins for people and jobs | ✅ built-in scopes or approved existing roles | ✅ | partial (Enterprise, cloud IAM) | ✅ | ✅ | ✅ |
| The database confirms access ended, including open sessions | ✅ NOLOGIN, terminate, verify | partial (PAM ends at disconnect; lease revocation SQL is user-written) | ? | partial (user-written revocation SQL) | ✅ through its proxy | ? |
| An agent reads a database without the credential entering the model's context | ✅ `aegis_query`, read-only | ✅ | ❌ | ❌ | ✅ | partial |
| An agent calls an API without seeing the key | ✅ | ✅ | ❌ | — | partial | partial |
| Reach a database in a private network without opening it | ✅ outbound connector ([guide](docs/CONNECTOR.md)) | ✅ | partial | partial (self-host inside the network) | ✅ | ? |
| Request and approve temporary access | ✅ named approvers, two for production, Slack and Teams review links | ✅ | ? | ? | ✅ | ✅ |
| Record what was done during database access | partial (grants and `aegis_query` statements only) | ✅ | — | ❌ | ✅ | ✅ |
| Detect and contain a leaked credential | ✅ canary key → kill switch | partial (scanning) | ? | ? | ✅ manual lock | ? |
| Tamper-evident audit log with SIEM export | ✅ hash chain, CEF/JSONL | ✅ | partial (3 or 90 days) | partial (no hash chain documented) | ? | ✅ |
| Self-host | ✅ Helm | ✅ (some features paid) | partial (Enterprise) | ✅ | ✅ | ? |

Where AegisLease is different: revocation the database itself confirms without a gateway in the connection path, and per-request policy checks in the agent proxy (revocation, expiry, method, path, rate and quota in one Redis Lua call). The console reports refused proxy calls and warns about repeated denials. The proxy scrubs literal credential echoes from replies, and leases can block provider token-issuing paths. The proxy's dollar cap is metered on the token usage OpenAI and Anthropic report: each call holds its worst-case cost before it's sent and pays its real cost afterwards, so concurrent calls can't jointly pass the cap.

## Plans

Four workspace plans: Spark (free), Ward, Shield and Citadel. Leases, the private-network connector, revocation receipts, the MCP server and the audit log come with every plan. The AI proxy and webhooks start at Ward; scheduled revocation drills, approval policies, workspace key rotation and SAML sign-in at Shield; SCIM provisioning at Citadel. Limits count across the whole workspace, and each person can own one free workspace. [docs/PLANS.md](docs/PLANS.md) lists every limit, where it's enforced and what happens on a downgrade.

## Architecture

### Two-Layer Envelope Crypto & Zero-Re-Encryption KEK Rotation

```mermaid
flowchart TD
    subgraph WRITE["Encrypt a secret version"]
        P[Plaintext] --> DEK["Generate unique 256-bit DEK in RAM"]
        DEK --> L1["Layer 1: AES-256-GCM(plaintext, DEK)\n-> ciphertext + iv + authTag"]
        DEK --> L2["Layer 2: AES-256-GCM(DEK, Master KEK vN)\n-> encryptedDek + dekIv + dekAuthTag"]
        L1 --> PG[("PostgreSQL\nSecretVersion row")]
        L2 --> PG
        KEKRING["Versioned KEK Keyring\nv1, v2, ... (AEGIS_MASTER_KEK / AEGIS_KEK_ARCHIVE)"] -.->|active KEK| L2
    end

    subgraph ROTATE["POST /api/orgs/:orgId/rotate-kek"]
        OLD["Old KEK"] -->|unwrap DEK only| W[Re-wrap with New KEK]
        W --> PG2[("Same ciphertext, same iv,\nnew encryptedDek + kekVersion")]
        note["⚠️ Zero secret plaintext is ever decrypted during rotation"] -.-> W
    end
```

### Dynamic PostgreSQL Broker — Advisory Lock, Grants, BullMQ Reaper

```mermaid
sequenceDiagram
    participant C as Client / CLI
    participant A as AegisLease API
    participant P as Target PostgreSQL
    participant Q as BullMQ Reaper (Redis)

    C->>A: POST /api/leases (scope, ttl, heartbeat?)
    A->>P: SELECT pg_advisory_lock(918273645)
    A->>P: CREATE ROLE lease_ab12cd34ef56 LOGIN PASSWORD '...' VALID UNTIL '<expiry>' CONNECTION LIMIT 3
    A->>P: ALTER ROLE ... SET statement_timeout = '5s'
    A->>P: GRANT SELECT (READ_ONLY) or SELECT,INSERT,UPDATE,DELETE (READ_WRITE)
    A->>P: SELECT pg_advisory_unlock(918273645)
    A->>Q: schedule exact-TTL expiry job (delay = ttl)
    A->>C: 201 { roleName, connectionUrl }
    Note over C,P: Client works with the leased role — or sends heartbeats
    alt TTL reached / manual revoke / heartbeat missed (3× interval)
        Q->>P: pg_terminate_backend(pid) + REVOKE + DROP OWNED BY + DROP ROLE
        Q->>A: lease status = EXPIRED / REVOKED (+ SHA-256 audit entry)
    end
```

### Redis Lua AI-Proxy Policy Firewall (single-threaded = atomic)

```mermaid
flowchart LR
    REQ["POST /api/proxy/:token/v1/chat/completions"] --> LUA{"Atomic Lua script\n(CONSUME_PROXY_QUOTA_LUA)"}
    LUA -->|"EXISTS key?"| NOTFOUND["401 PROXY_TOKEN_INVALID"]
    LUA -->|"revoked flag / expired ms"| BLOCK["403 LEASE_REVOKED / LEASE_EXPIRED"]
    LUA -->|"method not in allowlist"| METHOD["403 PROXY_METHOD_FORBIDDEN"]
    LUA -->|"path outside prefixes"| PATH["403 PROXY_PATH_FORBIDDEN"]
    LUA -->|"minute bucket ≥ maxRpm"| RPM["429 PROXY_RATE_LIMITED"]
    LUA -->|"remainingRequests ≤ 0"| QUOTA["429 QUOTA_EXHAUSTED"]
    LUA -->|"HINCRBY -1 → OK"| FWD["Inject real key header in RAM → fetch upstream → stream response\n(x-aegis-quota-remaining)"]
    KS["Emergency Kill Switch flag\n(O(1) check first)"] -.-> LUA
```

### Backend layout — `Routes -> Controller -> Service`

```mermaid
flowchart TD
    R["<module>.routes.ts\nExpress router + auth middleware"] --> C["<module>.controller.ts\nZod validation, req/res, status codes"]
    C --> S["<module>.service.ts\nEnvelope crypto · pg DDL · Redis Lua · Prisma tx · SHA-256 audit"]
    S --> P[("Vault PostgreSQL")]
    S --> RD[("Redis 7 + BullMQ")]
    S --> T[("Target / Sandbox PostgreSQL")]
    note["Controllers never write SQL; services never touch req/res.\nInternal workflows call services directly (canary → kill switch)."] -.-> S
```

## Cloud CI benchmarks

Measured on a Linux GitHub Actions runner (PostgreSQL 16 + Redis 7 service containers) — run of
**2026-11-27, commit [`b5f0212`](https://github.com/toshifdotdev/AegisLease/commit/b5f0212)**, recorded verbatim in
[`docs/BENCHMARKS.md`](docs/BENCHMARKS.md):

| Workload | Iterations | Throughput (ops/sec) | p50 (ms) | p95 (ms) | p99 (ms) |
| :--- | ---: | ---: | ---: | ---: | ---: |
| AES-256-GCM two-layer envelope encrypt+decrypt (fresh DEK per secret) | 1,000 | 13,082.00 | 0.07 | 0.14 | 0.18 |
| Master KEK DEK re-wrapping (rotation without decrypting secret ciphertext) | 500 | 19,712.29 | 0.02 | 0.05 | 0.09 |
| Dynamic PG role provisioning — 25 concurrent (advisory lock + CREATE ROLE) | 25 | 66.67 | 248.41 | 357.57 | 367.56 |
| Dynamic PG role revocation — 25 concurrent (terminate + DROP ROLE) | 25 | 90.88 | 164.00 | 261.25 | 270.38 |
| Scoped AI Proxy Redis Lua firewall — 300 concurrent vs 100 cap | 300 | 489.30 | 410.97 | 538.12 | 548.36 |
| Burn-After-Reading GETDEL race — 200 concurrent consumes | 200 | 983.14 | 178.23 | 190.12 | 199.25 |

Every run also asserts its concurrency invariants and fails the workflow otherwise: the Lua firewall admitted
**strictly 100 of 300** concurrent calls (200 × `429`), and the burn race produced **strictly 1 winner** with
**199 × `410 Gone`**.

## Quickstart

### 1. One command, full production-shaped stack

```bash
cp .env.example .env            # then set AEGIS_MASTER_KEK + JWT_SECRET (real random values)
docker compose -f docker-compose.prod.yml up --build
```

| Service | URL | Notes |
| :--- | :--- | :--- |
| `aegis-web` | http://localhost:3000 | Next.js noir dashboard |
| `aegis-api` | http://localhost:4000 | Hardened API — security headers, `x-request-id`, Redis Lua rate limits |
| API contract | http://localhost:4000/api/openapi.json | OpenAPI 3.1 (read-only) |
| Health | http://localhost:4000/api/health | Docker `HEALTHCHECK` target |

The stack ships two PostgreSQL 16 instances (vault + lease target), Redis 7, a one-shot
`prisma migrate deploy`, and non-root, multi-stage images built from `apps/*/Dockerfile`.
It needs `RESEND_API_KEY`, because production mode refuses to start without account email.
For local development without email, run `npm run infra:up` and the API and web dev servers instead.

### 2. Run any command with ephemeral secrets — RAM only, never on disk

Use the checkout-backed CLI from your application directory and assign the PostgreSQL target to the environment you select. [Clean-consumer quickstart](docs/CONSUMER_QUICKSTART.md)

- Secrets exist **only in the child process RAM** — no `.env` files are written.
- The CLI pipes `stdout`/`stderr` and scrubs any accidental leak of every leased
  value into `[REDACTED:AEGIS]` before it can hit CI logs, then wipes its buffers.
- Kill the laptop mid-job? The **heartbeat Dead-Man's Switch** reaps the role after 3 missed intervals.

### 3. Provision a lease from code

```bash
curl -X POST http://localhost:4000/api/leases \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "projectId": "...", "environment": "staging", "databaseTargetId": "...", "scope": "READ_ONLY", "ttlSeconds": 900 }'
# -> { lease: {...}, credentials: { username: "lease_ab12cd34ef56", password: "...", connectionUrl: "...", expiresAt: "..." } }
```

## Environment variables

Full annotated template: [`.env.example`](.env.example).

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | Vault PostgreSQL (tenants, encrypted secrets, audit chain) |
| `SANDBOX_TARGET_DATABASE_URL` | PostgreSQL where ephemeral lease roles are provisioned |
| `REDIS_URL` | Rate limiting, burn links, proxy firewall, BullMQ reaper, audit SSE |
| `AEGIS_MASTER_KEK` | 64-hex-char 256-bit Master KEK (required in production) |
| `AEGIS_KEK_VERSION` | Active KEK version (`AEGIS_KEK_ARCHIVE` holds older versions) |
| `JWT_SECRET` | Web access-token signing secret (64+ random chars in prod) |
| `API_PORT` / `CORS_ORIGIN` | API server port / allowed web origin |
| `NEXT_PUBLIC_API_URL` | Public API base URL — inlined into the web bundle **at build time** |
| `DODO_PAYMENTS_API_KEY` / `DODO_PAYMENTS_WEBHOOK_KEY` / `DODO_PAYMENTS_ENVIRONMENT` | Billing provider credentials (`test` / `live`) |
| `AEGIS_RATE_LIMIT_*_MAX` | Optional per-IP sliding-window overrides (default `120 req / 60 s` on auth, burn, sandbox) |

## Security threat model

| Threat | AegisLease defense |
| :--- | :--- |
| Vault DB dump (`SELECT * FROM "SecretVersion"`) | Two-layer AES-256-GCM: attacker gets ciphertext + wrapped DEKs, no KEK. |
| Rogue DBA edits audit rows | SHA-256 hash chain (`prevHash` → `entryHash`) — `/audit/verify` pinpoints `brokenAtSequence`. |
| Leaked CI machine token | `agl_st_...` is SHA-256-hashed, O(1)-revocable in Redis, and middleware-blocked outside its project+environment (`403 FORBIDDEN_SERVICE_TOKEN_SCOPE`). |
| AI agent goes rogue / bills $5k | Scoped proxy token: method allowlist, path prefixes, RPM, hard total quota, kill switch — enforced atomically in Lua before any network I/O. |
| Link-preview bots burn one-time links | Non-destructive `/meta` preview; only the human button fires `GETDEL` (strictly 1 winner under concurrency). |
| Stolen `.env` bundle probed by attacker | Canary tripwires return a convincing decoy, log CRITICAL audit entries, fire signed webhooks, and auto-trigger the Kill Switch. |
| Laptop stolen mid-lease | Heartbeat Dead-Man's Switch — 3 missed heartbeats → backend PIDs terminated, role dropped. |
| Credential exhaustion / brute force | Redis Lua sliding-window rate limits with `429 RATE_LIMITED` + `Retry-After` on auth, burn, and sandbox surfaces. |
| Secrets printed into CI logs | CLI `[REDACTED:AEGIS]` stdout/stderr scrubbing of every leased value, longest-first, buffer-wiped on exit. |
| Master key compromise | Versioned KEK keyring: rotate without re-encrypting ciphertexts; `AEGIS_KEK_ARCHIVE` keeps old versions decryptable. |

## Project layout

```text
packages/shared    Zod schemas + plan quotas shared by API, CLI, and Web
packages/cli       aegislease — RAM-only injection, [REDACTED:AEGIS] scrubbing, heartbeats
apps/api           Express API — routes -> controller -> service, 12 domain modules
apps/web           Next.js noir dashboard
docs/              FEATURES_DEEP_DIVE.md · openapi.json · BENCHMARKS.md
```

Module map (all under `apps/api/src/modules/`): `auth`, `crypto`, `vault`, `leases`, `reaper`,
`jit`, `proxy`, `canary`, `webhooks`, `burn`, `audit`, `sandbox` — every module follows the same
three-layer structure documented in [FEATURES_DEEP_DIVE.md](docs/FEATURES_DEEP_DIVE.md).

## Development

```bash
npm install
docker compose up -d              # vault db :5434, sandbox db :5433, redis :6379
                                  # (set AEGIS_COMPOSE_PREFIX and AEGIS_*_PORT in .env for a second checkout)
npm run db:generate               # Prisma client for this schema
npx --workspace=@aegislease/api prisma migrate deploy
npm --workspace=@aegislease/shared run build
npm run dev:api                   # Express on :4000
npm run dev:web                   # Next.js on :3000
npm test                          # full integration suites (needs the services above)
```

CI (`.github/workflows/ci.yml`) runs the full matrix on every push and pull request to `main`:
typecheck → Prisma push → integration suites → API + Next production builds → both Docker image builds.
`benchmark.yml` executes the on-demand cloud load & concurrency benchmark suite and verifies all atomic invariants against live PostgreSQL 16 + Redis 7 containers, documented in
[`docs/BENCHMARKS.md`](docs/BENCHMARKS.md).

---

Built for teams who believe credentials should be rented, never owned.
