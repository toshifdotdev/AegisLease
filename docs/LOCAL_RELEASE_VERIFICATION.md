# AegisLease local release verification

The items 1–3 checkpoint is `20f6c1a`. Its verified baseline was 157 tests across 26 files and seven migrations with zero schema drift. The new environments and legacy target cleanup are included. All rehearsals below use disposable databases and synthetic credentials.

## Item 4 — Billing lifecycle

Checkpoint `88a69f9`.

Checkout now returns a controlled upstream error when the provider rejects the request. A subscription failure retains its plan, interval and paid-through date during dunning. A Dodo recovery notice has no product or period, so a matching notice can restore the status of an already-entitled subscription while paid grants still require an authoritative subscription event with a configured product. Prices, quotas and cancellation policy are unchanged.

Run `npm --workspace=@aegislease/api test -- test/billing.test.ts test/billing-order.test.ts` with disposable PostgreSQL and Redis after applying the seven migrations. The test run passed 11 tests across both files. It mocked the checkout provider, signed the synthetic webhook bodies, and verified checkout without immediate entitlement, renewal, failed payment and retry status, recovery, plan downgrade, cancellation, concurrent duplicate delivery, delayed delivery and equal-time cancellation. Assertions covered stored state, effective quotas and audit updates. `npm --workspace=@aegislease/api run typecheck` passed.

Dodo test-mode checkout and portal redirects, provider product-ID mapping, webhook delivery/retry timing, and the authoritative event accompanying recovery after cancellation still need provider verification. A raw payment-failure notification does not change subscription policy. The test covers the subscription hold event that moves an entitled workspace to `past_due`.

## Item 5 — Fresh consumer

Checkpoint `cbc5f66`.

The CLI enables command-specific option parsing before handing arguments to the consumer. It keeps the bootstrap API token out of the launched process. The composite action uses its referenced checkout and runs the POSIX shell command in the caller’s workspace. The quickstart documents checkout-backed installation, explicit target registration, a scoped service token, connecting and revoking.

On the internal Compose fixture network, `prisma migrate deploy` and `npm --workspace=@aegislease/api test -- test/consumer-quickstart.test.ts` passed. The fixture ran `npm ci --offline` for the CLI workspaces in a fresh checkout layout. It used the API to register a staging target, issue a credential, query PostgreSQL and verify revocation. From a separate fresh consumer directory, `whoami`, direct CLI `run` and the action’s `run.sh` all passed. The command received the leased secret and PostgreSQL URL, and both temporary PostgreSQL roles were removed. API and CLI typechecks passed.

The test exercised the composite action’s install and command locally. GitHub-hosted action download, Node setup, masking and connectivity remain unverified. The checkout-backed workflow passed, and registry distribution remains open.

## Item 6 — Local release and rollback

| Role | Application commit |
|---|---|
| Backend release candidate | `cbc5f6692299b738c1a448b710bfd59865d5b4d1` |
| Immediate predecessor | `88a69f92b602236595b657a4da68a9e5d3641252` |
| Pre-migration predecessor | `821e4546436a7fd1236f2f106ec1006d56edfa4b` |

Each source context was created with `git archive --format=tar --output=<revision>.tar <commit>` and extracted with `tar -xf <revision>.tar -C <context>`. The candidate and immediate predecessor compiled with `docker build --pull=false --target build --tag <build-image> --file <context>/apps/api/Dockerfile <context>`. The fresh runtime dependency installs stalled and were stopped. Runtime assembly reused the lockfile-backed dependency cache. The local production dependency layer ran `npm prune --offline --omit=dev --ignore-scripts --no-audit --no-fund`. For the legacy revision the cached build-dependency layer received the archived manifests before running the archived `build` stage. The offline images used the archived `runtime` stage and were assembled with `docker build --pull=false --network=none --tag <runtime-image> --file - <context>`.

### Full backend suite

After Docker Desktop recovered, the full suite used the archived candidate build image `aegis-local-audit:mxg88lrb-candidate-build` (`sha256:60c67dc6fdd4cfcb7c4f9bec90cf89a68076fc5b41486b9ca83057641cd17528`). The Compose override uses that image with pulls disabled. The `checks` service builds the CLI and runs `prisma migrate deploy`, `prisma migrate status`, `prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code`, and `npm test` in the API workspace.

