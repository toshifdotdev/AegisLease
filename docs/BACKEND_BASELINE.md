# Backend baseline

The baseline starts at audit commit `37c72ce`. It exercises the existing 18 API test files against a fresh PostgreSQL 16 metadata database, a separate PostgreSQL 16 credential target, and Redis 7.

## Run on Docker Desktop

From the audit checkout, run `npm run test:backend:docker` (`npm.cmd run test:backend:docker` in Windows PowerShell). The command requires a working Docker Linux engine, Compose with `up --wait`, Node.js and access to the public build dependencies on the first build. It uses the API Dockerfile's build stage and the repository lockfile. Frontend source and deployed services are outside the test run.

Each invocation gets a unique Compose project. The services use an internal network with zero published ports, temporary data storage and synthetic credentials. The test container mounts the test files, Vitest configuration and public API specification read-only. The runner waits for the three services, applies the four migrations, checks migration status and schema parity, then runs the API workspace's full Vitest suite. It attempts cleanup of its own project following the run. A transcript named `aegis-baseline-<run-id>.log` in the checkout records build, migration, test, cleanup and exit information. If the host is forcibly stopped, use the exact project name from that transcript for cleanup.

## Phase 1 evidence

| Check | Result |
|---|---|
| Docker configuration | Compose validated all four services, the internal network, absence of published ports and all three read-only bind sources. |
| API typecheck and schema validation | Passed. Prisma generated fresh-schema SQL for 22 models. |
| Static comparison of migration and schema DDL | Names matched for 22 tables, 45 indexes and 38 foreign keys. Types, index definitions, migration execution and database drift need the live check. |
| Database-independent baseline | 31 tests passed across the commercial readiness, envelope, KMS and billing-order files. |
| Docker engine, migrations and full integration suite | Blocked before container creation. Docker Desktop's Linux engine denied this managed session access. A successful run from a Docker-enabled host is still required. |

Phase 1 closes when the transcript shows successful migration deployment, a zero-difference Prisma check on the live disposable database, and an actual result for the full suite. Treat a completed run with failing tests as a measured baseline with outstanding failures. Record those separately from infrastructure errors.
