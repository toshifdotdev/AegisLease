# AegisLease — High Availability & Scaling Guide

This is a deployment design guide. The chart bundles single-instance data services by default. Multi-replica behavior, failover, recovery times and migration ordering still require a staging rehearsal. See `COMMERCIAL_AUDIT.md` and `RECOVERY.md` before enabling traffic.

---

## 1. Where state lives (and what's safe to lose)

| Component | State it holds | Loss impact |
| :--- | :--- | :--- |
| **Vault PostgreSQL** | tenants, encrypted secrets, leases, audit chain | ❌ Permanent — back up (PITR) |
| **Sandbox PostgreSQL** | ephemeral lease roles only | ✅ None — roles expire/drop, reaper reconciles |
| **Redis** | rate-limit windows, burn links, JIT claim payloads, BullMQ queues (lease expiry, webhook retries), AI proxy token policies and usage, connector job queues, sign-in state (OAuth/OIDC/SAML, 2FA tickets, used TOTP codes), revocation markers | ⚠️ Ephemeral by design — see below |
| **API pods** | nothing (stateless) | ✅ None — restart freely |
| **Web pods** | nothing (static) | ✅ None |

Redis loss is *acceptable by design*, and nothing that revokes access depends on it:

- Lease expiry jobs are lost, but the reconcile sweep reads leases from the Vault DB every 30 s and ends them at most 30 s late. A database role's `VALID UNTIL` stops new logins on time either way.
- Revocation is decided in the Vault DB. Redis markers only make it faster; the proxy and the token checks read the database too.
- AI proxy tokens stop working: their policy and spend counters live only in Redis. Issue new ones.
- Burn links die (one-time by definition), pending JIT claims expire (re-approve the request), sign-ins in progress must start again, and rate-limit windows reset.
- Queued webhook retries survive in the Vault DB `WebhookDelivery` table and can be re-dispatched.

---

## 2. Reference architecture

```mermaid
flowchart LR
    LB[Load balancer / Ingress] --> API1[API replica 1]
    LB --> API2[API replica 2]
    LB --> APIn[API replica N]
    API1 --> PG[(Vault PostgreSQL\nmanaged, PITR)]
    API2 --> PG
    APIn --> PG
    API1 --> SB[(Sandbox PostgreSQL)]
    API2 --> SB
    APIn --> SB
    API1 --> RD[(Redis\nAOF / managed)]
    API2 --> RD
    APIn --> RD
    PG --> Q[BullMQ reaper + webhook dispatcher\nruns inside every API replica]
```

- **API:** stateless — scale horizontally (`api.replicaCount` in the Helm
  chart). Every replica runs the BullMQ reaper and webhook-dispatcher workers;
  BullMQ coordinates so each job is processed once across replicas. The reconcile
  sweep runs on every replica; each lease's cleanup is guarded by its status, so
  a duplicate only repeats a check. Drills and stalled-revocation alerts are
  claimed in the database, and the hourly audit prune takes a Redis turn.
- **Vault DB:** use managed PostgreSQL with **PITR** (point-in-time recovery) —
  AWS RDS / Cloud SQL / Azure DB all provide it. The audit chain and the
  per-tenant KEK envelopes live here, so backups are the real "key escrow".
- **Sandbox DB:** disposable; no backups needed.
- **Redis:** AOF persistence is on; managed Redis (ElastiCache/Cloud Memorystore)
  is fine. Set `maxmemory-policy noeviction` (see §5).

---

## 3. Zero-downtime deploys

1. Run `npx --workspace=@aegislease/api prisma migrate deploy` (the Helm
   pre-upgrade Job, the Compose `aegis-api-migrate` service, or a one-off ECS task
   from the same image) **before** new API tasks roll. Prisma takes an advisory
   lock, so two runs never apply a migration twice. Keep migrations additive
   (expand, deploy, then contract in a later release), because old and new API
   versions serve traffic together during the rollout.
