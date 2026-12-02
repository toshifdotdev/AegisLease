# AegisLease Production Launch Checklist

Use this step-by-step operational checklist when taking AegisLease from local development to your live production domain. All application code, database migrations, billing handlers, CLI/SDK/MCP packages, and Docker/Helm manifests are already implemented in this repository.

---

## 1. Root Cryptography & Key Custody

- [ ] **Generate a dedicated 256-bit Master KEK (64 hex characters):**
  ```bash
  openssl rand -hex 32
  ```
- [ ] **Generate independent high-entropy JWT & Refresh secrets:**
  ```bash
  openssl rand -base64 48
  ```
- [ ] **Set production secrets in your host secret manager:**
  - `NODE_ENV=production`
  - `AEGIS_MASTER_KEK=<64-hex-string>`
  - `AEGIS_KEK_VERSION=1`
  - `JWT_ACCESS_SECRET=<random-secret-min-32-chars>`
- [ ] **(Optional, Enterprise / Citadel) Configure Cloud KMS or Transit Auto-Unseal:**
  - Instead of storing a raw `AEGIS_MASTER_KEK` env var, wrap the root KEK with AWS KMS (`KMS_PROVIDER=aws`, `AWS_KMS_KEY_ID`, `AEGIS_WRAPPED_MASTER_KEK`) or Transit (`KMS_PROVIDER=vault`, `VAULT_ADDR`, `VAULT_TRANSIT_KEY`).
- [ ] **Store an encrypted offline recovery copy of `AEGIS_MASTER_KEK`:**
  - Review `docs/RECOVERY.md`. Losing the root Master KEK renders encrypted secret envelopes unrecoverable by design.

---

## 2. Dodo Payments (Merchant of Record Billing)

- [ ] **Switch your Dodo Payments account to Live Mode** and copy your live API key:
  - `DODO_PAYMENTS_ENVIRONMENT=live_mode`
  - `DODO_PAYMENTS_API_KEY=<live-api-key>`
- [ ] **Create the 6 recurring subscription products in Dodo Payments:**
  1. **Ward Monthly:** `$24.00 / month` -> set `DODO_PRODUCT_WARD_MONTHLY=pdt_...`
  2. **Ward Annual:** `$228.00 / year` (`$19/mo` equivalent) -> set `DODO_PRODUCT_WARD_ANNUAL=pdt_...`
  3. **Shield Monthly:** `$69.00 / month` -> set `DODO_PRODUCT_SHIELD_MONTHLY=pdt_...`
  4. **Shield Annual:** `$708.00 / year` (`$59/mo` equivalent) -> set `DODO_PRODUCT_SHIELD_ANNUAL=pdt_...`
  5. **Citadel Monthly:** `$249.00 / month` -> set `DODO_PRODUCT_CITADEL_MONTHLY=pdt_...`
  6. **Citadel Annual:** `$2,388.00 / year` (`$199/mo` equivalent) -> set `DODO_PRODUCT_CITADEL_ANNUAL=pdt_...`
- [ ] **Register the Signed Webhook Endpoint in Dodo Payments:**
  - Endpoint URL: `https://api.<your-domain>/api/webhooks/dodo`
  - Subscribe to subscription lifecycle events (`subscription.active`, `subscription.renewed`, `subscription.on_hold`, `subscription.cancelled`, `subscription.failed`, `subscription.expired`, `subscription.plan_changed`).
  - Copy the Standard Webhooks signing secret (`whsec_...`) into `DODO_PAYMENTS_WEBHOOK_KEY`.

---

## 3. OAuth 2.0 Identity Providers (Google, GitHub, Microsoft)

Set `PUBLIC_API_URL=https://api.<your-domain>` and `WEB_ORIGIN=https://<your-domain>`, then register the three OAuth apps:

- [ ] **Google Cloud Console (APIs & Services -> Credentials -> OAuth Client ID):**
  - Authorized redirect URI: `https://api.<your-domain>/api/auth/oauth/google/callback`
  - Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
