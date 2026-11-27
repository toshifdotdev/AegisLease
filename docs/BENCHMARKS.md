# AegisLease — Cloud CI Benchmarks

Real load & concurrency numbers measured on GitHub Actions Linux runners against live
PostgreSQL 16 + Redis 7 services (zero mocks). Executed via
`apps/api/scripts/benchmark.ts` and `.github/workflows/benchmark.yml`.

- **Envelope crypto:** two-layer AES-256-GCM (`encryptSecret`/`decryptSecret`), fresh 256-bit DEK per secret.
- **KEK rotation:** `rotateEnvelopeKek` re-wraps DEKs only — secret ciphertext is never decrypted.
- **Dynamic PG roles:** `provisionDynamicPostgresRole` / `revokeDynamicPostgresRole` serialized by `pg_advisory_lock(918273645)`.
- **Proxy firewall:** production `CONSUME_PROXY_QUOTA_LUA` script driven through the live HTTP proxy route.
- **Burn race:** production Redis `GETDEL` consume path through the live HTTP endpoint.

## Measured Cloud Run — 2026-11-27T18:51:21.662Z (Linux GitHub Actions Runner)

| Workload | Iterations | Throughput (ops/sec) | p50 (ms) | p95 (ms) | p99 (ms) |
| :--- | ---: | ---: | ---: | ---: | ---: |
| AES-256-GCM two-layer envelope encrypt+decrypt (fresh DEK per secret) | 1,000 | 13,082.00 | 0.07 | 0.14 | 0.18 |
| Master KEK DEK re-wrapping (rotation without decrypting secret ciphertext) | 500 | 19,712.29 | 0.02 | 0.05 | 0.09 |
| Dynamic PG role provisioning — 25 concurrent (pg_advisory_lock + CREATE ROLE) | 25 | 66.67 | 248.41 | 357.57 | 367.56 |
| Dynamic PG role revocation — 25 concurrent (pg_terminate_backend + DROP ROLE) | 25 | 90.88 | 164.00 | 261.25 | 270.38 |
| Scoped AI Proxy Redis Lua firewall — 300 concurrent vs 100-request cap | 300 | 489.30 | 410.97 | 538.12 | 548.36 |
| Burn-After-Reading GETDEL race — 200 concurrent consume attempts | 200 | 983.14 | 178.23 | 190.12 | 199.25 |

**Invariants verified:** 1000/1000 round-trips byte-identical · 500/500 DEKs decrypt under KEK v2 · 25/25 roles created with `VALID UNTIL` + `CONNECTION LIMIT` · 25/25 roles dropped · strictly 100 passed + 200 × `429 RATE_LIMITED` · strictly 1 winner + 199 × `410 Gone`.