2. API pods roll with `maxUnavailable: 0` — capacity never drops.
3. On SIGTERM the API stops accepting new connections, closes idle
   keep-alive sockets, ends live audit streams (consoles reconnect to another
   replica), gives other requests 5 s before closing their connections (connector
   long-polls simply poll again), drains the BullMQ workers, and exits within 10 s.
4. PodDisruptionBudget (`minAvailable: 1`) protects availability during node
   drains and cluster upgrades.
5. On ECS behind an ALB, set the target group's deregistration delay to about
   30 s (the default 300 s keeps old tasks around for five minutes) and the
   task's `stopTimeout` to at least 15 s.

---

## 4. Failure modes

| Failure | What happens | Recovery |
| :--- | :--- | :--- |
| API pod crash | Readiness probe removes it from the LB; other replicas absorb traffic | Automatic |
| API pod SIGKILL mid-lease | Heartbeat Dead-Man's Switch reaps the lease after 3 missed intervals | Automatic |
| Vault DB failover (managed) | Requests answer `503 SERVICE_UNAVAILABLE` with `Retry-After` while it's unreachable; connections reconnect | Automatic (managed) |
| Vault DB outage mid-lease | Nothing can revoke: logins stop at `VALID UNTIL`, but sessions already open stay open until the DB returns and the reaper ends them | Automatic after recovery |
| Vault DB total loss | Restore from PITR (§2.2 of RECOVERY.md); audit chain verifies restore integrity | ~15 min + verified restore |
| Redis outage | Commands fail within about 5 s instead of waiting. Signed-in consoles, CLI and service tokens and database leases keep working (expiry by the reconcile sweep). Sign-in, registration, 2FA, burn links, AI proxy calls, lease queries and the live audit stream answer 503 or pause. The auth limiter fails closed with `AEGIS_RATE_LIMIT_FAIL_MODE=closed`; other limiters fail open | Automatic after Redis returns |
| Customer database unreachable | Its revocations stay pending and are retried every 30 s; admins are alerted after 10 min (`AEGIS_REVOCATION_ALERT_MINUTES`). Other databases' revocations aren't delayed | Automatic once it's reachable |
| Connector offline | New leases on its databases answer 503; queued revocations run as soon as it polls again | Automatic on reconnect |
| Clock skew | TOTP accepts ±30 s and lease deadlines are set by the API's clock; keep NTP on (Amazon Time Sync on ECS) | Fix the clock |
| KEK lost | **Unrecoverable** — prevention is the only cure (RECOVERY.md §1.1) | N/A — back up offline |

---

## 5. Scaling checklist

1. `api.replicaCount: 3+` behind the ingress — the per-IP and per-token rate
   limiters live in Redis, so horizontal scaling never weakens them.
2. Size the database pool. Each replica opens its own Prisma pool, set with
   `connection_limit` and `pool_timeout` on `DATABASE_URL` (for example
   `?connection_limit=10&pool_timeout=10`). Keep replicas × `connection_limit`,
   plus the migration task, below the database's `max_connections` with room to
   spare, or put PgBouncer / RDS Proxy in front.
3. Redis must not evict keys: set `maxmemory-policy noeviction` (on ElastiCache,
   a custom parameter group; the default `volatile-lru` can evict BullMQ jobs and
   proxy policies). Use a replica with automatic failover. Each API replica holds
   about seven connections, plus one per polling connector and one per connector
   job in flight.
4. Keep the load balancer's idle timeout at 60 s or more: connector long-polls
   wait up to 20 s and the live audit stream sends a heartbeat every 15 s. Behind
   CloudFront, keep the origin response timeout at 30 s or more and set
   `TRUST_PROXY=2`.
5. Point `metrics` scraping at every API replica (`/metrics`) — counters are
   per-process; aggregate in Prometheus. Set `AEGIS_METRICS_TOKEN` and send it as
   a bearer token; in production `/metrics` answers 404 without it.
6. Keep `AEGIS_RATE_LIMIT_FAIL_MODE=closed` in production so a Redis outage
   cannot ungate the auth surface while the rest of the API degrades gracefully.