```powershell
$fixtureProject = 'aegis-resume-suite-29d32b83659d44829ae98519e03a9486'
$fixtureOverride = Join-Path ([IO.Path]::GetTempPath()) "$fixtureProject.json"
'{"services":{"checks":{"image":"aegis-local-audit:mxg88lrb-candidate-build","pull_policy":"never"}}}' |
  Set-Content -LiteralPath $fixtureOverride -Encoding ascii
$composeArgs = @('compose', '--project-name', $fixtureProject, '--file', 'compose.backend-test.yml', '--file', $fixtureOverride)
$PSNativeCommandUseErrorActionPreference = $true
$ErrorActionPreference = 'Stop'
try {
  docker @composeArgs up -d --wait --wait-timeout 90 --pull never --no-build vault target target-prod redis
  docker @composeArgs run --rm --no-deps --pull never -T checks
} finally {
  docker @composeArgs down --volumes --remove-orphans
  Remove-Item -LiteralPath $fixtureOverride
}
```

The CLI build passed. All seven migrations applied, migration status was current, and Prisma detected zero schema drift. All **159 tests across 27 files** passed with zero skips. This run included the previously skipped Docker route check, which verified the approved PostgreSQL route and refused the vault database address. It also exercised same-environment access and cross-environment refusal with two distinct PostgreSQL targets, plus legacy lease revocation and explicit target assignment. The suite and cleanup exited successfully.

### Application rollback and database restore

The PowerShell commands below use the local fixture builds. The checks image runs the Prisma CLI and the test driver on an internal network with no published ports. The three runtime images boot the archived application entry point with synthetic settings.

```powershell
$env:AEGIS_CHECKS_IMAGE='aegis-local-audit:mxg88lrb-quickstart-fixed'
$env:AEGIS_RC_IMAGE='aegis-local-audit:mxg88lrb-candidate-offline'
$env:AEGIS_PREVIOUS_IMAGE='aegis-local-audit:mxg88lrb-previous-offline'
$env:AEGIS_LEGACY_IMAGE='aegis-local-audit:mxg88lrb-legacy-offline'
node scripts/rehearse-release-rollback.mjs
```

| Local image | Image ID |
|---|---|
| Rollback driver | `sha256:6b07fc4379b96e8794746e6f45c669e911b373309afa1ecaed2f929f7493c5de` |
| Candidate runtime | `sha256:55a178ea0d0fe05051c9937b2a156a9812aaea7e8fed86f481c12e6bf08c4903` |
| Immediate predecessor runtime | `sha256:99fbec105a644eafe40aa10632b33a3f62e4b9779cc29caaed455657836c3ad5` |
| Pre-migration runtime | `sha256:d1649d3811892f9ebae16049b1ab107881f4fb2413e9a2ccb850618ce38ef877` |

1. `821e454` applied its five migrations, seeded a staging secret and a project-wide target, verified a PostgreSQL grant and its revocation, and recorded the audit checkpoint. The script took a native `pg_dump -Fc` backup with the application stopped.
2. `cbc5f66` applied the target-offboarding and target-environment migrations. It decrypted the original secret, returned `409 DB_TARGET_UNASSIGNED` on issuance until explicit staging assignment, wrote a new secret version, and issued and revoked a staging role on the disposable target.
3. `88a69f9` started on the unchanged migrated database. It decrypted the candidate’s new secret version, verified the audit chain, returned `403 DB_TARGET_ENVIRONMENT_MISMATCH` for `dev` against the staging target, and completed a staging lease issue, SQL connection and revoke.
4. `821e454` could sign in on the migrated database, but its audit read returned HTTP 500. The log confirmed that the generated Prisma client could not decode `DB_TARGET_ENVIRONMENT_ASSIGNED`. This revision needs the matching pre-migration snapshot.
5. `createdb` and `pg_restore --exit-on-error --single-transaction` restored the dump into a separate vault database. `prisma migrate diff --exit-code` reported zero drift against the five-migration schema. `821e454` started with fresh Redis state, matched the original audit head and entry count, decrypted the original secret, and issued and revoked a lease against the disposable target. The script exited successfully. Keep the upgraded database and reconcile post-backup writes and target grants before reopening access in a real recovery. [Recovery procedure](RECOVERY.md)

