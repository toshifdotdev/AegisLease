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

The missing-row fixture models a restore discrepancy. A full backup restore, upgrade of a historical database, least-privileged target connector and staging validation remain open.
