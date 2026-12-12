# 0001. Reaching databases in private networks

Status: accepted · December 2026 · protocol and built version in [0002](0002-connector-protocol.md), which replaces client certificates with signed requests

## Context

AegisLease creates and removes PostgreSQL logins by connecting to the customer's database with an admin role. Today the API connects directly. On a hosted deployment that only works when:

- the database accepts connections from AegisLease (a public endpoint with an IP allowlist, as Neon, Supabase and RDS allow), and
- an operator adds the database host to `AEGIS_PG_TARGET_ROUTES`, which pins it to an approved address (`apps/api/src/modules/leases/target-egress.ts`).

Most production databases sit inside a VPC with no inbound path. Infisical, Teleport, Akeyless and Hoop all solve this with a small agent that runs inside the customer network and connects outbound (see `docs/MARKET_RESEARCH.md`, gap G1). Self-hosted AegisLease (Helm) already runs inside the customer's network and doesn't need one.

## Decision

1. **Build an outbound-only connector before self-serve hosted sign-up opens.** Until then, hosted pilots with private databases are onboarded by an operator, and the pricing page says so.
2. **The connector runs the same provisioning code, not a network tunnel.** It receives signed jobs (issue, extend, revoke, inspect) over one outbound TLS connection, runs `pg-provisioner.ts` against the database locally, and reports results. The admin connection string is stored by the connector and never leaves the customer network; AegisLease stores only the connector's identity and the target's metadata.
3. **Revocation stays honest when the connector is offline.** A lease whose revocation can't be delivered stays `PENDING` (never `CONFIRMED`), the Inbox shows it, and the `VALID UNTIL` deadline set at issue time still ends the password on time. The connector retries queued revocations first when it reconnects.
4. **Identity and upgrades.** Each connector enrolls with a one-time token bound to a project, then authenticates with a client certificate it rotates itself. The API refuses jobs from connector versions older than the supported range.

## Consequences

- Hosted customers can register a private database without opening a port or sharing its admin password with AegisLease.
- "Verified revocation without a gateway" still holds: the connector sits beside the database, not in the client's connection path.
- New work: the connector binary and its packaging (container and systemd), job signing, enrollment, a connector status page, and offline handling in the reaper.
- Until it ships, `AEGIS_PG_TARGET_ROUTES` remains the only path for hosted deployments, and the Spark plan's one included database target is usable only with a publicly reachable database.
