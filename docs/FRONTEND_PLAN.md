# AegisLease console: frontend plan

Design reference: the round 7 console preview (kept locally, not committed).
Each phase ends in a working app that can ship; nothing waits on the phase after it.

## Principles we hold to in every phase

- **One screen answers one question.** The Overview answers "what has access right now, and does anything need me?" Everything else lives one click away.
- **Color carries meaning.** Brand blue means interactive, amber means time running out, red means danger, and each environment has its own hue. Nothing is colored for decoration.
- **Every action is reversible or confirmed.** Destructive actions show their blast radius before they run.
- **Keyboard first.** ⌘K reaches every page and action; `[` toggles the sidebar; Esc closes any overlay.
- **No WebGL or shaders in the console.** People use it during incidents and over remote desktops, so speed and clarity come first. Shaders stay an option for the marketing site.

## Stack

| Concern | Choice | Why |
|---|---|---|
| Framework | Next.js 16 + React 19 (from 14 + 18) | Next 14 is past end of support ([endoflife.date](https://endoflife.date/nextjs)); HeroUI v3 needs React 19 |
| Styling | Tailwind CSS 4 (from 3.4) | Required by HeroUI v3; CSS-variable tokens make theming simple |
| Components | [HeroUI v3](https://heroui.com/en/docs/react/releases/v3-0-0) | Built on React Aria (keyboard, focus, screen readers); drawer, menu with submenus, table with resizable columns, toast, meter; CSS animations |
| Command palette | `cmdk` | Small, unstyled, fast fuzzy search (HeroUI's palette is in the paid Pro tier) |
| Data | TanStack Query | Caching, background refresh, and instant (optimistic) Approve/Revoke; replaces hand-written fetch effects |
| Motion | HeroUI's CSS transitions + Motion (already installed as `framer-motion`) for layout moves | Light runtime, respects reduced motion |
| Charts | Hand-drawn SVG for micro charts (lease horizon, sparklines); Recharts only if a full chart is needed | Micro charts stay tiny and on-brand |
| Type | Instrument Sans + Geist Mono in the console (from Geist, 17 Dec 2026); marketing keeps Plus Jakarta Sans and Instrument Serif | Instrument Sans pairs with the marketing Instrument Serif and reads clearly at 13 px; the mono is for IDs. One line to switch |
| Colors | Tokens taken from the Minute Key mark: teal `#39e2d7` → blue `#248ce7` → indigo `#4850d4`, amber `#faac47` | The logo becomes the palette; see round 7 |

## Phase 0: Foundations (no visible change) · ✅ done 10 Dec 2026

1. ✅ Playwright visual suite (`apps/web/tests/visual`, `npm run test:visual`): 10 public pages, console Overview and Leases with a mocked API and a fixed clock, mobile sign-in, and the design kit. Baselines were recorded on Next 14 before any upgrade.
2. ✅ Next 14.2 → 16.5 (Turbopack) and React 18 → 19.3. No code changes were needed; typecheck is clean.
3. ✅ Tailwind 3.4 → 4.3 with `@tailwindcss/upgrade`. Two compatibility fixes keep pixels identical: Tailwind 3 line heights in `globals.css`, and `sm:leading-*` added where Tailwind 3 used to reset the line height (`scripts/tw3-responsive-leading.mjs`).
4. ✅ HeroUI 3.2 imported per component (`src/styles/heroui.css`), so the CSS dropped from 536 KB to 346 KB. Console tokens are in `src/styles/console-theme.css`. Geist and Geist Mono load through `next/font` without preloading. TanStack Query and cmdk are installed.
5. ✅ Kill switch mark: the Minute Key broken in two (`src/components/brand/kill-switch-mark.tsx`). The halves part further on hover or focus.
6. ✅ `/dev/kit` design-kit page, shown only in builds with `NEXT_PUBLIC_DEV_KIT=1`. A new CI job runs the visual suite.

**Result:** all 14 visual tests pass with no differences from the Next 14 baselines. Typecheck is clean across every workspace, and the production build succeeds.

## Phase 1: Console shell · ✅ done 10 Dec 2026

1. ✅ Each section has its own URL under one shared layout: `/dashboard` for the Overview and `/dashboard/<section>` for the rest (`leases`, `access-requests`, `ai-proxy`, `secrets`, `drift`, `canaries`, `webhooks`, `audit`, `team`, `security`, `billing`). We kept `/dashboard` because emails, the billing return URL and the docs already link to it. Old `?tab=` links, including `?tab=billing&upgrade=…`, redirect and keep their other parameters.
2. ✅ Sidebar (`src/components/console/sidebar.tsx`): nested groups, collapse to the icon rail with hover menus, drag to resize (200–340 px, snaps to the rail under 140 px), width remembered, `[` shortcut. On phones it slides in over the page.
3. ✅ Top bar: project switcher, environment switch (only on sections that use it; its own row on phones), ⌘K search, Inbox with count, and the kill switch with the broken-key mark.
4. ✅ Inbox drawer (canary trips, access requests with Approve/Deny, unconfirmed revocations), HeroUI toasts, and the ⌘K palette with page keywords and the main actions. The kill switch confirm shows what it revokes by environment and needs the project name typed.
5. ✅ The existing section screens render inside the new shell unchanged.
6. ✅ Sign-in and sign-up on phones get a short hero: the brand glow and a demo lease that counts down, ends and is confirmed revoked. It is static when reduced motion is on.

**Result:** `tests/visual/console.spec.ts` covers legacy redirects, sidebar groups, resize and collapse, the Inbox approve flow, the kill switch confirm, ⌘K and the environment memory. Screenshot baselines for the console and mobile sign-in were updated on purpose.

## Phase 2: Overview dashboard · ✅ done 10 Dec 2026

1. ✅ Database strip for the selected environment (each tab shows live leases and when the next one ends), the selected database's live leases, countdowns, and the lease horizon: every lease's time left drawn on one shared square-root timeline, so a 2-minute and a 4-hour lease are both readable.
2. ✅ One banner for the most urgent item (a canary trip, otherwise an unconfirmed revocation), with the rest in the Inbox. Empty, loading and error states.
3. ✅ **API:** the lease list already carried `databaseTarget`; it now also returns `serverTime`.
4. ✅ Leases refresh every 15 s. Countdowns run on the server's clock (`src/lib/server-clock.ts`), so a skewed laptop clock can't make access look ended.

**Result:** `console.spec.ts` covers the strip, the shared timeline order, revoking from the Overview and the banner.

## Phase 3: Daily actions without leaving the Overview · ✅ done 11 Dec 2026

1. ✅ **Request access:** a dialog (database, access, length, reason) opened from ⌘K, from the Overview for non-admins, and from the issue dialog when policy blocks a choice ("Request it instead"). Typing "read-only prod replica 30m" in ⌘K reads the access, environment, database and length and opens it pre-filled (`components/console/access/intent.ts`).
2. ✅ **Inbox:** approve for the requested time or less, or deny; the requester collects the approved credential once from their own Inbox. **API:** `GET /api/projects/:projectId/inbox` returns canary trips, pending requests (with `reviewable`), credentials waiting to be collected, unconfirmed revocations, webhooks that used every retry, proxy leases at 90% of a limit, and secret drift in one call. Reviews take `approvedTtlSeconds`; a lock stops two concurrent approvals from issuing two leases; claims are recorded (`claimedAt`).
3. ✅ **Row actions:** extend and revoke (Phase 2), plus retry for unconfirmed revocations from the Inbox. Copying a connection string later isn't possible by design: credentials are shown once and never stored.
4. ✅ **Kill switch:** `GET /api/projects/:projectId/kill-switch/preview` is a dry run by environment, kind and holder; the dialog shows it, lists who loses access, and tells members who can't run it.

**Result:** `apps/api/test/phase3-daily-actions.test.ts` (CI) covers shorter approvals, concurrent approvals, the Inbox sources and the preview. `console.spec.ts` covers the ⌘K request, approving for less time, collecting a credential and the kill switch preview.

## Phase 4: Move the remaining sections onto the new design

Move them one at a time, most-used first:

1. ✅ Database leases and targets (10 Dec 2026): one ledger across environments with live/ended, environment, database and text filters; a Databases tab with register, environment assignment, admin password rotation and approved existing roles; an issue dialog that shows the credential once. The old `LeasesAndTargetsView` is deleted.
2. ✅ Access requests (11 Dec 2026): one table with Waiting / Approved / Denied / All and "only mine"; admins approve inline for the requested time or less; requesters collect approved credentials from the row; each row shows who decided, any note, and whether the credential was collected. The old `JitBreakGlassView` is deleted.
3. ✅ AI proxy and MCP (11 Dec 2026): tabs for live proxy tokens (requests and estimated spend against their limits, time left, revoke), agents (live tokens, requests used, revoke), and connecting an agent (local and hosted MCP config, the tool list). A create dialog picks the vault key from a list, the key header, allowed methods and paths, limits, agent and length, and shows the token once. **API:** revoking an agent identity now also revokes its live leases (it used to leave them running), and the usage report carries estimated spend per lease. The old `AiProxyAndAgentsView` is deleted.
4. ✅ Secrets explorer (12 Dec 2026): one table per environment with search across keys, folders and tags, and a folder filter. Values are fetched only to reveal or copy them (both audited) and hide again after 30 seconds. Each row opens its history, where any version can be revealed or made current again. New values keep the secret's folder and tags. Import checks every key before upload and says how many are new; export downloads a `.env` or JSON file; production deletes need the key typed. A second tab lists your personal overrides. Admins set the longest access per environment, and owners rotate the workspace key. Readers see names and history only. **Fixes along the way:** the old view showed only the first 50 secrets, never listed overrides, downloaded the API's JSON wrapper instead of the `.env`, and deleted without asking. **API:** exports are now audited as `SECRETS_EXPORTED`, like reveals. The old `VaultExplorerView` is deleted.
5. ✅ Drift matrix (12 Dec 2026): one sentence says how many keys are missing and where, then a table of keys against Production, Staging and Development that starts on the keys with gaps. A missing cell adds the key in that environment, with the key filled in, for people allowed to write there; a present cell shows its version and last change and opens the key on the Secrets page (`?q=`). The page states that version numbers count each environment's own changes and aren't comparable. **API:** each cell now carries `updatedAt`. The old `DriftMatrixView` and `vault-views.tsx` are deleted.
6. ✅ Canary keys (13 Dec 2026): one table across environments, with open trips first. Each row shows the address of the last trip, whether it only alerts or also runs the kill switch, and a list of recent trips (address, method, user agent). Admins mark a trip handled from the row or the Inbox, which clears it until the next trip, and can remove a canary. The plant dialog picks the environment and a key name (with suggestions), refuses names already in use, and shows how many leases the kill switch would end right now. It is off by default, because one careless test would revoke everyone. After planting, the dialog warns that calling the URL yourself is a real trip. **API fixes:** planting over an existing key used to replace that real secret with the trap URL; it now answers 409 `SECRET_EXISTS`. The list no longer returns each canary's `tokenHash`. **API additions:** `POST /api/canaries/:id/acknowledge`, `DELETE /api/canaries/:id` (deletes the decoy only while it still holds the trap URL) and `GET /api/canaries/:id/trips`, audited as `CANARY_ACKNOWLEDGED` and `CANARY_REMOVED`. The page says plainly that trap URLs contain `/api/canary/`. The old `CanariesAndTrapsView` is deleted.
7. ✅ Webhooks (14 Dec 2026): one table with each endpoint's host, events, last answer and whether it is paused. Admins send a signed test and see the answer at once, pause and resume, edit the events and note, give a webhook a new signing secret, and delete it. Each row opens its delivery log: event, result (delivered, retrying with attempt n of 5, or gave up), the signed body, and Retry for deliveries that used every attempt. The add dialog lists only events AegisLease sends, each with a plain description, shows the signing secret once with a Node.js check, and explains when the server hasn't approved the address. **API fixes:** webhooks could subscribe to any audit action, most of which are never sent, so they saved fine and never fired; the API now accepts only the 7 events it sends. Deleting a webhook wasn't audited. **API additions:** `PATCH` (events, note, pause), `rotate-secret`, `test` and `deliveries/:id/retry`, audited as `WEBHOOK_ENDPOINT_UPDATED`, `WEBHOOK_ENDPOINT_DELETED` and `WEBHOOK_SECRET_ROTATED`. Failed tests stay out of the Inbox. The old `SignedWebhooksView` and `defense-views.tsx` are deleted.
8. ✅ Audit log (15 Dec 2026): each entry reads as a sentence ("Revealed STRIPE_SECRET_KEY in prod (v7)") with who did it, when, and the project; reveals and exports are marked Plaintext, and canary trips, kill switch runs and token reuse are red. Filters: whole workspace or the current project, kind of event, who, and 24 h / 7 days / 30 days / all, with older entries loaded on demand. Each row opens its sequence, hashes, target and the recorded details. New entries arrive live; the stream now sends the session in a header instead of the URL, where it ended up in logs. "Verify the chain" reports in plain words where a break is and what it means. Export to JSON lines or CEF follows the time range. Admins set retention from a list, with a confirm when shortening it. **API fixes:** retention pruning made every pruned workspace fail verification, since the chain still had to start at the genesis hash; pruning now removes only the oldest part, logs itself as `AUDIT_PRUNED`, and keeps the last removed hash as the anchor. The JSON lines export left out `organizationId` and `projectId`, so nobody else could recompute the hashes. **API additions:** list filters (`action`, `actor`, `targetId`, `from`, `to`, `beforeSequence`), and the list now returns the retention setting. The old `AuditAndSiemView` is deleted.
9. ✅ Team and tokens (16 Dec 2026): tabs for members, CLI tokens and service tokens (`?view=`). Members show role (changeable only for people ranked below you, as the API enforces), join date and unverified email; making someone an owner asks first; removing explains that their CLI tokens go with them but held leases don't. Pending invites can be sent again or cancelled, and the invite dialog explains each role and gives a link to share. Anyone can paste an invite link to join another workspace. CLI tokens show owner (admins see all), last use and expiry, with a 30/90/180/365-day choice and the `aegislease login` command shown once. Service tokens list the current project's tokens across environments, with what they read, who created them, last use, and revoked or expired ones on request; the create dialog picks the environment (production for admins only) and shows the CI command once. The page no longer depends on the environment switch. Selects now show just the choice when closed, not its description. **API fixes:** developers could create service tokens for staging and development but not revoke them, so a leaked one needed an admin; they can now revoke the non-production tokens they created. Revoking an already revoked token audited it again; it now answers 409. Revoked tokens were logged without their name. **API addition:** the service token list includes who created each token. The old `TeamAndTokensView` is deleted.
10. ✅ Sign-in & SSO (16 Dec 2026): "Your sign-in" and "Workspace" sections. Two-factor setup shows a QR code (the old view showed only the raw key) plus the key in groups of four, then the 8 recovery codes once with copy and download. The page says how many recovery codes are left, warns at two, and makes new ones with a current code. Turning two-factor off accepts an authenticator code, a recovery code or the password. Sessions read "Chrome on macOS", mark this browser, and offer signing out one session, the others, or everywhere. Workspace SAML and SCIM are held on the server (setup answers 503 outside tests), so the page says so plainly instead of showing forms that fail, while still showing and removing a saved SAML setup and revoking leftover SCIM tokens. **API fixes:** signing a session out left its access token working for up to 15 minutes; access tokens now carry their session, and a signed-out session is refused on its next request (sign-out-everywhere also covers recently rotated sessions). Turning two-factor off required the password, which SSO accounts don't have. **API additions:** the session list marks the current one, `revoke-all` takes `exceptCurrent`, `POST /api/auth/2fa/recovery-codes` (audited as `TWO_FACTOR_RECOVERY_CODES_RESET`), and `/api/auth/me` returns `recoveryCodesLeft`. The old `SecurityAndSsoView` is deleted.
11. ✅ Billing (17 Dec 2026): current plan with status, price, renewal date and a test-payments note; a past-due payment explains that the plan stays on while the card is retried. Seats, projects and databases show use against the plan's limit and say plainly when one is full or over. A plan table built from the same quotas the API enforces compares the four plans by month or year (each paid plan shows the yearly total and what it saves), keeps the feature names pinned while it scrolls on a phone, and highlights a plan passed in `?upgrade=`. SAML and SCIM show as paused. Manage billing opens the Dodo portal. **API fix:** a paying workspace could start a second checkout; Dodo would charge for both subscriptions while the webhook kept only one. Checkout now answers 409 `SUBSCRIPTION_EXISTS` while a paid subscription is active or past due, and the page sends plan changes and cancellation to Manage billing. Checkout returns to `/dashboard/billing?checkout=return`, which shows a note until the payment is confirmed. The old `BillingAndQuotasView` and `governance-views.tsx` are deleted, and with them the last use of `SectionPage`.

Each one swaps the old components for HeroUI plus our tokens and deletes the old code.

## Phase 5 — Access workflows (complete)

The full list of gaps and opportunities, with status, is in [FEATURE_GAPS.md](FEATURE_GAPS.md).

- ✅ **Revocation receipts** (18 Dec 2026): ended database leases get a Receipt button. The dialog checks the signature, shows what the database confirmed (sessions ended, nothing left, which server), the audit entry it is chained to, a download, and a Node.js snippet to check it offline. Revocations still unconfirmed after 10 minutes turn critical in the Inbox and email admins.
- ✅ **Revocation drills** (19 Dec 2026): a Revocation drill column on Databases (Passed, Failed, Scheduled or Off) opens a dialog with the five steps, which tick off in turn while a drill runs, the result with its receipt, the schedule, the option to pause leases after a failure, and earlier runs.

- ✅ **Lease horizon** shows expiry on each database. The Inbox warns when the viewer’s leases and proxy tokens have five minutes left and offers extensions for eligible PostgreSQL leases.
- ✅ **Blast-radius previews** show affected access before revocation and the project kill switch. Lifecycle confirmations name the object and report blockers.
- ✅ **Database access history** shows a 24-hour strip using lease timestamps and any recorded cleanup confirmation. Focus, hover or tap to see the holder and times.
- ✅ **Spend forecast for AI agents** uses recent settled spend samples and displays an estimated cap time when the observations support it.
- ✅ **Slack and Teams review links** open the signed-in console with normal server-side approval rules.

The AI proxy token row shows the refusal count and last policy rule. More than 20 refusals on one token in ten minutes raises an Inbox warning.

The AI proxy token row warns when an upstream echoed its credential. The issue dialog accepts blocked path prefixes for token-issuing endpoints.

The issue dialog takes optional labels, one `key=value` per line. The token table shows labels by the holder and filters the loaded live tokens by a case-insensitive match anywhere in the label.

In **Connect an agent**, the **Standard** and **Read-only** choices switch both the stdio config and hosted request example. The tool table marks availability in both modes, standard only, or with the local database-password opt-in.

On **Access requests**, the **Emergency approvers** dialog lets owners change the project policy and admins view it. The request table and Inbox use server-supplied eligibility for approval and denial. Approved rows identify decisions made by a named approver.

When two approvals are required, the request table and Inbox show progress and the first reviewer. The first approval confirmation tells the reviewer that one more is needed.

Access request webhook notices link to an authenticated review screen scoped to the request. Sign-in preserves the request ID and closed requests display their decision.

## Phase 6 — Quality and finish (complete for the agreed scope)

- ✅ **Visual pass (raised 14 Dec, done 17 Dec 2026):** applied to every page at once.
  - **Type:** Instrument Sans replaces Geist (compared with Inter, IBM Plex Sans and Hanken Grotesk on the Team page). It is the sans companion of Instrument Serif, the marketing display face. Geist Mono stays for IDs. Switching back is one line in `console-theme.css`.
  - **Layout:** the page sits in an inset, rounded panel beside a flush sidebar, and the panel scrolls, so the top bar stays inside it.
  - **Sidebar:** flat items under small group headings instead of collapsible nested groups; the highlight slides to the current page; counts and the red dot are quieter. The workspace switcher shows the workspace logo (or initials on a brand gradient), plan and role, and links to workspace settings. The account card shows the profile picture. Collapse moved to the top bar; `[` still works, and the width animates.
  - **Top bar:** sidebar toggle, project switcher with a tile, a drawn slash, the page name, the environment switch, a wider search, an icon Inbox with a badge, and the kill switch.
  - **Surfaces:** four neutral depths (canvas, page, card, menu), stronger borders, a lit top edge and a soft shadow on cards (`.console-card`), darker table header bands, brighter muted text for contrast. Buttons are squarer, primary has a lit edge and a darker blue so white labels pass contrast, secondary is neutral instead of blue-on-blue. One `Tag` component replaces the ad-hoc badges, which fixes the oversized Active/Free badge on Billing.
  - **Motion:** sliding highlights in the sidebar and every segmented control, popover entrance, shimmering skeletons, a softer page entrance; all off with reduced motion.
  - **Workspace page** (`/dashboard/workspace`): rename, logo, and the workspace ID and slug to copy. Logos and profile pictures go through a crop editor (react-easy-crop: drag, zoom, rotate; logos can zoom out so a wordmark sits on a transparent square). Profile pictures are on the Sign-in page and in the members list. **API:** `GET`/`PATCH /api/orgs/:orgId`, `GET`/`PUT`/`DELETE /api/orgs/:orgId/logo`, `GET /api/users/:userId/avatar`, `PUT`/`DELETE /api/auth/me/avatar`; images are stored privately in S3 (`AEGIS_S3_*`, R2 and MinIO work too) and re-encoded with sharp. Google, GitHub and Microsoft sign-ins copy the provider's picture into our storage in the background, so the console never loads images from them. See `apps/api/src/modules/media/images.ts` for the upload defences.
  - Fixed on the way: the lease timeline labels overlapped on phones.
  - Follow-up (18 Dec): on the collapsed rail, counts became a small dot on the icon's corner (the tooltip gives the number); number badges are centred; segmented switches got a recessed track, a lit sliding pill and aligned environment dots; the empty corner of the Billing plan table now holds the period switch and the yearly saving; usage bars and prices animate in.
- ✅ **Accessibility** includes Playwright axe checks for sign-in, overview, secrets, leases, requests, audit and settings. Keyboard coverage includes focus containment and return, Escape and the mobile drawer. Run `npm run check:contrast -w @aegislease/web` to check console token pairs.
- ✅ **Responsive layouts** use the existing drawer in `sidebar.tsx`. Database leases, proxy tokens and access requests become cards on phones, and on tablets the lease ledger moves the database name under the holder, so row actions stay on screen. Every console page was checked at 390, 820, 1024 and 1280 px wide: none scrolls sideways. Only the Billing plan comparison scrolls inside its card on phones, with the feature names pinned.
- ✅ **Performance budget** covers each page's initial JavaScript. After building, run `npm run check:bundle -w @aegislease/web`. CI runs it, and the contrast check, after every production build.
- ✅ **Error pages:** a 404 page, an error page for the public site, a last-resort page if the root layout fails, and a console error that keeps the sidebar and top bar so other pages still work. Each shows only the error reference, never the message.
- **Dropped intentionally** — the light theme and animated loading logo are outside the agreed console design.

## Open decisions

1. How strong should the color be? Round 7 uses the logo colors for interactive and selected states only.

Settled: Instrument Sans for the console (visual pass, replacing Geist from Phase 0), and `/dashboard/...` URLs (Phase 1).
