# AegisLease launch checklist

The steps to take AegisLease from this repository to a live, paying service, in order. **You** marks steps only the owner can do (accounts, payments, legal). **Engineering** marks code or infrastructure work in this repository. Detailed settings for each step are in the numbered sections below. Rehearse everything on staging before production. Open release gates are in [COMMERCIAL_AUDIT.md](COMMERCIAL_AUDIT.md).

## Steps in order

1. **You: buy the domain** and turn on auto-renew and registrar lock (section 1).
2. **You: set up business email** on the domain: one mailbox and the aliases in section 1.
3. **You: create the `aegislease` GitHub organization** with the business email and move the repository into it (section 2).
4. **Engineering: rename the connector image** to `ghcr.io/aegislease/connector` and update the console, docs and Helm chart. **You:** make the new package public, then delete the old `toshifdotdev/aegislease-connector` package (section 2).
5. **You: create the AegisLease AWS account** inside the `dmarcharbor` organization with the business email, and check that the credits apply to it (section 3).
6. **Engineering: build staging and production on AWS as code**, and publish the API and web images to ECR (section 3).
7. **You and engineering: key custody.** Wrap the master key with AWS KMS and store the offline recovery copy (section 4).
8. **Engineering: DNS and TLS** for `<your-domain>` and `api.<your-domain>` (section 7).
9. **You: Resend.** Verify the sending domain and create the API key (section 5).
10. **You: OAuth apps** for Google, GitHub (owned by the organization) and Microsoft (section 6).
11. **You: Dodo Payments.** Business verification, the six products and the webhook, test mode first (section 8).
12. **You: legal and company details.** Company name, address and contact emails in the privacy policy and terms, and a support address (section 9).
13. ✅ **Engineering: self-serve outbound destinations.** Customers add webhook receivers, AI proxy upstreams and public PostgreSQL hosts themselves (`AEGIS_EGRESS_MODE=public`, the default). Each is resolved and pinned on every connection, and private, loopback, link-local and cloud metadata addresses are refused. Operator routes remain as an override (section 7).
14. **You and engineering: SAML and SCIM. Blocks launch, because Shield and Citadel are sold with them.** Configure test identity providers, fix SCIM finding F14, pass the isolated directory test, then lift the setup gate (section 14).
15. **Engineering: staging rehearsal.** Migrations, restore, upgrade, rollback, a Dodo test checkout and the smoke test (sections 7 and 11).
16. **Production launch** and the smoke test (section 11).
17. **After launch:** alerts, backup restore test, and the first customer onboarding (section 12).

---

## 1. Domain and business email (You)

- [ ] Buy the domain (`aegislease.com`, the address the site, legal pages and `security.txt` already use). Turn on auto-renew, registrar lock and 2FA at the registrar. If the domain lapses, every account tied to its email can be lost.
- [ ] Set up a mailbox on the domain (Google Workspace or Zoho Mail).
- [ ] Create these aliases on that mailbox, so each service has its own address and can be handed to someone later:
  - `accounts@` for GitHub, Docker or package registries, Resend and Dodo
  - `aws@` for the AWS account root user (AWS needs a unique email per account)
  - `security@` for security reports (published in `/.well-known/security.txt`)
  - `support@` for customers, refunds and the Grievance Officer, and the `EMAIL_FROM` sender (`AegisLease <support@aegislease.com>`)
  - `billing@` for invoices and `AEGIS_OPERATOR_EMAIL`, which receives refund delays and card disputes
- [ ] On every account below, use the business address as the main email and add your personal Gmail as the recovery email. Turn on 2FA everywhere.

## 2. GitHub organization and the connector image

- [ ] **You:** github.com → your avatar → Your organizations → New organization → **Free** plan, named `aegislease`, owner email `accounts@<your-domain>`. The Free plan is enough while the repository is public: Actions minutes on standard runners and public packages cost nothing.
- [ ] **You:** repository → Settings → General → Danger Zone → Transfer → `aegislease`. Issues, pull requests, CI history and secrets move with it, and GitHub redirects the old links.
- [ ] **Engineering:** publish the connector as `ghcr.io/aegislease/connector` (`:main` and `:sha-<commit>`), and update `ci.yml`, the console's enrollment commands, `docs/CONNECTOR.md`, `docs/FEATURE_GAPS.md` and the Helm chart's `home` and image names.
- [ ] **You:** after the first push to `main` publishes it: organization → Packages → connector → Package settings → Change visibility → Public. Then delete the old `toshifdotdev/aegislease-connector` package.
- [ ] If the repository is ever made private, the Free plan includes 2,000 Actions minutes a month. One CI run uses about 30 (Windows minutes count double), so plan on the Team plan or a self-hosted runner then.

