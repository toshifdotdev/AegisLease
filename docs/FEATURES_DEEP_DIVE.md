# AegisLease — Complete Architecture & Feature Deep Dive

This document is your engineering reference guide to **AegisLease**. Every capability is explained in plain English first (*why it exists and what problem it solves*), followed by *how it works under the hood* and *where it lives in the codebase*.

---

## 1. Layered Backend Architecture (`Routes -> Controller -> Service`)

Every HTTP module in `apps/api/src/modules/` follows a strict three-layer separation of concerns:

```text
apps/api/src/modules/<module>/
├── <module>.routes.ts       # Layer 1: Declarative Express routing & auth middleware attachment
├── <module>.controller.ts   # Layer 2: HTTP transport — Zod input validation, params/headers extraction, JSON status responses
└── <module>.service.ts      # Layer 3: Pure domain logic — Envelope crypto, Postgres DDL, Redis Lua, Prisma transactions, SHA-256 audit
```

### Why this matters
1. **Clean Separation:** Controllers never write SQL or Redis commands; Services never touch Express `req` or `res` objects.
2. **Reusability:** Internal workflows can call services directly. For example, when a **Canary Tripwire** triggers (`canary.service.ts`), it invokes `executeProjectKillSwitchInternal` inside `lease.service.ts` directly without faking HTTP requests.
3. **Shared Validation:** Both the backend controllers and Next.js/CLI clients validate payloads against the exact same Zod schemas in `packages/shared/src/index.ts`.

### Module Directory Map

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **Auth & Tokens** | `apps/api/src/modules/auth/` | Users, JWT refresh sessions, Org RBAC, CLI PATs (`agl_pat_...`), CI/CD Service Tokens (`agl_st_...`) |
| **Crypto Engine** | `apps/api/src/modules/crypto/` | Two-layer `AES-256-GCM` envelope encryption (`envelope.ts`) & versioned Master KEK keyring (`keyring.ts`) |
| **Secret Vault** | `apps/api/src/modules/vault/` | Versioned secrets, rollback, KEK rotation, `.env` import/export, `${VAR}` interpolation, drift matrix, personal overrides |
| **Dynamic Leases** | `apps/api/src/modules/leases/` | Ephemeral PostgreSQL role provisioning (`pg-provisioner.ts`), heartbeats, lease renewal, Project Emergency Kill Switch |
| **TTL Reaper** | `apps/api/src/modules/reaper/` | BullMQ delayed expiration jobs, drift reconciler, and Dead-Man's Switch missed-heartbeat watchdog |
| **JIT Break-Glass** | `apps/api/src/modules/jit/` | Just-In-Time `prod` access requests, admin 1-click approval, and atomic Redis `GETDEL` credential claim |
| **AI & API Proxy** | `apps/api/src/modules/proxy/` | Scoped proxy tokens (`lse_pxy_...`) with single-threaded Redis Lua method/path/RPM/quota firewall |
| **Canary Tripwires** | `apps/api/src/modules/canary/` | Honey-secret intrusion traps (`/api/canary/cny_...`) that log `CRITICAL` events and auto-fire the Kill Switch |
| **Webhooks** | `apps/api/src/modules/webhooks/` | Outbound `HMAC-SHA256` signed event webhooks (`x-aegis-signature: t=...,v1=...`) |
| **Burn Links** | `apps/api/src/modules/burn/` | Bot-safe one-time secret sharing (`/meta` preview vs destructive Redis `GETDEL` `/consume`) |
| **Audit Ledger** | `apps/api/src/modules/audit/` | Per-tenant `SHA-256` hash-chained immutable audit log + live Redis Pub/Sub SSE stream |
| **SQL Sandbox** | `apps/api/src/modules/sandbox/` | Zero-login public Postgres sandbox (`:5433`) proving live ephemeral SQL roles on the landing page |

---

## 2. Core Zero-Trust Foundations

