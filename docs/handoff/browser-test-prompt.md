# Prompt for ChatGPT: hands-on browser testing of AegisLease

Paste everything below the line into ChatGPT. Use a model with browser and terminal access at **high** reasoning effort for the first full pass, and **medium** for retest rounds.

---

You're testing AegisLease, a zero-trust secret vault and temporary PostgreSQL access broker, by using it in a real browser the way customers will. You report what you find. **Don't change any code, commit or push.** Another engineer (Kiro) is auditing and fixing the code at the same time and will fix what you report.

## Setup

Work in your own copy so you never touch Kiro's working tree (`G:\AegisLease\audit-review`):

```powershell
git -C G:\AegisLease\audit-review fetch
git -C G:\AegisLease\audit-review worktree add G:\AegisLease\browser-test origin/main
cd G:\AegisLease\browser-test
npm ci
copy .env.example apps\api\.env
```

The API and Prisma read `apps\api\.env`, so that's the file to edit everywhere below. In it, set `AEGIS_MASTER_KEK` to a new value (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) and `JWT_SECRET` to a long random string. Leave the rest as is. Then:

```powershell
npm run infra:up                                         # PostgreSQL x2 and Redis in Docker
npx --workspace=@aegislease/api prisma migrate deploy
npm --workspace=@aegislease/shared run build
npm run dev:api                                          # keep running, http://localhost:4000
npm run dev:web                                          # keep running, http://localhost:3000
```

Optional demo data: from `apps/api`, `npx tsx scripts/seed-demo.ts` creates `demo@aegislease.io` / `AegisDemo!2026#Vault` in a Shield workspace.

Things to know:
- **Email:** without `RESEND_API_KEY`, verification, reset and invite emails are printed in the `dev:api` terminal. Copy links from there.
- **Changing plans:** billing isn't configured locally, so switch a workspace's plan directly:
  `docker exec aegis-vault-db psql -U aegis_vault -d aegislease_vault -c "UPDATE \"Organization\" SET \"planTier\"='WARD' WHERE slug='your-workspace-slug';"`
  Plans are `SPARK`, `WARD`, `SHIELD`, `CITADEL`. Reload the console afterwards.
- **A database to lease:** the built-in sandbox database is reserved for the home page demo and can't be registered. Start a separate one:
  `docker run -d --name aegis-test-target -e POSTGRES_PASSWORD=target_dev -p 5435:5432 postgres:16-alpine`
  AegisLease refuses loopback addresses on purpose, so use your machine's LAN IPv4 from `ipconfig` (for example `192.168.1.20`). Add `AEGIS_PG_TARGET_ROUTES='{"192.168.1.20:5435":"192.168.1.20"}'` to `apps\api\.env`, restart `dev:api`, and register `postgresql://postgres:target_dev@192.168.1.20:5435/postgres`. For a second database (two environments), run another container on port 5436 and add it to the same JSON.
- **Webhooks and the AI proxy** need a public HTTPS address. Use a webhook.site URL as a webhook receiver, and `https://httpbin.org` as a proxy upstream with any dummy secret value.
- **Not testable locally:** live Google, GitHub and Microsoft sign-in, Dodo checkout and the connector's enrollment (it requires an HTTPS API). Check that these screens show a clear "not configured" or setup state, and don't report the missing integration itself.
- If setup itself is painful or a step above is wrong, that's a finding too. Report it, then work around it.

The plan rules you're checking against are in `docs/PLANS.md`. Features are described in `docs/FEATURES.md`, `docs/FRONTEND_PLAN.md` and `docs/CONNECTOR.md`.

## What to test

Use at least four people: an owner, an admin, a developer and a reader, each in their own browser profile or private window, invited into one workspace. Use a second owner where a flow needs two approvers.

1. **Accounts:** sign up, verify email, sign in and out, wrong password and lockout, forgot and reset password, 2FA enrol, sign in with a code and with a recovery code, disable 2FA, list and revoke sessions, profile picture.
2. **Workspaces and team:** create a workspace (and a second free one, which must be refused), rename, logo, invite by email at each role, accept, change roles, remove a member, leave, delete a workspace (re-authentication and blockers), switch between workspaces.
3. **Projects:** create, rename, delete with and without blockers (active lease, connected database, pending access request).
4. **Secrets:** add, edit, history, reveal, copy, roll back, delete, folders and tags, search, `.env` import and export, personal overrides, the drift view. Check what each role can and can't do in each environment.
5. **Database leases:** register a database, assign its environment, issue read-only and read-write leases, connect with the credential (`psql` or any client), extend, heartbeat leases, revoke, the receipt and its verification, the 24-hour access strip, existing-role grants, admin password rotation, run a revocation drill, schedule drills (Shield and up only).
6. **Access requests:** request from each role, approve for less time, deny, collect the credential once, named emergency approvers, two approvals for production, the review link.
7. **AI proxy and MCP:** register an agent, create a proxy token with methods, paths, blocked paths, labels and limits, call it with `curl`, hit each limit (rate, quota, spend, wrong path or method) and see the refusals counted, revoke. Open the MCP "Connect an agent" tab in both modes.
8. **Canaries:** plant, trip it by visiting its URL, see the Inbox and alert, acknowledge, remove, with the automatic kill switch on and off.
9. **Webhooks:** add a webhook.site receiver, send a test, trigger real events, pause, resume, re-key, delete, retry a failed delivery. Try internal addresses (`https://localhost`, `https://169.254.169.254`, `http://` anything); all must be refused with a clear message.
10. **Audit log:** filters, verify the chain, export JSONL and CEF, retention settings per plan, the live stream.
11. **Kill switch:** preview, run, what each role sees.
12. **Account:** export my data, delete my account (with and without being the sole owner).
13. **Plans:** for each plan from Spark to Citadel, hit every limit in `docs/PLANS.md` and check the message and the upgrade link. Then downgrade and check that nothing is deleted and that paid features behave as `docs/PLANS.md` describes.
14. **Public site:** home, pricing (does every table row match what the product does?), docs, security, privacy, terms, burn links (create, open once, second open fails), the 404 page.
15. **Everywhere:** phone width (390 px) and tablet width (820 px), keyboard-only use, empty, loading and error states, browser console errors, anything that looks broken, confusing or slow.

## Screenshots for the docs

Once the main pass is done, use the seeded Shield workspace with realistic data and capture clean 1440x900 screenshots of: Overview, Database leases, a revocation receipt, a revocation drill, Access requests with two approvals, AI proxy tokens, Secrets, Drift, Canaries, Webhooks, Audit log, Billing plan table, and the pricing page. Save them as PNGs in `G:\AegisLease\browser-test\screenshots\docs\` with names like `console-leases.png`. No real personal data in them.

## Report

Write `G:\AegisLease\browser-test\screenshots\REPORT.md`. Put one entry per finding, most serious first:

```
### <short title>
- Severity: critical | high | medium | low | polish
- Area: <feature>, Plan: <plan>, Role: <role>, Width: <desktop|tablet|phone>
- Steps: 1. … 2. … 3. …
- Expected: …
- Actual: …
- Evidence: screenshots\<file>.png, plus any console or API error text
```

Severity guide: **critical** is data exposed across workspaces or roles, or a security control that doesn't hold. **High** is a feature that doesn't work or a plan limit that can be bypassed. **Medium** is wrong behaviour with a workaround. **Low** and **polish** are wording, layout and small annoyances.

End the report with a short list of what you tested that worked, so coverage is visible. When you're done, tell the user the report is ready. For a retest round, re-run only the listed findings and mark each one fixed or still failing.