## 3. AWS account and infrastructure

- [ ] **You:** in the `dmarcharbor` organization, create a member account named AegisLease with `aws@<your-domain>`. Turn on MFA for its root user and don't use root day to day.
- [ ] **You:** in the management account's Billing preferences, check that credit sharing covers the new account. Read the startup credit terms to confirm they can pay for AegisLease.
- [ ] **You:** set a monthly budget alert on the new account.
- [ ] **Engineering:** infrastructure as code for staging and production in `eu-central-1`. This covers ECS Fargate for the API and web, an ALB with ACM certificates, RDS PostgreSQL for the vault with point-in-time recovery, a separate small RDS instance for the sandbox, ElastiCache Redis (TLS, `noeviction`), the KMS key, ECR, and GitHub OIDC deploys. Staging is created for rehearsals and torn down between them.
- [ ] Later, when customers arrive: remove the AegisLease account from the `dmarcharbor` organization and give it its own payment method. Nothing inside it has to move.

## 4. Root cryptography and key custody

- [ ] **Generate a dedicated 256-bit Master KEK (64 hex characters):**
  ```bash
  openssl rand -hex 32
  ```
- [ ] **Generate a high-entropy JWT signing secret:**
  ```bash
  openssl rand -base64 48
  ```
- [ ] **Set production secrets in your host secret manager:**
  - `NODE_ENV=production`
  - `AEGIS_MASTER_KEK=<64-hex-string>`
  - `AEGIS_KEK_VERSION=1`
  - `JWT_SECRET=<random-secret-min-32-chars>`
- [ ] **Wrap the root KEK with AWS KMS** instead of storing it raw (`AEGIS_KMS_PROVIDER=aws`, `AEGIS_KMS_AWS_REGION`, `AEGIS_MASTER_KEK_ENVELOPE`, produced by `apps/api/scripts/kms-wrap.ts`). Vault Transit is the alternative (`AEGIS_KMS_PROVIDER=vault`, `AEGIS_KMS_VAULT_ADDR`, `AEGIS_KMS_VAULT_TOKEN`, `AEGIS_KMS_VAULT_KEY`).
- [ ] **You: store an encrypted offline recovery copy of `AEGIS_MASTER_KEK`.** Review `docs/RECOVERY.md`. Losing the root Master KEK renders encrypted secret envelopes unrecoverable by design.

## 5. Transactional and security alert email (Resend)

- [ ] **Verify your sending domain in Resend** and add its SPF, DKIM and DMARC records.
- [ ] **Configure API email variables:**
  - `RESEND_API_KEY=re_...`
  - `EMAIL_FROM="AegisLease Security <security@<your-domain>>"`
- [ ] **Verify email flows:** account verification, password reset, workspace invites and `CRITICAL` alerts switch from local log mode to live delivery once `RESEND_API_KEY` is present.

## 6. OAuth identity providers (Google, GitHub, Microsoft)

Set `NEXT_PUBLIC_API_URL=https://api.<your-domain>` on the API and at web build time, and `APP_BASE_URL=https://<your-domain>` and `CORS_ORIGIN=https://<your-domain>`, then register the three OAuth apps:

- [ ] **Google Cloud Console (APIs & Services -> Credentials -> OAuth Client ID):**
  - Authorized redirect URI: `https://api.<your-domain>/api/auth/oauth/google/callback`
  - Consent screen support email: `support@<your-domain>`. Publish the app so it isn't limited to test users.
  - Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