### 2.1 Two-Layer `AES-256-GCM` Envelope Encryption & Zero-Re-Encryption KEK Rotation
- **What it solves:** If an attacker dumps your PostgreSQL `SecretVersion` table, they get zero plaintext secrets. Furthermore, enterprise compliance requires rotating Master Keys periodically—naive vaults have to decrypt and re-encrypt 100,000+ secrets during key rotation.
- **How it works:**
  1. Every secret version generates a unique random 256-bit **Data Encryption Key (DEK)** in RAM.
  2. The secret value is encrypted with the **DEK** (`AES-256-GCM` -> `ciphertext`, `iv`, `authTag`).
  3. The **DEK** itself is encrypted ("wrapped") with the active **Master Key Encryption Key (KEK)** (`encryptedDek`, `dekIv`, `dekAuthTag`, `kekVersion`).
  4. During **Master KEK Rotation** (`POST /api/orgs/:orgId/rotate-kek`), AegisLease **never decrypts a single secret value**—it only unwraps each 32-byte DEK with the old KEK and re-wraps it with the new KEK! All secret versions, DB target URLs, personal overrides, and webhook signing secrets are upgraded atomically.

### 2.2 Dynamic PostgreSQL Credential Broker
- **What it solves:** Static `DATABASE_URL` passwords shared across laptops and CI runners never expire and have superuser privileges.
- **How it works (`pg-provisioner.ts`):**
  1. Acquires a PostgreSQL session advisory lock (`pg_advisory_lock(918273645)`) so concurrent `CREATE ROLE` / `DROP OWNED BY` DDL statements never collide on catalog ACL tables.
  2. Executes `CREATE ROLE lease_<12chars> LOGIN PASSWORD '...' VALID UNTIL '...' CONNECTION LIMIT 3` with `ALTER ROLE ... SET statement_timeout = '5s'`.
  3. Grants strictly `SELECT` (`READ_ONLY`) or `SELECT, INSERT, UPDATE, DELETE` (`READ_WRITE`).
  4. Schedules a **BullMQ delayed job** (`reaper.queue.ts`) to run `pg_terminate_backend` + `REVOKE` + `DROP OWNED BY` + `DROP ROLE` the exact second the lease expires.

#### Register a PostgreSQL target with a dedicated connector

`AEGIS_EGRESS_MODE` decides how customer-chosen destinations are approved: directly connected PostgreSQL targets, webhook receivers and AI proxy upstreams.

- **`public` (default).** Customers add destinations themselves. A destination must be a hostname, HTTPS for webhooks and proxy upstreams, that resolves only to public internet addresses. AegisLease resolves it again for every connection and connects to exactly that address, keeping the hostname for TLS verification. A name with any private, loopback, link-local, shared, cloud metadata, multicast or documentation address is refused, as is one that matches the vault, Redis or the demo database. A database in a private network uses a [connector](CONNECTOR.md).
- **`allowlist`.** Only operator routes are accepted. Use it for deployments that must not reach arbitrary internet hosts.

