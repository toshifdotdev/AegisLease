# Feature gaps and opportunities

December 2026. A working list to pick from, drawn from [MARKET_RESEARCH.md](MARKET_RESEARCH.md) (evidence, sources and design notes for every item) and [COMPETITOR_REVIEW.md](COMPETITOR_REVIEW.md). The codes (G1, I2…) match the sections there.

- **Value:** who it helps and how much, judged from the evidence in the research.
- **Size:** S is days, M is one to two weeks, L is a month or more.
- **Status:** ✅ built · 🔨 in progress · ⏳ open · ✋ decided against for now.
- **Plan:** which plan each built feature is on, and what a downgrade keeps, is in [PLANS.md](PLANS.md).

Every item marked to build is built and merged to `main`. The open items (G7, G4, I3) wait for customer demand or research, as noted in their rows.

## Already built

| Item | What shipped |
|---|---|
| I1 Read-only query tool | `aegis_query` runs one statement through a short read-only lease; the agent never sees a password |
| I6 Lease ends with the agent session | The MCP server revokes the leases it issued when the session closes |
| G2 Grant an existing role | Leases can grant approved roles such as `analytics_ro` |
| C1–C3, C5, C6 | Honest comparison table, password tool opt-in, "estimated" spend, revocation keeps the lease's objects, proxy token in a header |
| G1 | Connector for databases in private networks: outbound long-poll, signed jobs and requests, admin password kept on the customer's host. Protocol in [decision 0002](decisions/0002-connector-protocol.md); drills and in-console rotation aren't available on connector databases yet |

## Revocation receipts (I2), as built

- When the database confirms a lease's login and sessions are gone, the API signs a receipt (Ed25519) listing who held the lease, which database server confirmed it (name, database, PostgreSQL version, server ID), when it was asked for and confirmed, whether login was disabled first, how many sessions were ended, and that nothing was left. Its SHA-256 goes into the audit chain as `REVOCATION_RECEIPT_ISSUED`.
- The receipt says what it can't see: read replicas and connection poolers such as PgBouncer.
- Anyone can check a downloaded receipt offline with the public keys at `GET /api/revocation-receipts/keys`. The console checks it too, and shows it from the ended lease.
- If a revocation is still unconfirmed 10 minutes after it was asked for (`AEGIS_REVOCATION_ALERT_MINUTES`), admins are emailed once, the Inbox item turns critical, the audit log records `LEASE_REVOCATION_STALLED`, and the webhook of the same name fires. `REVOCATION_RECEIPT_ISSUED` is a webhook too and carries the signed receipt.

## Revocation drills (I5), as built

- Per database, off by default. An admin turns it on (every 6 h, 12 h, day, 3 days or week) or runs it on demand from Databases.
- Each drill creates a read-only test login that ends by itself within 2 minutes, connects with it and keeps the session open, revokes it through the same path as every real lease, then checks the open session was cut off and a fresh login is refused. The revoke produces a normal signed receipt.
- A failure says which step failed and why in plain words (for example a missing `pg_signal_backend` grant), is audited as `REVOCATION_DRILL_FAILED`, emails admins, turns critical in the Inbox and fires the webhook of the same name.
- Optional safeguard: pause new leases on that database while its last drill failed (409 `DRILL_FAILED`). Running leases aren't touched.
- `AEGIS_REVOCATION_DRILLS=off` stops every scheduled drill on a server.

## Spend caps on real token usage (I4 + G3), as built