- [ ] **GitHub Developer Settings (OAuth Apps -> New OAuth App):**
  - Authorization callback URL: `https://api.<your-domain>/api/auth/oauth/github/callback`
  - Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`
- [ ] **Microsoft Identity Platform (App Registrations -> New Registration):**
  - Supported account types: Multitenant + personal accounts (`/common`)
  - Redirect URI (Web): `https://api.<your-domain>/api/auth/oauth/microsoft/callback`
  - Set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`

---

## 4. Transactional & Security Alert Email (Resend)

- [ ] **Verify your sending domain (SPF + DKIM) in Resend.**
- [ ] **Configure API email variables:**
  - `RESEND_API_KEY=re_...`
  - `EMAIL_FROM="AegisLease Security <security@<your-domain>>"`
- [ ] **Verify email flows:** Account verification, password reset, team workspace invites, and `CRITICAL` canary intrusion alerts will automatically switch from local log-mode to live email delivery once `RESEND_API_KEY` is present.

---

## 5. Databases, Redis & Network Isolation

- [ ] **Provision two isolated PostgreSQL instances (TLS enabled):**
  1. **Primary Vault Metadata DB (`DATABASE_URL`):** Stores encrypted envelopes, RBAC, sessions, billing records, and the SHA-256 hash-chained audit ledger. Enable automated daily snapshots + PITR.
  2. **Public Sandbox Target DB (`SANDBOX_TARGET_DATABASE_URL`):** Isolated database strictly for the zero-login home-page SQL testing engine so public `lease_*` roles never share an instance with vault metadata.
- [ ] **Provision Redis 7+ (`REDIS_URL`, `rediss://...` in cloud):**
  - Used for BullMQ lease expiration workers, atomic Lua AI proxy rate/spend enforcement, `GETDEL` burn links, and O(1) revoked token blacklists.
- [ ] **Run production Prisma migrations:**
  ```bash
  npx --workspace=@aegislease/api prisma migrate deploy
  ```

---

## 6. Domain, TLS & Container Deployment

- [ ] **Configure DNS & TLS certificates:**
  - `https://<your-domain>` -> `@aegislease/web` (`NEXT_PUBLIC_API_URL=https://api.<your-domain>`)
  - `https://api.<your-domain>` -> `@aegislease/api` (`CORS_ORIGIN=https://<your-domain>`)
- [ ] **Deploy via Docker Compose (Single VPC Host) OR Helm (Kubernetes HA):**
  - **Docker Compose:**
    ```bash
    docker compose -f docker-compose.prod.yml up -d --build
    ```
  - **Kubernetes Helm Chart (`docs/HIGH_AVAILABILITY.md`):**
    ```bash
    helm upgrade --install aegislease ./charts/aegislease \
      --namespace aegislease --create-namespace \
      -f values.prod.yaml
    ```

---

## 7. Publish Developer Packages to npm

Publish the four public workspaces in dependency order so external developers can run `npx aegislease` and `npx @aegislease/mcp-server` without cloning the repo:

- [ ] `npm login` under the `@aegislease` npm organization
- [ ] Build all packages:
  ```bash
  npm --workspace=@aegislease/shared run build
  npm --workspace=@aegislease/sdk run build
  npm --workspace=@aegislease/cli run build
  npm --workspace=@aegislease/mcp-server run build
  ```
- [ ] Publish in order:
  ```bash
  npm publish --workspace=@aegislease/shared --access public
  npm publish --workspace=@aegislease/sdk --access public
  npm publish --workspace=@aegislease/cli --access public
  npm publish --workspace=@aegislease/mcp-server --access public
  ```

---

## 8. Final 5-Minute Go-Live Smoke Test

- [ ] `GET https://api.<your-domain>/api/health` returns `200 OK` (`database: ok`, `redis: ok`).
- [ ] Home page Live SQL Sandbox mints a 45-second `lease_*` role, runs `SELECT`, blocks `DELETE`, and executes the Kill Switch.
- [ ] Register a fresh workspace + test Google, GitHub, and Microsoft OAuth buttons on `/login`.
- [ ] Mint a CLI Personal Access Token (`agl_pat_...`) in `/dashboard` and run locally:
  ```bash
  npx aegislease login --api-url https://api.<your-domain> --token agl_pat_...
  npx aegislease whoami
  ```
- [ ] Complete one live `$19` / `$24` Ward checkout via Dodo Payments and confirm `/dashboard` upgrades automatically via signed webhook and records a `BILLING_SUBSCRIPTION_UPDATED` block in the SHA-256 Audit Chain.