### Local evidence and open checks

| Ignored transcript | SHA-256 |
|---|---|
| `aegis-baseline-resume-29d32b83659d44829ae98519e03a9486.log` | `502ed8f49ccc9270e668e174bdc5f169a368497c73580d477ce2d35307eb2437` |
| `aegis-baseline-resume-rollback-20261209.log` | `0c10d97bc7e1865b192234ddab4bc13a7426768c6cc54848151e26b5ef7a3bb5` |

The earlier Docker storage interruption and restart attempts are recorded in `f6ed07c` and `5450648`. Docker Engine 29.5.3 was responsive for the completed runs. Container, network and volume checks confirmed cleanup for both interrupted fixture projects and both completed projects.

The suite and rollback transcript hashes were rechecked against `df18ba2` and matched. This was a review of recorded local evidence.

## Deferred release checks

| Check | Evidence to record |
|---|---|
| Standard Dockerfile from a clean archive | Extract a fresh `git archive` of `cbc5f6692299b738c1a448b710bfd59865d5b4d1`. In the extracted directory, run `docker build --no-cache --pull=false -f apps/api/Dockerfile -t aegislease-api:cbc5f66 .`. Capture the fresh `npm ci --omit=dev` result, image ID and startup smoke test. The verified local runtime used a cached, pruned dependency layer. |
| Dodo test mode | Record checkout and portal redirects, product mapping, signed delivery and retries, and the event that restores entitlement after cancellation. Compare the provider subscription and resulting workspace entitlement at each transition. |
| GitHub-hosted Action | Run the Action from a separate synthetic consumer repository on a hosted runner. Record checkout, Node setup, masking, API reachability and the PostgreSQL grant and revoke results. |
| Registry distribution | Decide which packages to publish and how to handle private workspace dependencies. Verify packaged entry points and transitive dependencies in a clean consumer before authorizing publication. |
| Integrated Frankfurt staging run | Use an isolated staging fixture. Record the candidate commit and image ID, migration path and schema parity, and an end-to-end workspace and PostgreSQL grant, connect, revoke and disconnect run. Retain the outcome and teardown evidence. The competitor draft reports that an earlier separate rehearsal finished. Its result and deletion evidence were unavailable in this checkout, so the integrated candidate run remains open. |

## Production migration and rollback decisions

The tracked Compose and Helm migration jobs currently run `prisma db push`. The local evidence used `prisma migrate deploy`. Before authorizing a rollout, decide which deployment migration path to use and verify it on a disposable restored copy with representative migration history. Reconcile installations that previously used `db push` before adopting tracked migrations. [Launch checklist](LAUNCH_CHECKLIST.md) · [Commercial audit](COMMERCIAL_AUDIT.md)

Migration `20261209000000_database_target_environment` leaves existing customer PostgreSQL targets unassigned. Inventory targets and outstanding grants before rollout, pause issuance through the mixed-version window, and have workspace admins explicitly assign each verified target to `dev`, `staging`, or `prod`. New issuance requires a matching environment and returns `409 DB_TARGET_UNASSIGNED` for an unassigned target. Delivered credentials remain usable until expiry, revocation, or an existing heartbeat timeout. Renewal, heartbeat and unclaimed JIT credentials are blocked while the target is unassigned or mismatched. Revocation, expiry cleanup, connector rotation, inventory and disconnect stay available. [Assignment procedure](COMMERCIAL_AUDIT.md#item-3-operator-configuration-and-remaining-review)

The rehearsal verified application-only rollback from `cbc5f66` to `88a69f9` against the migrated data. `821e454` failed to read the new audit enum and requires a matching pre-migration backup restored to a separate vault. Keep the upgraded database and reconcile post-backup writes and actual PostgreSQL roles and sessions before reopening access. Decide who owns target assignments, the issuance pause and recovery reconciliation before rollout. [Recovery procedure](RECOVERY.md#roll-back-application-code-across-the-target-environment-migration)
