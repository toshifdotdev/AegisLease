# 0002. Connector protocol

Status: accepted · December 2026 · builds on [0001](0001-private-network-connector.md)

## Context

ADR 0001 decided to reach private databases through a connector that runs inside the customer's network, connects out, and runs the same provisioning code as the API. This record fixes the protocol, and notes where it differs from 0001 and why.

## Decision

### What runs where

- `packages/connector` holds the PostgreSQL operations (`pg-ops.ts`): create, extend and revoke a lease role, check grantable roles, list lease roles, and the read-only query cursor. The API's `pg-provisioner.ts` is now a thin wrapper over the same functions, so the two paths can't drift.
- The connector holds each database's admin URL in `AEGIS_CONNECTOR_DATABASES` on its host. AegisLease stores the connector's ID and the database's name in that config. The target's encrypted envelope holds a placeholder (`connector:<id>/<name>`), which a direct connection refuses.
- `apps/api/src/modules/leases/target-ops.ts` routes every operation to the direct path or the connector. Nothing falls back to a direct connection for a connector target.

### Transport

HTTPS long-poll, outbound only:

- `POST /api/connector/poll` waits up to 20 s for jobs (Redis `BLPOP` on a per-connector list) and records that the connector is alive.
- `POST /api/connector/results` returns results. A result is accepted only from the connector the job was given to, once (compare-and-delete on `aegis:connector:job:<id>`).
- The API side waits for a result with `BLPOP` on its own Redis connection, so any API instance can serve either side.

Long-poll works through corporate proxies and load balancers without WebSocket support, and needs no new dependency.

### Identity

- An admin creates a connector and gets a one-time token (`agl_cn_…`, 24 h, stored as a SHA-256 hash).
- `enroll` sends the token and a freshly generated Ed25519 public key. The private key never leaves the host (state file, mode 0600). The token is consumed in the same statement that checks it.
- Every later request is signed over method, path, timestamp, a random nonce and the SHA-256 of the exact body. The API checks the key, a ±60 s window on its own clock, and that the nonce is unused (Redis `SET NX`). Responses carry `serverTime`, so connector clock drift is corrected.
- The connector rotates its key every 30 days with a request signed by the current key.

**Differs from 0001**, which named client certificates. TLS is usually terminated at the ingress, so the API never sees a client certificate. A signed request gives the same property (a credential that can't be replayed, and a private key that never leaves the host) without depending on ingress configuration.

### Jobs

- Each job carries `connectorId`, the database name, `issuedAt`, `notAfter` and one operation from a closed list. There is no "run SQL" operation. The `query` operation logs in as the lease, never as the admin role, inside `BEGIN READ ONLY`.
- The API signs each job with Ed25519. The key is `AEGIS_CONNECTOR_SIGNING_KEY`, or is derived with HKDF from the Master KEK. The connector pins the public key at enrollment and refuses unsigned or altered jobs, jobs for another connector, and jobs past `notAfter`. So anyone who can write to Redis, but doesn't hold the API's key, still can't make a connector create a login.
- The connector validates every field again (role names, identifiers, ownership markers) before it touches the database.
- Role changes run one at a time, in queue order. A provision that runs late can't overtake the revoke queued after it. The deadline is checked again when a job's turn comes. Queries run alongside, at most four at once.

### Offline behaviour

- A connector is online if it polled in the last 60 s. New leases and role checks on its databases fail at once with `503 CONNECTOR_OFFLINE`.
- A revoke that can't be delivered leaves the lease `REVOKING`, never `REVOKED`. The reaper retries every 30 s, the stalled-revocation alert fires after 10 minutes, and `VALID UNTIL` still ends the login on time.
- When a connector polls again after being offline, the API immediately retries the revocations pending on its databases.
- The revocation audit entry records `verifiedVia: "connector"`. The connector ran the checks beside the database.

## Not in this version

- **Revocation drills** need a test login held open from the API, which can't reach the network. They're unavailable on connector databases, and the console says so.
- **Admin password rotation** happens on the connector host, because AegisLease never holds that password. The API answers `409 CONNECTOR_TARGET`.
- **A poll stops waiting when its connection closes,** and returns any job it took afterwards to the front of the queue, so a restarted connector doesn't lose jobs to its old poll. A job is still lost if the connection drops after the response was sent. The API's wait times out: a provision is cleaned up by the reaper as an abandoned intent, and a revoke is retried.
- **Packaging.** The connector runs with `npx @aegislease/connector` or from the workspace. A container image and systemd unit are next.

## Consequences

- Hosted customers can register a database inside a VPC without opening a port or giving AegisLease its admin password.
- A compromised Redis can't create logins through a connector. A compromised API still can, within the closed operation list, as it can for direct targets today.
- Rotating `AEGIS_MASTER_KEK` changes the derived job-signing key. Set `AEGIS_CONNECTOR_SIGNING_KEY` first, or re-enroll connectors afterwards.
