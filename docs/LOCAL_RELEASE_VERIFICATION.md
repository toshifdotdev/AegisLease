# AegisLease local release verification

The items 1–3 checkpoint is `20f6c1a`. Its verified baseline was 157 tests across 26 files and seven migrations with zero schema drift. The new environments and legacy target cleanup are included. All rehearsals below use disposable databases and synthetic credentials.

## Item 4 — Billing lifecycle

Checkout now returns a controlled upstream error when the provider rejects the request. A subscription failure retains its plan, interval and paid-through date during dunning. A Dodo recovery notice has no product or period, so a matching notice can restore the status of an already-entitled subscription while paid grants still require an authoritative subscription event with a configured product. Prices, quotas and cancellation policy are unchanged.

Run `npm --workspace=@aegislease/api test -- test/billing.test.ts test/billing-order.test.ts` with disposable PostgreSQL and Redis after applying the seven migrations. The test run passed 11 tests across both files. It mocked the checkout provider, signed the synthetic webhook bodies, and verified checkout without immediate entitlement, renewal, failed payment and retry status, recovery, plan downgrade, cancellation, concurrent duplicate delivery, delayed delivery and equal-time cancellation. Assertions covered stored state, effective quotas and audit updates. `npm --workspace=@aegislease/api run typecheck` passed.

Dodo test-mode checkout and portal redirects, provider product-ID mapping, webhook delivery/retry timing, and the authoritative event accompanying recovery after cancellation still need provider verification. A raw payment-failure notification does not change subscription policy. The test covers the subscription hold event that moves an entitled workspace to `past_due`.

## Item 5 — Fresh consumer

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

The full backend check uses `npm run test:backend:docker`. The release rehearsal uses the following inputs and command in PowerShell. The tags refer to the local fixture builds from this run.

```powershell
$env:AEGIS_CHECKS_IMAGE='aegis-local-audit:mxg88lrb-quickstart-fixed'
$env:AEGIS_RC_IMAGE='aegis-local-audit:mxg88lrb-candidate-offline'
$env:AEGIS_PREVIOUS_IMAGE='aegis-local-audit:mxg88lrb-previous-offline'
$env:AEGIS_LEGACY_IMAGE='aegis-local-audit:mxg88lrb-legacy-offline'
node scripts/rehearse-release-rollback.mjs
```

### Executed results and release blockers

The candidate and both predecessors compiled from their archived sources. The Docker engine reported the local runtime image IDs `sha256:55a178ea0d0fe05051c9937b2a156a9812aaea7e8fed86f481c12e6bf08c4903` (candidate), `sha256:99fbec105a644eafe40aa10632b33a3f62e4b9779cc29caaed455657836c3ad5` (immediate predecessor) and `sha256:d1649d3811892f9ebae16049b1ab107881f4fb2413e9a2ccb850618ce38ef877` (legacy). The runtime startup checks were blocked during fixture setup.

`npm run test:backend:docker` applied all seven migrations with zero schema drift. The interrupted log recorded 106 passing assertions in 16 completed files, including the billing lifecycle, the clean consumer and both PostgreSQL target environments. A complete suite result is unavailable. Transcript `aegis-baseline-6e33e78f-3bfa-48be-8bac-3c6448d10ea0.log`, SHA-256 `773b4a4f4618846ec6776b30c10f521455c2806ea008d72c7ac3f3d5b1d53f35`, is a local ignored artifact.

The independent host command `npm --workspace=@aegislease/api test -- test/billing-order.test.ts test/item3-authorization.test.ts test/lease-cleanup-verification.test.ts test/target-disconnect.test.ts test/target-egress.test.ts test/http-egress.test.ts` passed 40 tests across six files with the Docker-only case skipped. `node --check scripts/rehearse-release-rollback.mjs` and `node --check apps/api/test/fixtures/release-rollback.cjs` passed.

The Windows `C:` drive reached about 15 MB free during image export. Docker returned HTTP 500 for a container status query and timed out on repeated health checks. The rollback command reached local image inspection and then stalled before the seed step. The application-only rollback, legacy audit read and pre-migration restore remain unverified. Source inspection shows `821e454` lacks the `DB_TARGET_ENVIRONMENT_ASSIGNED` enum value introduced by the migration. The rehearsal probes that boundary and then restores the matching snapshot to a separate vault. [Recovery procedure](RECOVERY.md)

The stalled local clients were stopped. Cleanup for `aegis-baseline-6e33e78f-3bfa-48be-8bac-3c6448d10ea0` and `aegis-release-rollback-cc622636-902b-4a6a-b175-120598407575` timed out. Once local Docker is responsive, confirm cleanup of those two project names with `docker compose --project-name <name> --file compose.backend-test.yml down --volumes --remove-orphans`, rerun `npm run test:backend:docker`, and run the rollback command above. Provider and GitHub-hosted checks also remain open. The backend work stays local pending review.

### Docker recovery retest

After temporary-file cleanup, `C:` had about 4 GB free. The approved `docker desktop restart` opened a new Desktop session, but the Linux engine stayed in `starting`. A clean stop timed out. Docker Desktop’s force-stop option, termination of its stopped `docker-desktop` WSL instance where present, and `docker desktop start --timeout 120` still left the engine in `starting`. A bounded `docker version --format '{{.Server.Version}}'` timed out again. Docker’s Linux log from the original interruption recorded block-device I/O errors and lost writes. The recovery actions were limited to restarting Docker Desktop and inspecting diagnostics.

The engine never reached fixture cleanup or test startup on this retry. The full-suite and rollback gates, plus cleanup of the two previously interrupted fixtures, remain open. Once `docker version` returns a server version, resume with the fixture cleanup and verification commands above.
