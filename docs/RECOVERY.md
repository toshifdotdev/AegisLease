# AegisLease — Disaster Recovery & Break-Glass Procedures

Operational runbook for losing (or rotating) the Master KEK and for backing up /
restoring the Vault stack. Read this **before** you need it — a lost KEK cannot
be recovered after the fact, only prevented.

---

## 1. The Master KEK is the crown jewel

Every secret version, DB target URL, personal override, webhook signing secret,
and (since `account-access-hardening`) every TOTP 2FA secret is encrypted with a
per-item **DEK** that is itself wrapped ("enveloped") by a **Master KEK**:

- `AEGIS_MASTER_KEK` — the active 256-bit KEK (64 hex chars), version `AEGIS_KEK_VERSION`
- `AEGIS_KEK_ARCHIVE` — optional JSON `{"1":"<64-hex>","2":"<64-hex>"}` of older KEK versions

**If every KEK version is lost, every encrypted value is unrecoverable — by
design.** There is no escrow, no backdoor, no "account recovery" that can
bypass the envelope.

### 1.1 Mandatory backup procedure

1. Store `AEGIS_MASTER_KEK` (and, after every rotation, the previous KEK under
   its version number) in at least **two** independent offline channels:
   - a secrets manager with offline export (e.g. printed to a hardware-locked
     vault / HSM-backed key store)
   - a sealed recovery sheet held by two different people (split-knowledge:
     each person holds half the hex string)
2. Record the **KEK version → KEK hex** mapping, not just the current key:
   `AEGIS_KEK_ARCHIVE={"1":"…","2":"…"}`.
3. Never store KEKs in the same blast radius as the Vault database — the whole
   point of envelope encryption is that a stolen DB dump without a KEK is inert.
4. Test recovery quarterly: restore the KEK into a scratch environment and
   verify `GET /api/orgs/:orgId/audit/verify` plus one secret reveal works.

### 1.2 Break-glass: what to do when a KEK is missing

Symptom: API boots but reveals fail (`KEYRING_VERSION_MISSING` / GCM auth
errors) — the KEK for a given `kekVersion` is not in the keyring.

1. Recover the missing KEK from your offline backup (§1.1).
2. Inject it without restarting into a hot keyring via env:
   `AEGIS_KEK_ARCHIVE={"2":"<recovered-64-hex>"}` (merge with existing versions).
3. Restart the API. Old envelopes decrypt immediately; **no re-encryption is
   needed** — ciphertext never depends on which KEK version is active.
4. If the *active* KEK is compromised (not lost), run a rotation instead:
   `POST /api/orgs/:orgId/rotate-kek` — it re-wraps every DEK to a fresh KEK
   **without decrypting a single secret**, then remove the compromised KEK from
   the archive once no data still references it (`SELECT DISTINCT "kekVersion"`
   across secret versions / overrides / webhooks).

### 1.2b KMS mode ("auto-unseal", implemented)

When `AEGIS_MASTER_KEK_ENVELOPE` + `AEGIS_KMS_PROVIDER` (aws | vault) are set,
the plaintext KEK never sits in the environment: the API unwraps it at boot
from the cloud key service (AWS KMS via SigV4, or HashiCorp Vault Transit).
One-time wrap: `npx --workspace=@aegislease/api tsx scripts/kms-wrap.ts`.
Even in KMS mode, keep the offline backup (§1.1) — the KMS key AND the wrapped
envelope together gate every secret, and deleting the KMS key is a common
lockout pattern.

### 1.3 Production guardrails (implemented)

- The API **refuses to boot** in `NODE_ENV=production` when
  `AEGIS_MASTER_KEK` / `JWT_SECRET` are the public development defaults.
- The API **warns at boot** in production when `AEGIS_KEK_ARCHIVE` is unset —
  keep older versions available for envelope decryption across rotations.

---

## 2. Vault PostgreSQL backup & restore

The Vault DB (`DATABASE_URL` → `aegislease_vault`) holds users, memberships,
envelope-encrypted secrets, leases, and the SHA-256 audit chain. Redis holds
ephemeral state only (burn links, rate-limit windows, JIT claims, reaper queue)
— losing Redis loses nothing permanent.

### 2.1 Backup (daily + before any migration)

```bash
# Logical dump (encrypt the dump with your own tooling — never store plaintext next to the KEK)
pg_dump "$DATABASE_URL" --format=custom --file=vault-$(date -u +%Y%m%dT%H%M%SZ).dump

# Managed Postgres alternative: enable PITR (WAL archiving / point-in-time restore).
```

Retention: keep ≥ 30 daily dumps + 12 monthly. Store dumps in a different
region/account than the database.

### 2.2 Restore

```bash
createdb aegislease_vault_restored
pg_restore --dbname=aegislease_vault_restored vault-<timestamp>.dump
# Verify: audit chain must verify cleanly after restore
#   GET /api/orgs/:orgId/audit/verify  →  { "valid": true }
# Spot-check one secret reveal with the current KEK, then point traffic at the
# restored database (update DATABASE_URL / promote the instance).
```

The SHA-256 audit chain is content-addressed — if the restored chain verifies
`valid: true`, the restore is byte-faithful. If it reports
`ENTRY_HASH_TAMPERED`, the dump or target DB was corrupted/tampered: stop and
investigate before serving traffic.

### 2.3 Redis persistence

`docker-compose.prod.yml` runs Redis with `--appendonly yes`. On Redis loss you
lose: in-flight rate-limit windows, unclaimed burn links (by design — one-time),
pending JIT claim credentials (re-approve the request), and queued webhook
retries (rows persist in the Vault DB `WebhookDelivery` table; re-triggering a
redelivery is a manual re-dispatch of the same event).

---

## 3. Sandbox / lease-target PostgreSQL

`SANDBOX_TARGET_DATABASE_URL` holds only ephemeral `lease_*` roles created by
the broker. Backups are unnecessary: roles expire and are dropped by the reaper.
After a restore of the target DB, any still-ACTIVE lease rows in the Vault DB
reference roles that no longer exist — the next reaper sweep reconciles them.

---

## 4. Full-stack recovery checklist

1. Restore Vault Postgres (§2.2) → verify audit chain.
2. Restore KEKs into env (`AEGIS_MASTER_KEK` + `AEGIS_KEK_ARCHIVE`) (§1.2).
3. Restore `JWT_SECRET` (any new value is fine — access tokens are 15-minute
   JWTs; users re-login; refresh sessions live in the restored DB).
4. Start Redis fresh (AOF optional), start the API — boot must pass the
   production fail-fast guard.
5. Verify: `/api/health`, `/metrics` scrape, one reveal, one audit verify,
   one lease issue + revoke cycle.
6. Post-incident: audit `WebhookDelivery` rows with `ok=false` and re-notify
   downstream consumers of missed events.
