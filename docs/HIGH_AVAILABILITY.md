# AegisLease — High Availability & Scaling Guide

This is a deployment design guide. The chart bundles single-instance data services by default. Multi-replica behavior, failover, recovery times and migration ordering still require a staging rehearsal. See `COMMERCIAL_AUDIT.md` and `RECOVERY.md` before enabling traffic.

---

## 1. Where state lives (and what's safe to lose)

| Component | State it holds | Loss impact |
| :--- | :--- | :--- |
| **Vault PostgreSQL** | tenants, encrypted secrets, leases, audit chain | ❌ Permanent — back up (PITR) |
| **Sandbox PostgreSQL** | ephemeral lease roles only | ✅ None — roles expire/drop, reaper reconciles |
| **Redis** | rate-limit windows, burn links, JIT claim payloads, reaper queue, proxy usage counters | ⚠️ Ephemeral by design — see below |
| **API pods** | nothing (stateless) | ✅ None — restart freely |
| **Web pods** | nothing (static) | ✅ None |

Redis loss is *acceptable by design*: burn links die (one-time by definition),
rate-limit windows reset (the fail-closed auth limiter closes the front door
during the outage), pending JIT claims expire (re-approve the request), queued
webhook retries survive in the Vault DB `WebhookDelivery` table and can be
re-dispatched. That is why Redis ships with AOF persistence but does not
require backups.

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
  BullMQ coordinates so each job is processed once across replicas.
- **Vault DB:** use managed PostgreSQL with **PITR** (point-in-time recovery) —
  AWS RDS / Cloud SQL / Azure DB all provide it. The audit chain and the
  per-tenant KEK envelopes live here, so backups are the real "key escrow".
- **Sandbox DB:** disposable; no backups needed.
- **Redis:** AOF persistence is on; managed Redis (ElastiCache/Cloud Memorystore)
  is fine but optional.

---

## 3. Zero-downtime deploys

1. The Helm pre-upgrade Job pushes the Prisma schema **before** new API pods
   roll. These schema changes are additive (new tables/columns), so the old
   and new API versions coexist safely during the rollout.
2. API pods roll with `maxUnavailable: 0` — capacity never drops.
3. On SIGTERM the API **stops accepting new connections, closes idle
   keep-alive sockets, drains the BullMQ workers, and exits within 10 s** —
   the load balancer stops routing to it mid-drain, so in-flight requests
   complete.
4. PodDisruptionBudget (`minAvailable: 1`) protects availability during node
   drains and cluster upgrades.

---

## 4. Failure modes

| Failure | What happens | Recovery |
| :--- | :--- | :--- |
| API pod crash | Readiness probe removes it from the LB; other replicas absorb traffic | Automatic |
| API pod SIGKILL mid-lease | Heartbeat Dead-Man's Switch reaps the lease after 3 missed intervals | Automatic |
| Vault DB failover (managed) | Brief 503s from API; connections reconnect | Automatic (managed) |
| Vault DB total loss | Restore from PITR (§2.2 of RECOVERY.md); audit chain verifies restore integrity | ~15 min + verified restore |
| Redis outage | Auth surface answers 503 (`fail-closed` mode) or allows traffic (default); burn links pending at outage lost | Automatic after Redis returns |
| KEK lost | **Unrecoverable** — prevention is the only cure (RECOVERY.md §1.1) | N/A — back up offline |

---

## 5. Scaling checklist

1. `api.replicaCount: 3+` behind the ingress — the per-IP and per-token rate
   limiters live in Redis, so horizontal scaling never weakens them.
2. Set managed PostgreSQL connection pooling (PgBouncer or provider pooler):
   each API replica holds its own Prisma pool.
3. Point `metrics` scraping at every API replica (`/metrics`) — counters are
   per-process; aggregate in Prometheus. Set `AEGIS_METRICS_TOKEN` and send it as
   a bearer token; in production `/metrics` answers 404 without it.
4. Keep `AEGIS_RATE_LIMIT_FAIL_MODE=closed` in production so a Redis outage
   cannot ungate the auth surface while the rest of the API degrades gracefully.
