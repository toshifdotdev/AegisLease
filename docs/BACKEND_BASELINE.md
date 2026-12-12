# Backend baseline

The baseline starts at audit commit `37c72ce`. It exercises the existing 18 API test files against a fresh PostgreSQL 16 metadata database, a separate PostgreSQL 16 credential target, and Redis 7.

## Run on Docker Desktop

From the audit checkout, run `npm run test:backend:docker` (`npm.cmd run test:backend:docker` in Windows PowerShell). The command requires a working Docker Linux engine, Compose with `up --wait`, Node.js and access to the public build dependencies on the first build. It uses the API Dockerfile's build stage and the repository lockfile. Frontend source and deployed services are outside the test run.

Each invocation gets a unique Compose project. The services use an internal network with zero published ports, temporary data storage and synthetic credentials. The test container mounts the test files, Vitest configuration and public API specification read-only. The runner waits for the three services, applies every tracked migration, checks migration status and schema parity, then runs the API workspace's full Vitest suite. It attempts cleanup of its own project following the run. A transcript named `aegis-baseline-<run-id>.log` in the checkout records build, migration, test, cleanup and exit information. If the host is forcibly stopped, use the exact project name from that transcript for cleanup.

## Phase 1 evidence

| Check | Result |
|---|---|
| Docker configuration | Compose validated all four services, the internal network, absence of published ports and all three read-only bind sources. |
| API typecheck and schema validation | Passed. Prisma generated fresh-schema SQL for 22 models. |
| Static comparison of migration and schema DDL | Names matched for 22 tables, 45 indexes and 38 foreign keys. The live drift check below also passed. |
| Database-independent baseline | 31 tests passed across the commercial readiness, envelope, KMS and billing-order files. |
| Fresh database | All four tracked migrations applied. Prisma reported an up-to-date migration history and zero schema differences. |
| Full suite | 108/108 tests across 18/18 files passed in 117.61 seconds against two PostgreSQL containers and Redis. |
| Cleanup | Docker removed the three data-service containers, test network and checks image. The runner recorded success. |

**Phase 1 passed on 3 December 2026.** The host ran the runner added at `ed6a758` on the audit branch. Local transcript `aegis-baseline-e7dc7976-04d8-4cf8-b5c0-21cc55ab51b6.log`, SHA-256 `f50ec2b85c28fd984418bb0c032ba24bb497184dcaf420cc4e0928894abfc306`.

### What carries into Phase 2

The project kill-switch test ran a query on an open PostgreSQL connection, triggered revocation, then confirmed that another query and a fresh connection both failed. The timed-expiry test checked the expired lease record, a failed new connection and the audit event. Holding a connection open across ordinary TTL expiry is a separate acceptance case.

At the Phase 1 baseline, the issuance path in `apps/api/src/modules/leases/lease.service.ts` provisioned the target role before inserting its lease in the metadata database. The successful baseline does not exercise a crash in that interval. Phase 2 needs durable provisioning intent, recovery after interruption and tests for worker restart and competing renew/revoke operations. Restore and historical database upgrades remain separate release checks.


## Phase 2 verification

The PostgreSQL issuer now records its intent before provisioning the target. Customer and public sandbox leases use the same path. The worker records the cleanup decision, verifies role ownership, disables login, drains existing connections and records the terminal state and audit entry after target cleanup succeeds. It retries pending work on startup and on its periodic sweep. Historical leases retain their existing name mapping and cannot claim a newer marked role.

The Docker runner includes regression cases for an issuer process killed after the target commit, a held connection across ordinary expiry, a target outage during revoke, an ownership mismatch, an out-of-date expiry job, competing renew and revoke, and an independently inspected target role missing from the vault. The live run applied all five migrations to fresh PostgreSQL, reported zero schema differences, and passed 116/116 API tests across 19 files in 160.43 seconds. Docker removed the temporary services, network and checks image. Local transcript `aegis-baseline-f0469f7a-55e8-4ea2-b700-dbae09e1620c.log`, SHA-256 `23c1b2448c22811b5496318b6c60d5ba7b130702dcdc38d94819881ac8f07b92`.

The missing-row fixture models a restore discrepancy. Subsequent local runs verified a full vault restore, historical database upgrades and the restricted PostgreSQL target connector. Staging validation remains open.

## Historical database upgrade rehearsal

On 4 December 2026 an embedded PostgreSQL 17.5 run exercised two upgrade paths with synthetic data. One started at the first tracked migration. The other started at the schema from Git revision `659ef665`, representing an installation originally created with Prisma schema push. Both fixtures contained an owner, workspace membership, project, expired lease, audit entry and 20 secrets with two versions each. The schema-push fixture also contained an agent identity.

For each layout, a conflicting column caused the billing migration to fail as expected. A separate copy restored from the pre-upgrade snapshot matched the original table contents. After applying the remaining checked-in SQL, all original columns retained their data, the saved password hash still verified, and the application decrypted all 40 secret versions. The resulting column definitions, indexes, constraints and enum labels matched the current schema. The two historical paths order some PostgreSQL audit action labels differently. Aegis orders audit events by their recorded sequence.

The earliest schema has no email verification flag. When that flag is added, the owner must confirm their address. Entering the correct password now requests a verification email, with a five-minute cooldown. A regression test with simulated delivery covered the wrong password, duplicate requests, and consuming the emailed link. The API typecheck and 32 focused tests passed.

The PostgreSQL 16 and Redis Docker rehearsal passed on 4 December 2026 for both historical layouts. Each layout encountered the intended migration failure on a disposable copy. The runner restored a native PostgreSQL backup, applied the upgrade, found zero schema differences and verified sign-in, the audit checkpoint and all 40 secret versions through the API. Docker removed the temporary containers, network and checks image.

To repeat the run, use `npm run test:upgrade:docker` from an audit checkout containing Git revision `659ef665`. Local transcript `aegis-upgrade-1aefe176-ca54-4cf5-8e50-2fd189148e68.log`, SHA-256 `4c6a24727d1367297fec8478257cc81881e5924d8a8c753fd0ff466ff0fa4133`.

## Restricted PostgreSQL target connector

An embedded PostgreSQL 17.5 check exercised the production role provisioning, renewal and cleanup functions under a dedicated connector identity. It confirmed the read-only and read/write grants, sequence access, exclusion of the private schema and removal of the temporary logins. A schema delegating only SELECT supported a read lease. A write lease on the same schema failed, and its newly created role rolled back.

The PostgreSQL 16 Docker run passed on 4 December 2026. The restricted connector issued, renewed and revoked both read-only and read/write logins. Each revocation terminated the open session and PostgreSQL denied a fresh connection. A write request on the read-only schema failed and left no temporary role. Docker cleaned up the test resources.

To repeat the run, use `npm run test:connector:docker` from the audit checkout. Local transcript `aegis-connector-23ed2140-5446-40c7-91a0-891d8925dec0.log`, SHA-256 `3de5be76b2b8c22b3120434f9c080c4d84d157c0cae1c668c4c1e3433b43eda3`.
