# AegisLease — Disaster Recovery & Break-Glass Procedures

Operational runbook for losing (or rotating) the Master KEK and for backing up /
restoring the Vault stack. Read this **before** you need it — a lost KEK cannot
be recovered after the fact, only prevented.

---

## 1. The Master KEK is the crown jewel

New workspace-scoped secret versions and target credentials use an item DEK wrapped under a workspace KEK. The deployment root KEK protects the workspace KEK envelope and some legacy or account-level records. Recover every key version referenced by the restored database.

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
2. Merge the recovered version into the boot configuration:
   `AEGIS_KEK_ARCHIVE={"2":"<recovered-64-hex>"}` (merge with existing versions).
3. Restart the API. Old envelopes decrypt immediately; **no re-encryption is
   needed** — ciphertext never depends on which KEK version is active.
4. If the deployment root is compromised, restrict access, preserve evidence and inventory every root-wrapped workspace key, legacy item, account-level secret and backup. The organization rotation endpoint rotates one workspace data key. Plan and rehearse deployment-wide rewrapping, rotate exposed downstream credentials, and verify older backups before retiring any root key.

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

A valid chain verifies the internal relationships amongst the restored entries. Compare the latest entry, timestamp, row counts and recovery point with an independent pre-incident checkpoint. Check representative secrets across tenants and historic key versions and reconcile live target credentials before reopening traffic.

### Rehearse a vault restore in Docker

Run `npm run test:restore:docker` from the repository root. On Windows PowerShell use `npm.cmd run test:restore:docker`. The runner creates its own internal Compose network and temporary PostgreSQL and Redis services. It records an audit checkpoint outside the vault, takes a PostgreSQL custom-format dump, changes two leases on the source and holds a connection open on the target. It restores the dump into a new database on the disposable vault server and connects a fresh API process to that database and an empty Redis logical database. No lease worker runs during inspection.

The rehearsal compares the restored audit head, entry count and lease count with the backup checkpoint. It verifies both directions of target drift, a restored login and secret reveal, and denial of access from a second workspace. It uses the separately recorded fixture identity to remove the post-backup role, verifies the open connection ends, and runs a fresh issue/revoke cycle before checking the inventory again. The transcript `aegis-restore-<run-id>.log` records timings and cleanup. The checkpoint interval measures the fixture's changes after backup. Production recovery times, archived key versions and failover to a different host need separate evidence.

### Roll back application code across the target environment migration

Before migration, pause vault writes and lease issuance and take a native vault backup. Record its audit head, row counts and recovery point separately and keep the KEKs needed to read it. Drain or inventory target grants before opening a restored application to traffic.

Use an application-only rollback only for a version verified against the current schema and its stored enum values. An additive migration can leave new values in old columns, which an older Prisma client may be unable to read. An app that predates environment bindings also lacks the current PostgreSQL access boundary.

For a version that cannot read the migrated schema, stop API writes and lease workers, preserve the upgraded database for investigation and replay, and restore the pre-migration dump into a separate vault. Start the matching old app against the restored vault with isolated Redis state. Verify migration/schema parity, sign-in, representative secret decryption and the original audit checkpoint. Reconcile live target roles and any grants created after the backup before reopening access. Writes after the backup are absent from the restored vault and require separate reconciliation.

The local drill uses `node scripts/rehearse-release-rollback.mjs` with `AEGIS_CHECKS_IMAGE`, `AEGIS_RC_IMAGE`, `AEGIS_PREVIOUS_IMAGE`, and `AEGIS_LEGACY_IMAGE` set to locally built images. The script starts fresh internal-network fixtures with synthetic credentials. [Local release evidence](LOCAL_RELEASE_VERIFICATION.md)

The drill verified an application-only rollback from `cbc5f66` to `88a69f9` with the seven-migration vault and a post-upgrade secret intact. The older `821e454` could sign in on that vault, but its audit reader could not decode `DB_TARGET_ENVIRONMENT_ASSIGNED`. After restoration to a separate vault, that version verified the original audit checkpoint, decrypted the original secret, and completed a PostgreSQL grant and revoke. [Commands and test results](LOCAL_RELEASE_VERIFICATION.md#application-rollback-and-database-restore)

### 2.3 Redis persistence

`docker-compose.prod.yml` runs Redis with `--appendonly yes`. On Redis loss you
lose: in-flight rate-limit windows, unclaimed burn links (by design — one-time),
pending JIT claim credentials (re-approve the request), and queued webhook
retries (rows persist in the Vault DB `WebhookDelivery` table; re-triggering a
redelivery is a manual re-dispatch of the same event).

---

## 3. Sandbox / lease-target PostgreSQL

Keep the public sandbox target separate from the metadata database and customer targets. PostgreSQL password expiry controls new authentication. During restore, reconcile existing sessions and every broker-created role with the live lease inventory. Investigate mismatches before reopening access. Handle customer database backups under the customer's own recovery policy.

With writes and lease workers paused on the isolated restore, run the following in the configured API image for each registered target:

```sh
node apps/api/dist/src/inspect-lease-target.js <registered-target-id>
```

The report includes role names and open-session counts for discrepancies in either direction. It checks login capability and password deadlines for active leases. Exit code 0 means the scan found no discrepancy, 2 means findings require investigation, and 1 means the inventory could not be completed. Unattributed role names from older releases are counted separately because multiple registrations can share a PostgreSQL cluster. Compare those names using the target administrator's catalog and pre-incident evidence. The command only inspects state. Resolve outstanding access on the target, resume the recovery worker for pending lease records, then repeat the inventory before opening ingress. Check the pre-incident list of targets separately, since a restore can also lose an entire target registration.

---

## 4. Full-stack recovery checklist

1. Restore Vault Postgres (§2.2) → verify audit chain.
2. Restore KEKs into env (`AEGIS_MASTER_KEK` + `AEGIS_KEK_ARCHIVE`) (§1.2).
3. Keep public ingress closed while recovering. Preserve or deliberately rotate the signing key according to the incident. A new signing key invalidates old access JWTs. Restored refresh sessions need their own revocation decision.
4. Reconcile Redis-backed revocations, previous burn-link consumption, proxy budgets and active leases against durable evidence. Discard affected ephemeral grants when continuity cannot be established. Check actual database roles and connected sessions against approved leases before reopening access.
5. In the isolated restore, verify a login, older secret reveal, tenant boundary, signed audit export/checkpoint comparison and a lease issue/revoke cycle with an open target connection. Record the observed recovery time and data-loss window.
6. Review failed webhook deliveries and decide which events can safely be redelivered. Record the recovery point and operator decisions.