Operator routes apply in both modes and take precedence. They are how a self-hosted deployment reaches customer databases on private addresses. To pin a customer target, the deployment operator approves its exact PostgreSQL hostname, port and destination IP. Set `AEGIS_PG_TARGET_ROUTES` on every API and lease worker. The value is a JSON object, for example `{"orders.example.com:5432":"10.20.30.40"}`. Webhook and proxy origins use `AEGIS_HTTP_EGRESS_ROUTES` (format in [COMMERCIAL_AUDIT.md](COMMERCIAL_AUDIT.md#item-3-operator-configuration-and-remaining-review)). Use a lowercase hostname and include the port, including 5432. Aegis connects to the specified IP and uses the approved hostname for TLS certificate verification when TLS is enabled. Use `sslmode=verify-full` for a TLS target. The URL supports explicit credentials, a database name, `sslmode` and `application_name`.

These routes apply across the deployment. Workspace authorization and database credentials still govern who can use a target. A private customer database requires its own approved route and network connectivity. Keep the vault, Redis, the demo database and other platform services on separate addresses from customer targets. The connector checks the current addresses of the vault, Redis and demo database on every customer connection and fails closed if it cannot resolve them. Keep deployment network rules aligned with the approved destinations.

Before enabling the policy on an existing deployment, populate routes for saved targets, including targets with leases awaiting cleanup. Before removing or changing a route, pause new leases, revoke outstanding logins at the old destination and verify cleanup. If a provider changes a database IP, verify the replacement address and update every API and worker before resuming access.

For PostgreSQL 16 and later, create a dedicated login for each target. In this example the target database is `orders` and its application schema is `sales`. A database administrator creates the login. The owners of the database, schema, tables and sequences grant the corresponding permissions. Run the following in `psql` connected to `orders`, substituting your own identifiers.

```sql
CREATE ROLE aegis_connector LOGIN CREATEROLE NOSUPERUSER NOCREATEDB NOREPLICATION NOBYPASSRLS;
\password aegis_connector
GRANT CONNECT ON DATABASE orders TO aegis_connector WITH GRANT OPTION;
GRANT USAGE ON SCHEMA sales TO aegis_connector WITH GRANT OPTION;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA sales
  TO aegis_connector WITH GRANT OPTION;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA sales
  TO aegis_connector WITH GRANT OPTION;
```

For a read-only target, grant only `SELECT` on its tables and sequences in the last two statements. Repeat the appropriate grants when new objects are created, or have each object creator configure matching default privileges in that schema. A lease receives grants on objects present at issuance.

Register the connector's connection URL in Aegis and set the target schema to `sales`. The connector can create PostgreSQL roles and delegate its granted data privileges. PostgreSQL role creation applies across the cluster. Access already granted to `PUBLIC` also applies to lease logins, including access to other databases and schemas. Review those grants when choosing the target's isolation boundary.

Aegis requests membership in the logins this connector creates, allowing it to end their sessions during revocation. The setup needs no cluster-wide `pg_signal_backend` grant. When replacing an existing connector with a different login, finish revoking leases issued by the previous login while its credential is still available.

### 2.3 Tamper-Evident `SHA-256` Audit Chain + Live SSE Stream
- **What it solves:** Even if a rogue DBA gains direct SQL access to the Vault DB and runs `UPDATE "AuditLog" SET actor = '...'` or `DELETE FROM "AuditLog"`, AegisLease detects the tampering immediately.
- **How it works (`audit.service.ts`):**
  - Uses `pg_advisory_xact_lock` per organization to assign strictly sequential `sequence` numbers (`1, 2, 3...`).
  - Each row computes `entryHash = SHA256(prevHash + sequence + action + actor + targetId + canonicalMetadata + timestamp)`.
  - `GET /api/orgs/:orgId/audit/verify` recomputes the entire cryptographic chain from `GENESIS` and pinpoints the exact `brokenAtSequence` if any byte was altered.
  - Every new event is simultaneously broadcast via Redis Pub/Sub over Server-Sent Events (`GET /api/orgs/:orgId/audit/stream`).

### 2.4 Bot-Safe Burn-After-Reading Links
- **What it solves:** When you paste a one-time secret link into Slack, Discord, or WhatsApp, their link-preview bots crawl the URL immediately—destroying naive one-time links before the human recipient ever clicks them!
- **How it works (`burn.service.ts`):**
  - `GET /api/burn/:token/meta` inspects non-sensitive metadata (`label`, `expiresAt`) using non-destructive `GET`, so preview bots render a clean card without burning the secret.
  - Only clicking the human confirmation button fires `POST /api/burn/:token/consume`, which executes an atomic single-command **Redis `GETDEL`**—mathematically guaranteeing that under 100 concurrent clicks, strictly **1** request gets `200 OK` and **99** get `410 Gone`.

---

## 3. Competitor Parity Suite (Matching Doppler & Infisical)

### A1. `.env` Bulk Import, Export & Secret Deletion
- **What it does:** Lets developers migrate an entire project into AegisLease in 2 seconds by pasting or uploading a `.env` file, export resolved secrets as `.env` or JSON, or permanently delete obsolete keys.
- **Under the hood (`dotenv-utils.ts`, `vault.service.ts`):**
  - `parseDotenvContent` handles `#` comments, `export KEY=VAL`, single quotes, escaped double quotes (`\n`, `\"`), and inline comments, then encrypts every key with a fresh DEK inside a single Prisma transaction (`POST /api/secrets/bulk-import`).
  - `GET /api/projects/:projectId/environments/:envName/export?format=dotenv|json` decrypts, resolves `${VAR}` references, and formats valid quoted `.env` output.

### A2. Cross-Environment Secret Drift Matrix
- **What it does:** Prevents the classic Friday-afternoon production outage where a developer added `RESEND_API_KEY` to `dev` and `staging`, forgot to add it to `prod`, and deployed broken code.
- **Under the hood (`GET /api/projects/:projectId/secrets/compare`):**
  - Compares `dev`, `staging`, and `prod` side-by-side (`exists`, `version`, `missingByEnvironment`, `driftCount`) **strictly using metadata**, so even `READER` team members can spot missing production keys without ever seeing secret values.

### A3. Secret Reference Interpolation (`${VAR}`) with Cycle Detection
- **What it does:** Eliminates copy-pasting shared hostnames or ports across 10 secrets. You can store `REDIS_HOST=cache.internal`, `REDIS_PORT=6379`, and `REDIS_URL=redis://${REDIS_HOST}:${REDIS_PORT}`.
- **Under the hood (`resolveSecretInterpolations` in `dotenv-utils.ts`):**
  - Recursively expands `${KEY}` references strictly in RAM when issuing `env-bundle` leases or exports, using a depth-first `visiting` set (`maxDepth = 8`) that catches circular loops (`A -> ${B} -> ${A}`) with `400 CIRCULAR_SECRET_REFERENCE`.

### A4. Environment-Locked CI/CD Machine Service Tokens (`agl_st_...`)
- **What it does:** Personal Access Tokens (`agl_pat_...`) carry a human user's full org access. For GitHub Actions, Docker, or Vercel deployments, you want a **least-privilege machine token** locked to **1 project + 1 environment + read-only**.
- **Under the hood (`auth.middleware.ts` -> `assertServiceTokenScope`):**
  - Stored strictly as a `SHA-256` hash (`ServiceToken` table) with O(1) Redis revocation check.
  - If a `staging` `agl_st_...` token leaks from CI, it is **cryptographically and middleware-blocked (`403 FORBIDDEN_SERVICE_TOKEN_SCOPE`)** from reading `prod`, mutating secrets, or minting DB roles (unless `allowDynamicDb: true` was explicitly granted, and even then strictly `READ_ONLY`).

### A5. Personal Developer Secret Overrides
- **What it does:** In a 10-person team sharing the `dev` environment, Alice might want `STRIPE_WEBHOOK_URL=https://alice.ngrok.app` on her laptop without overwriting Bob's `dev` config.
- **Under the hood (`PersonalSecretOverride` model + `vault.service.ts`):**
  - Stored with full two-layer `AES-256-GCM` envelope encryption scoped to `(environmentId, userId, key)`.
  - When Alice runs `npx aegislease run`, `issueStaticEnvBundleLease` overlays Alice's personal overrides on top of the shared `dev` secrets *before* running `${VAR}` interpolation—so composite URLs automatically pick up her override!

### A6. `HMAC-SHA256` Signed Outbound Webhooks
- **What it does:** Notifies your Kubernetes operator, Slack bot, or CI runner automatically whenever secrets rotate (`SECRET_ROTATED`), a Kill Switch fires (`KILL_SWITCH_TRIGGERED`), or an intruder trips a canary (`CANARY_TRIGGERED`).
- **Under the hood (`webhook.service.ts`):**
  - Generates a `whsec_...` signing secret stored envelope-encrypted in Vault DB.
  - Signs every outbound JSON payload using `x-aegis-signature: t=<unix_timestamp>,v1=<hmac_sha256(timestamp + "." + rawBody)>` (the exact replay-resistant standard used by Stripe and Dodo Payments).

---

## 4. Category-Defining Moat Differentiators (Beyond Doppler & Infisical)

### B1. Just-In-Time (JIT) Break-Glass Access & One-Time Claim
- **What it solves:** Developers have zero standing `READ_WRITE` access to `prod`. During a 2 AM incident, how does an on-call engineer get temporary write access safely without an admin pasting raw passwords in Slack?
- **Under the hood (`jit.service.ts`):**
  1. Developer submits `POST /api/access-requests` with a mandatory incident reason (`environment: "prod"`, `scope: "READ_WRITE"`, `requestedTtlSeconds: 900`).
  2. Admin clicks Approve (`POST /api/access-requests/:id/review`) -> AegisLease automatically provisions the 15-minute PostgreSQL role, encrypts the connection URL with the active Master KEK, and parks it in Redis under `aegis:jit:claim:<id>` with matching TTL.
  3. Only the original requester can call `POST /api/access-requests/:id/claim`, which uses atomic **Redis `GETDEL`** so the break-glass credential can only ever be retrieved **once**.

### B2. AI-Agent & Contractor Policy Firewall (Single-Threaded Redis Lua)
- **What it solves:** Autonomous AI coding agents and external contractors frequently need to call OpenAI, Anthropic, or Stripe APIs. Giving them your raw `sk_live_...` API key means they could call `DELETE` endpoints, rack up a \$5,000 bill in an infinite loop, or exfiltrate your key.
- **Under the hood (`proxy.service.ts` -> `CONSUME_PROXY_QUOTA_LUA`):**
  - Issues an ephemeral `lse_pxy_...` token while keeping the real API key inside AegisLease RAM.
  - Every proxied call (`/api/proxy/*` with the token in the `X-Aegis-Proxy-Token` header; the older `/api/proxy/:token/*` form still works and is marked deprecated) runs an **atomic Redis Lua script** before touching the network:
    1. Checks Emergency Kill Switch (`O(1)`).
    2. Checks millisecond expiration.
    3. Enforces **HTTP Method Allowlist** (e.g., `["POST"]` -> blocks `DELETE` with `403 PROXY_METHOD_FORBIDDEN`).
    4. Enforces **URL Path Prefix Allowlist** (e.g., `["/v1/chat/completions"]` -> blocks `/v1/fine_tuning` with `403 PROXY_PATH_FORBIDDEN`).
    5. Enforces **Per-Minute Rate Limit (`maxRequestsPerMinute`)** via atomic minute-bucket counters (`429 PROXY_RATE_LIMITED`).
    6. Atomically decrements total `maxRequests` (`HINCRBY -1`).

### B3. Heartbeat Dead-Man's Switch & Live Lease Renewal
- **What it solves:** What if a developer requests a 4-hour database lease, and 10 minutes later their laptop kernel-panics, loses Wi-Fi, or a CI container gets `SIGKILL`ed before `SIGINT` cleanup can run? Without a Dead-Man's Switch, that database role stays alive for the remaining 3 hours 50 minutes.
- **Under the hood (`lease.service.ts` + `reaper.queue.ts`):**
  - When `--heartbeat <seconds>` is enabled, the CLI pings `POST /api/leases/:id/heartbeat` in the background.
  - `reapMissedHeartbeatLeases` sweeps active heartbeat-enabled leases; if `now - lastHeartbeatAt > 3 * heartbeatIntervalSeconds`, AegisLease immediately terminates active PostgreSQL backend PIDs and drops the role (`revocationReason = "heartbeat_missed_deadman_switch"`).
  - Conversely, healthy long-running jobs can extend active leases cleanly via `POST /api/leases/:id/renew` (`ALTER ROLE ... VALID UNTIL`), bounded by organization and environment max-TTL policies.

### B4. Canary Tripwire Honey-Secrets + Auto Emergency Kill Switch
- **What it solves:** Traditional vaults tell you *who read a secret*, not *whether your `.env` bundle was stolen and is being probed by an attacker right now*.
- **Under the hood (`canary.service.ts`):**
  - `POST /api/canaries` plants a realistic decoy secret (e.g., `AWS_INTERNAL_CANARY_URL`) inside your Vault pointing to `/api/canary/cny_<random>`.
  - Legitimate application code never calls that variable. If an attacker dumps memory/CI env vars and scans every URL, hitting `/api/canary/cny_...`:
    1. Returns a convincing decoy `403 AccessDeniedException` so the attacker doesn't suspect a honeypot.
    2. Records the intruder's IP & User-Agent in the `SHA-256` audit ledger (`CANARY_TRIGGERED`).
    3. Fires signed `CRITICAL` outbound webhooks.
    4. **Automatically triggers the Project Emergency Kill Switch** (`autoKillSwitch: true`), terminating every active Postgres role and proxy token on that project in milliseconds!
  - A canary can only be planted under a key that doesn't exist yet in that environment (`409 SECRET_EXISTS`), so it never replaces a real value.
  - Admins mark a trip handled (`POST /api/canaries/:id/acknowledge`), which clears it from the Inbox until the next trip, and can remove a canary (`DELETE /api/canaries/:id`), which also deletes its decoy secret while it still holds the trap URL. `GET /api/canaries/:id/trips` lists the last 25 trips from the audit chain.
  - **Known limitation:** the trap URL reads `…/api/canary/cny_…`, so an attacker who looks at the value before using it can tell it is a decoy. It catches automated scanners and careless use, not a careful human. A neutral-looking path is a possible follow-up.

### B5. CLI `stdout`/`stderr` Secret Redaction Shield
- **What it solves:** Even when secrets are injected purely into RAM (zero `.env` files on disk), a careless `console.log(process.env)` or crash stack trace can print plaintext API keys or DB passwords straight into GitHub Actions / Datadog logs.
- **Under the hood (`packages/cli/src/runner.ts` -> `redactSensitiveText`):**
  - `@aegislease/cli` pipes the child process's `stdout` and `stderr` streams in memory, sorts all leased secret values + dynamic PostgreSQL passwords longest-first, and replaces any accidental leak on-the-fly with `[REDACTED:AEGIS]` before writing to the terminal—wiping all secret buffers from parent RAM upon exit.
