# Release readiness plan

Decided December 2026. The work between "features complete" and launch, who does it, and in what order. Launch steps that wait on the domain, AWS and third-party accounts are in [LAUNCH_CHECKLIST.md](../LAUNCH_CHECKLIST.md) and are paused until the owner is ready.

## Who does what

| Who | Tool and settings | Does | Doesn't |
|---|---|---|---|
| **Kiro** | Kiro, Claude Opus 5.5, highest reasoning effort | Code-level work: wiring, plan gates, isolation, the security audit, failure scenarios, scaling review, pricing review, every fix, the final readiness report | Browser clicking at scale |
| **ChatGPT** | A model with browser and terminal access, **high** reasoning for the full pass, **medium** for retests | Hands-on testing in a real browser on a local stack, product screenshots for the docs, retests | Editing code, committing or pushing |

Why: ChatGPT drives a browser directly, so it tests the product the way customers use it. Kiro would need Playwright scripts and screenshots for the same coverage. Kiro's strength here is reading and tracing code, which is where security and wiring problems are found.

## Order

| # | Step | Who | Runs alongside |
|---|---|---|---|
| 1 | Feature inventory and wiring: every feature mapped to its console screen, API route, plan, docs and pricing row; fix anything missing or miswired | Kiro | ChatGPT's setup and first pass |
| 2 | Plan limits and workspace isolation: every gate against `PLANS.md`, bypasses (races, direct API calls, downgrades, service tokens, MCP), cross-workspace access | Kiro | ChatGPT testing |
| 3 | Security audit from an attacker's point of view, split by attack surface, each finding verified independently before it's fixed, a test with every fix | Kiro (security audit agents) | ChatGPT testing |
| 4 | Failure scenarios: Redis or database loss mid-lease, offline connector, duplicate or out-of-order billing events, unconfirmed revocations, clock drift, large exports, partial deletes | Kiro | ChatGPT testing |
| 5 | Auto-scaling review: several API replicas, duplicate background work, long-polls and the live stream across replicas, in-memory state, migrations during deploys, database connection limits | Kiro | ChatGPT testing |
| 6 | Pricing review against competitors and running costs; recommendation only, the owner decides | Kiro | — |
| 7 | Browser testing on `main`, findings in `REPORT.md` ([prompt](browser-test-prompt.md)) | ChatGPT | Steps 1–5 |
| 8 | Fix ChatGPT's findings in batches | Kiro | ChatGPT continues |
| 9 | Product screenshots for the docs, placed by Kiro in the README and guides | ChatGPT, then Kiro | After the UI fixes settle |
| 10 | Retest of every fixed finding | ChatGPT (medium effort) | — |
| 11 | Production readiness report: verdict, what was fixed, known limits, what still waits on the launch checklist | Kiro | — |

## Working rules

- **Separate copies.** ChatGPT works in its own git worktree, `G:\AegisLease\browser-test`, on `main`. Kiro works in `G:\AegisLease\audit-review`. Neither touches the other's working tree.
- **ChatGPT reports, Kiro fixes.** This avoids two agents editing the same files during the audit.
- **Fixes land through pull requests** with green CI, as before. The owner approves each merge.
- **Retests run on the merged `main`.** Kiro says which findings each merge fixes, and ChatGPT pulls `main` and retests those.
- **Integration tests stay in CI.** Kiro doesn't start databases locally. ChatGPT's local stack is for browser testing only.
- **Severity:** critical is cross-workspace or cross-role exposure, or a security control that doesn't hold. High is a broken feature or a bypassable plan limit. Medium has a workaround. Low and polish are wording and layout.

## Status

| Step | Status |
|---|---|
| 1–6 | Not started |
| 7 | Prompt ready: [browser-test-prompt.md](browser-test-prompt.md) |
| 8–11 | Not started |