- [ ] **GitHub (organization -> Settings -> Developer settings -> OAuth Apps -> New OAuth App):** register it under the `aegislease` organization, not a personal account.
  - Authorization callback URL: `https://api.<your-domain>/api/auth/oauth/github/callback`
  - Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`
- [ ] **Microsoft Identity Platform (App Registrations -> New Registration):**
  - Supported account types: Multitenant + personal accounts (`/common`)
  - Redirect URI (Web): `https://api.<your-domain>/api/auth/oauth/microsoft/callback`
  - Set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`

## 7. Databases, Redis, network, domain and TLS

- [ ] **Provision two isolated PostgreSQL instances (TLS enabled):**
  1. **Primary Vault Metadata DB (`DATABASE_URL`):** stores encrypted envelopes, RBAC, sessions, billing records and the hash-chained audit ledger. Enable automated daily snapshots and PITR.
  2. **Public Sandbox Target DB (`SANDBOX_TARGET_DATABASE_URL`):** isolated database for the home page's SQL sandbox, so public `lease_*` roles never share an instance with vault metadata.
- [ ] **Provision Redis 7+ (`REDIS_URL`, `rediss://...` in cloud)** for lease expiry workers, the proxy's rate and spend checks, burn links and revoked-token lists. On ElastiCache, use a custom parameter group with `maxmemory-policy noeviction` (the default `volatile-lru` can evict queued jobs and proxy policies) and a replica with automatic failover.
- [ ] **Size the database pool:** add `connection_limit=10&pool_timeout=10` to `DATABASE_URL`, and keep API tasks × `connection_limit` below the RDS instance's `max_connections`.
- [ ] **Load balancer and ECS settings:** ALB idle timeout 60 s or more, target group deregistration delay about 30 s, task `stopTimeout` 15 s or more, and the ALB health check on `/api/health`. Run `prisma migrate deploy` as a one-off task from the new image before each service update. See [HIGH_AVAILABILITY.md](HIGH_AVAILABILITY.md).
- [ ] **Rehearse migrations on a fresh staging database:**
  ```bash
  npx --workspace=@aegislease/api prisma migrate deploy
  ```
- [ ] **Configure DNS and TLS:**
  - `https://<your-domain>` -> `@aegislease/web` (`NEXT_PUBLIC_API_URL=https://api.<your-domain>`)
  - `https://api.<your-domain>` -> `@aegislease/api` (`CORS_ORIGIN=https://<your-domain>`)
- [ ] **Outbound destinations:** keep `AEGIS_EGRESS_MODE=public` on the hosted service so customers can add webhooks, AI proxy upstreams and public databases themselves. Give the API tasks outbound internet access on 443 and 5432 only, through a NAT gateway, and no route to other VPCs. Use `allowlist` with operator routes only for locked-down self-hosted installs (`docs/FEATURES_DEEP_DIVE.md`).
- [ ] **Deploy:** the AWS setup from section 3. Docker Compose (`docker-compose.prod.yml`) and Helm (`charts/aegislease`, see `docs/HIGH_AVAILABILITY.md`) remain for self-hosting customers.

## 8. Dodo Payments (merchant of record)

- [ ] **You:** complete Dodo's verification as an Individual (sole proprietor) with `billing@<your-domain>`. Submit it only after the site is live: Dodo checks that pricing, Terms, Privacy, the refund policy (`/refund`) and a contact route (`/contact`) are reachable without an account, and that the site matches the form.
- [ ] **Use Dodo test mode in staging:**
  - `DODO_PAYMENTS_ENVIRONMENT=test_mode`
  - `DODO_PAYMENTS_API_KEY=<test-api-key>`
- [ ] **Create the 6 recurring subscription products:**
  1. **Ward Monthly:** `$29.00 / month` -> `DODO_PRODUCT_WARD_MONTHLY=pdt_...`
  2. **Ward Annual:** `$288.00 / year` -> `DODO_PRODUCT_WARD_ANNUAL=pdt_...`
  3. **Shield Monthly:** `$99.00 / month` -> `DODO_PRODUCT_SHIELD_MONTHLY=pdt_...`
  4. **Shield Annual:** `$948.00 / year` -> `DODO_PRODUCT_SHIELD_ANNUAL=pdt_...`
  5. **Citadel Monthly:** `$249.00 / month` -> `DODO_PRODUCT_CITADEL_MONTHLY=pdt_...`
  6. **Citadel Annual:** `$2,388.00 / year` -> `DODO_PRODUCT_CITADEL_ANNUAL=pdt_...`
- [ ] **Register the signed webhook endpoint:**
  - URL: `https://api.<your-domain>/api/webhooks/dodo`
  - Events: `subscription.active`, `subscription.renewed`, `subscription.on_hold`, `subscription.cancelled`, `subscription.failed`, `subscription.expired`, `subscription.plan_changed`, `dunning.recovered`, `refund.succeeded`, `refund.failed`, and every `dispute.*` event
  - Copy the signing secret (`whsec_...`) into `DODO_PAYMENTS_WEBHOOK_KEY`.