- Each proxy call reserves its worst case before it goes upstream (request bytes as input tokens plus `max_tokens`, at the model's price) in the same Lua script that checks revocation, method, path and rate. Afterwards it is settled from the provider's reported usage. Settled spend plus calls in flight can never pass the cap, even when many calls run at once.
- Reads OpenAI Chat Completions and Responses and Anthropic Messages, buffered or streamed. OpenAI streams are asked for their usage chunk.
- A per-call limit (default $1, or the cap if lower) refuses calls that could cost more. Calls whose cost can't be read pay their whole hold, so the cap stays a hard limit; refused calls pay nothing.
- Built-in prices for common OpenAI and Anthropic models (dated December 2026); each lease can add or replace prices. A fixed price per request remains for APIs without token usage.
- Known gap: a call that sets no `max_tokens` holds the per-call amount; if it costs more, that overshoot is recorded and the next call is refused.

## What competitors have that we don't

| # | Feature | Who has it | Value | Size | Status |
|---|---|---|---|---|---|
| G1 | **Reach a database inside a private network.** A small connector inside the customer's network that dials out, so no database is exposed to the internet | Infisical, Teleport, Tailscale PAM, Akeyless, Hoop | High for hosted customers; most production databases sit in a VPC | L | ✅ Built, published as `ghcr.io/toshifdotdev/aegislease-connector` with a systemd unit, and tested on Amazon RDS |
| G3 | **Spend caps from real token usage.** Read each LLM response's `usage` and charge its actual cost, instead of a fixed price per request | LiteLLM, Portkey | Medium–high while "spend cap" is in the marketing | M | ✅ Built with I4 |
| G5 | **Review link in Slack or Teams**, with decisions made in the signed-in console | StrongDM, Tailscale PAM | Medium; reviewers live in chat | S | ✅ |
| G6 | **Session recording**: what was run during a person's access | Infisical, StrongDM, Teleport, Hoop (paid tiers) | Medium for teams with audit duties | L (needs a wire proxy) | ✋ Use I3 instead for now |
| G7 | **More databases**: MySQL, MongoDB, and a Neon branch per lease | Vault, Infisical, Akeyless | Driven by lost deals; demand so far is small | M per engine | ⏳ |
| G4 | **MCP over HTTP with OAuth** so hosted AI clients can connect without a local process | Aembit, Keycard, StrongDM | Low today; coding agents use stdio | M | ⏳ |
| G8 | **More than three environments**, or one per pull request | Doppler (4 free, 15 on Team) | Low; three fixed environments keep labels simple | M–L | ✋ Until a pilot is blocked |
| — | **Named emergency approvers** for break-glass requests | Infisical | Medium for on-call teams | S | ✅ |
| — | **Two approvers for production** | Teleport | Medium for regulated teams | S–M | ✅ |
| — | **Read-only mode for the MCP server** that hides write tools | Doppler | Low–medium; cheap safety | S | ✅ |
| — | **Log proxy denials** (wrong method, cap reached) with the lease, so owners see an agent probing | Keycard | Medium | S | ✅ |
| — | **Labels on proxy tokens** (which run, which ticket) | Infisical | Low | S | ✅ |

## What nobody does well that customers need

| # | Opportunity | The problem it solves | Value | Size | Status |
|---|---|---|---|---|---|
| I2 | **Revocation receipts.** A signed record per lease that the database confirmed the login and its sessions are gone, plus an alert when that can't be confirmed | Credentials expire but sessions keep working; failed revocations stay failed and nobody hears (Vault issues #10681, #8602, #21558) | High; it turns our one unique claim into something a customer can hand an auditor | S–M | ✅ Built (see below) |
| I5 | **Scheduled revocation drill per database.** Issue a lease, connect, revoke, confirm the session ended, and record pass or fail on the database | Revocation fails on a specific database (a lost privilege, RDS without a true superuser) and people find out during an incident | High; catches broken revocation before it matters | S–M | ✅ Built (see below) |
| I4 | **Spend caps that can't be exceeded.** Reserve the maximum before each LLM call, refund the difference after | LiteLLM has at least seven 2025–2026 reports of budgets recorded but not enforced | Medium–high for agent fleets | M | ✅ Built (see below) |
| I7 | **Scrub the real key from proxy responses**, and block token-issuing paths per upstream | An upstream can echo the injected secret back, so the agent sees it anyway | Medium; closes a real hole in "the agent never sees the key" | S buffered, M streaming | ✅ |
| I3 | **Tie each SQL statement to a lease without a proxy** by turning on statement logging for the lease's role | Buyers want to know what was done, without deploying a gateway | Medium | S to set, M to pull logs | ⏳ Check what RDS, Neon and Supabase allow first |
| — | **"Expiring soon" notice you can act on**, and a 24-hour access strip per database | People are cut off mid-task, and nobody can see who had access when | Medium | S–M | ✅ |
| — | **Spend forecast for agents**: "reaches its cap around 14:20 at this rate" | Agents run out of budget without warning | Low–medium | S | ✅ |
| — | **Blast-radius preview before revoke and kill switch** | People need to know which grants will end | Medium | S | ✅ |

## Suggested order

1. ✅ **I2 revocation receipts.**
2. ✅ **I5 revocation drill.**
3. ✅ **I4 + G3 real spend caps.**
4. ✅ **G1 private-network connector.**
5. ✅ Small items: named approvers, MCP read-only mode, proxy denial logging, I7.

## Proxy response scrubbing (I7), as built

The proxy redacts exact echoes of the injected credential, with or without its header prefix, and their standard base64 forms. It scans forwarded headers, buffered responses and event streams. Compressed responses are refused. An echo produces a warning on the live token and a throttled audit entry. Set blocked path prefixes at issue to exclude provider-specific token endpoints, including beneath an allowed prefix. Derived credentials require a path policy.

## Proxy refusal accounting, as built

The Redis policy gate counts each refused call by lease and public rule code. The AI proxy table shows total refusals and the last rule. The project Inbox warns when one token has more than 20 path, method or revoked-token refusals in ten minutes; rate, quota and spend refusals are counted but don't warn, because a busy agent's SDK retries them. Per-rule audit summaries are written at most once a minute per rule, with a follow-up a minute later for the rest of a burst, and persist after live counters expire.

## Proxy token labels, as built

Add up to 20 distinct `key=value` labels when creating a token. The token table shows them next to the holder and can filter by a key, value or pair. Labels stay on the lease after Redis drops live usage and appear in usage reports and the issuance audit entry.

## MCP read-only mode, as built

Set `--read-only` or `AEGIS_MCP_READ_ONLY=1` on the local MCP server. For hosted MCP, send `X-Aegis-MCP-Read-Only: 1` on every request. Either mode allows the read-only SQL tool and four metadata reads. Hidden tools also fail when called by name. The hosted header selects the tool set per request and leaves the underlying token permissions in effect.

## Named emergency approvers, as built

Owners may configure a list of eligible reviewers per project; admins can see it. A nonempty list limits approval of that project's break-glass requests to its named admins and owners, and nobody approves their own request. With an empty list, any admin or owner approves someone else's request. An owner approves their own only when the workspace has no other active admin or owner, and that approval is audited with `selfApproved: true`. Readers can't open production databases directly; they ask through an access request. The audit records list changes and approvals made under the named policy.

## Two production approvers, as built

Owners can require two approvals for a project's production break-glass requests. The first approval leaves the request pending. A different eligible person must give the second approval, and neither reviewer may be the requester. The lease uses the shorter approved duration. A denial closes the request. Staging and development keep one approval.