- [ ] Set `AEGIS_OPERATOR_EMAIL=billing@<your-domain>`. Rehearse one guarantee refund in test mode with the refund command ([BILLING_OPERATIONS.md](BILLING_OPERATIONS.md)).
- [ ] Once payouts start, keep enough Dodo balance to cover the largest refund (2,388 USD), for example with a higher payout threshold. Dodo refuses refunds the balance can't cover.
- [ ] Repeat the products and webhook in live mode for production.

## 9. Legal and company details (You)

- [x] Terms, Privacy, Refund and Cancellation, Subprocessors and Contact (with the Grievance Officer) pages, filled from `apps/web/src/lib/legal.ts`.
- [ ] Update `effectiveDate` in `apps/web/src/lib/legal.ts` to the launch date, and the entity there if the business is incorporated.
- [ ] Keep RDS automated backups at 35 days or less: the privacy policy says deleted data leaves backups within 35 days.
- [ ] Before adding a new provider, update `/subprocessors` and email workspace owners 30 days ahead, as the page promises.

## 10. Developer package rehearsal

Build all four workspaces from the checkout using `npm run build`. Run the CLI with `npm run cli -- --help`. The SDK, shared and MCP manifests are private. Verify package entry points, their transitive dependencies and a clean consumer install before announcing npm installation or authorizing publication.

## 11. Go-live smoke test

- [ ] `GET https://api.<your-domain>/api/health` returns process liveness. Separately verify the metadata database, Redis and a synthetic lease issue/revoke before routing traffic.
- [ ] The home page SQL sandbox mints a 45-second `lease_*` role, runs `SELECT`, blocks `DELETE`, and runs the kill switch.
- [ ] Register a fresh workspace and test the Google, GitHub and Microsoft sign-ins on `/login`.
- [ ] Mint a CLI token (`agl_pat_...`) in `/dashboard` and run locally:
  ```bash
  npm run cli -- login --url https://api.<your-domain> --token agl_pat_...
  npm run cli -- whoami
  ```
- [ ] Enroll a connector with the published image against a private test database, issue and revoke a lease through it, and check the receipt.
- [ ] Complete one Ward checkout in Dodo test mode and confirm the workspace upgrades through the signed webhook and records `BILLING_SUBSCRIPTION_UPDATED` in the audit chain.
- [ ] Visit a missing page and check the 404 page.

## 12. After launch

- [ ] Alerts on API errors, queue lag, database storage and Redis memory, sent to `security@<your-domain>`.
- [ ] Restore a database snapshot into isolation once a month and verify the audit chain (`docs/RECOVERY.md`).
- [ ] Onboard the first customers with a guided session, and record what they hit.

## 13. Optional engineering (any time)

- [ ] A manual `workflow_dispatch` job that runs `scripts/rehearse-release-rollback.mjs` against images built from the previous release, so rollback is rehearsed in CI and not only on staging.
- [ ] Upgrade to Prisma 7, then remove the two ignored advisories (`GHSA-ggr8-5vv4-36mx`, `GHSA-7589-6fvf-x4pw`) from `scripts/audit-dependencies.mjs`.

## 14. SAML and SCIM (blocks launch)

The pricing page sells SAML sign-in on Shield and SCIM provisioning on Citadel, but `requireIsolatedDirectoryTest` in `apps/api/src/modules/auth/enterprise-directory.ts` still refuses SAML and SCIM setup outside the test suite. Don't take Shield or Citadel payments until this section is done.

- [ ] **You:** create two separate test identity providers (for example two Okta or Entra test tenants) and a SCIM client for each.
- [ ] **Engineering:** fix SCIM finding F14 from the December security audit.
- [ ] **You and engineering:** on staging, run the isolated directory test: SAML sign-in, just-in-time provisioning, SCIM create, update and deactivate, and confirm neither tenant can sign in to or provision the other's workspace.
- [ ] **Engineering:** remove the `requireIsolatedDirectoryTest` gate, update the console's Sign-in & SSO card so new setups can be saved, and update the test in `apps/api/test/commercial-readiness.test.ts` that expects the gate.
- [ ] Citadel includes 50 seats. Larger teams can only be handled once a per-workspace seat limit (or a Dodo seat add-on) is built.
