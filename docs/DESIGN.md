# AegisLease frontend design review

## Priorities

1. **Make the first screen explain the product.** Four competing actions, a long technical paragraph and a dark cursor effect obscure the main use case. Lead with temporary database access, an illustrated Minute Key and a clear path into the real SQL sandbox. Keep the command examples, copy actions and signed-in routing. Make the key recognisable from favicon to social preview.
2. **Make operating context unmistakable.** At 820 px search squeezes the project and breadcrumb. At 390 px an active canary alert loses the affected key. Give that space back, distinguish the current section and selected controls, and strengthen the difference between data, filter controls and panels. Preserve density, row actions and the existing environment and danger colours.
3. **Make quiet and critical states distinct.** Empty tables resemble loading placeholders. Use small, purpose-specific illustrations, legible skeletons, a clear request summary and better separation of actions in drawers, credentials and dialogs. Keep the actual access decision, duration, one-time messages and role checks intact.
4. **Make it easier to enter a workspace.** Tie sign-in, invites, registration and recovery together. Put the form first on small screens, label invitations clearly and distinguish the two-factor challenge from a failed callback. Retain the Google, GitHub, Microsoft and SSO paths.
5. **Make purchase and reference pages easier to scan.** Bring the pricing period closer to the cards, differentiate the production tier and keep comparison labels visible. Improve mobile docs navigation and code samples. Use a common reading rhythm for security and legal material. Make burn link creation and opening share one visual language. Refine navigation, footer, launcher and keyboard focus throughout.

## Before

Visible Google Chrome on the production build at `9e47953`. The local walkthrough covers 15 public destinations including an invalid burn link and callback states, plus all 15 console sections as owner, admin, developer and reader in Kestrel Systems on Shield. Viewports were 1440 × 900, 820 × 1180 and 390 × 844. Synthetic fixtures from the visual suite supply review links, populated leases and modal examples. All captures are local in [screenshots/design/before](screenshots/design/before/).

| Area | Before |
| --- | --- |
| Home | [1440](screenshots/design/before/home-1440.png) · [390](screenshots/design/before/home-390.png) |
| SQL sandbox | [1440](screenshots/design/before/sandbox-1440.png) · [390](screenshots/design/before/sandbox-390.png) |
| Quick navigation | [1440](screenshots/design/before/launcher-1440.png) · [390](screenshots/design/before/launcher-390.png) |
| Footer | [1440](screenshots/design/before/footer-1440.png) · [390](screenshots/design/before/footer-390.png) |
| Pricing | [1440](screenshots/design/before/pricing-1440.png) · [390](screenshots/design/before/pricing-390.png) |
| Documentation | [1440](screenshots/design/before/docs-1440.png) · [390](screenshots/design/before/docs-390.png) |
| Security | [1440](screenshots/design/before/security-1440.png) · [390](screenshots/design/before/security-390.png) |
| Privacy | [1440](screenshots/design/before/privacy-1440.png) · [390](screenshots/design/before/privacy-390.png) |
| Terms | [1440](screenshots/design/before/terms-1440.png) · [390](screenshots/design/before/terms-390.png) |
| Burn | [1440](screenshots/design/before/burn-1440.png) · [390](screenshots/design/before/burn-390.png) |
| Burn recipient | [1440](screenshots/design/before/burn-demo-invalid-1440.png) · [390](screenshots/design/before/burn-demo-invalid-390.png) |
| Sign-in | [1440](screenshots/design/before/login-1440.png) · [390](screenshots/design/before/login-390.png) |
| Registration | [1440](screenshots/design/before/register-1440.png) · [390](screenshots/design/before/register-390.png) |
| Invitation | [1440](screenshots/design/before/invite-1440.png) · [390](screenshots/design/before/invite-390.png) |
| Two-factor | [1440](screenshots/design/before/two-factor-1440.png) · [390](screenshots/design/before/two-factor-390.png) |
| Recovery | [1440](screenshots/design/before/recovery-1440.png) · [390](screenshots/design/before/recovery-390.png) |
| Access review | [1440](screenshots/design/before/approve-link-1440.png) · [390](screenshots/design/before/approve-link-390.png) |
| Inbox | [1440](screenshots/design/before/dialog-inbox-1440.png) · [390](screenshots/design/before/dialog-inbox-390.png) |
| Switcher | [1440](screenshots/design/before/switcher-1440.png) · [390](screenshots/design/before/switcher-390.png) |
| Command menu | [1440](screenshots/design/before/command-1440.png) · [390](screenshots/design/before/command-390.png) |
| Credential setup | [1440](screenshots/design/before/dialog-issue-1440.png) · [390](screenshots/design/before/dialog-issue-390.png) |
| Proxy dialog | [1440](screenshots/design/before/dialog-proxy-1440.png) · [390](screenshots/design/before/dialog-proxy-390.png) |
| Overview | [1440](screenshots/design/before/owner-overview-1440.png) · [390](screenshots/design/before/owner-overview-390.png) |
| Leases | [1440](screenshots/design/before/owner-leases-1440.png) · [390](screenshots/design/before/owner-leases-390.png) |
| Access requests | [1440](screenshots/design/before/owner-access-requests-1440.png) · [390](screenshots/design/before/owner-access-requests-390.png) |
| Ai proxy | [1440](screenshots/design/before/owner-ai-proxy-1440.png) · [390](screenshots/design/before/owner-ai-proxy-390.png) |
| Secrets | [1440](screenshots/design/before/owner-secrets-1440.png) · [390](screenshots/design/before/owner-secrets-390.png) |
| Drift | [1440](screenshots/design/before/owner-drift-1440.png) · [390](screenshots/design/before/owner-drift-390.png) |
| Canaries | [1440](screenshots/design/before/owner-canaries-1440.png) · [390](screenshots/design/before/owner-canaries-390.png) |
| Webhooks | [1440](screenshots/design/before/owner-webhooks-1440.png) · [390](screenshots/design/before/owner-webhooks-390.png) |
| Audit | [1440](screenshots/design/before/owner-audit-1440.png) · [390](screenshots/design/before/owner-audit-390.png) |
| Workspace | [1440](screenshots/design/before/owner-workspace-1440.png) · [390](screenshots/design/before/owner-workspace-390.png) |
| Project | [1440](screenshots/design/before/owner-project-1440.png) · [390](screenshots/design/before/owner-project-390.png) |
| Team | [1440](screenshots/design/before/owner-team-1440.png) · [390](screenshots/design/before/owner-team-390.png) |
| Security | [1440](screenshots/design/before/owner-security-1440.png) · [390](screenshots/design/before/owner-security-390.png) |
| Account | [1440](screenshots/design/before/owner-account-1440.png) · [390](screenshots/design/before/owner-account-390.png) |
| Billing | [1440](screenshots/design/before/owner-billing-1440.png) · [390](screenshots/design/before/owner-billing-390.png) |

## Guardrails

- Preserve routes, requests, form fields, accessible names, permission checks and one-time disclosure. No policy changes. Reuse local fonts and the existing icon set. Prefer CSS and local SVG for illustration and motion, with a static reduced-motion treatment.
- Inspect the shared dialog, menu, drawer, skeleton and toast styles as well as individual dialogs. Keep confirmation requirements and the existing error screens.
- Build and check bundles before running Playwright. Review changed screenshots, refresh only intentional baselines and record them below.

## Design decisions and review evidence

- The final palette follows the original black and graphite theme. The desktop and tablet hero pairs the left-aligned headline with the silver Minute Key on the right. At 760 px and below the translucent key is centered behind the text. The key and its gold inset stay fixed. Only the lighting and dial details animate.
- The command examples, SQL engine, integrations, pricing and copy actions remain. A local sandbox run returned four synthetic rows from the preset read-only query. I checked the launcher, mobile menu, footer, monthly and annual switch, invite and plan registration states, password recovery, OIDC challenge and recovery code entry. I used a synthetic callback fragment and mocked burn payloads for the one-time screens.
- The 820 px console trades the search caption for room in the breadcrumb. The 390 px canary alert wraps the key. Proxy token header choices wrap, and a notification that intercepted Done on a phone now clears the credential footer. I repeated the Done click successfully at all three sizes. Table layouts, env colours, buttons by role and one-time copy warnings remain.
- The local [comparison gallery](screenshots/design/index.html) includes 327 matched captures. Use the area and viewport menus, then open either image for the native resolution. Additional screenshots document transitions, loading, one-time states and dialogs. The large review captures are separate from the versioned visual regression fixtures.
- Dialog review included the shared modal primitives and individual flows across leases, connectors, approval settings, tokens, agents, secrets, canaries, webhooks, retention, workspace and account lifecycle, image cropping and sign-in security. The console capture set includes 48 dialog examples each at desktop and phone widths, plus 15 at tablet width. The review link is a state of the existing access-requests route. Its copy and decision controls still use the caller's permissions.
- The existing Minute Key favicon reads clearly from 16 to 64 px and stays unchanged. The new 1200 × 630 [social image](apps/web/src/app/opengraph-image.png) was rendered locally. Pass the existing `APP_BASE_URL` to the web build for the deployed site's absolute preview URL. Its development default is `http://localhost:3000`.
- No library was added or removed. Inline SVG and CSS draw the stationary key and handle the light sweep. The text sampling and particle renderer were removed. Existing Framer Motion, Lucide and HeroUI primitives cover transitions and controls. No budget, API, CSP, dependency manifest or form field changed. No proposed design requires a new backend field.

## Final verification

The [combined homepage](screenshots/design/homepage-review/combined-review.html) uses a fixed key on both layouts. “Secrets that evaporate when the clock hits zero.” stays selectable. The italic word has no particles, glow or animation. The desktop key aligns to the top of its grid cell. The phone key has a viewport-based anchor independent of text height.

A [smooth pointer light](screenshots/design/pointer-light.webm) follows the mouse across the homepage intro and both sides of sign-in and registration. The authentication dial sits against smooth graphite shading. The repeated dots were removed from both the background and the pointer effect. Below 1024 px, the [original mobile glow and grid](screenshots/design/auth-mobile-glow.webm) sit behind the brand row. The forms keep their position and the small key stays removed. The background uses CSS alone and stays still with reduced motion. I checked 320, 390, 820 and 1440 px in visible Chrome. The mobile glow changed `public-login-mobile.png`.

| Visible Chrome | Before | Combined homepage | In motion | Recording |
| --- | --- | --- | --- | --- |
| 1440 px | [Original](screenshots/design/before/home-1440.png) | [Homepage](screenshots/design/after/home-1440.png) | [Frame](screenshots/design/after/motion-1440.png) | [WebM](screenshots/design/lease-motion.webm) |
| 820 px | [Original](screenshots/design/before/home-820.png) | [Homepage](screenshots/design/after/home-820.png) | [Frame](screenshots/design/after/motion-820.png) | [WebM](screenshots/design/lease-motion-820.webm) |
| 390 px | [Original](screenshots/design/before/home-390.png) | [Homepage](screenshots/design/after/home-390.png) | [Frame](screenshots/design/after/motion-390.png) | [WebM](screenshots/design/lease-motion-390.webm) |

At all three widths I checked the key and inset across initial load and refresh, reduced motion, overflow, and the signed-in and signed-out primary links. I opened the launcher and navigation, changed to the MCP command, followed Try live SQL and entered the console from a synthetic session. Two reduced-motion captures of the settled hero matched at each width. The local [concept comparison](screenshots/design/centered/side-by-side.html) preserves the earlier split layout.

| Check | Result |
| --- | --- |
| Production build | Passed. All 35 static outputs generated. |
| Bundle check | All routes passed without budget changes. Home uses 793,228 of 855,192 bytes. |
| Typecheck | Passed |
| Contrast | All 72 WCAG AA text pairs passed |
| Playwright | All 81 tests passed on the combined homepage build. |
| Chrome review | 327 before/after pairs and 95 additional after captures. The gallery was opened and tested at desktop, tablet and phone sizes. |

I ran `npx playwright test` in `apps/web` with one worker. I used `--update-snapshots` for the redesigned page tests only. I refreshed `public-home.png`, `public-login.png` and `public-register.png` for the new hero, artwork and smooth lighting. The changed baselines under `apps/web/tests/visual/__screenshots__` are

- `public-home.png`
- `public-login.png`
- `public-login-mobile.png`
- `public-register.png`
- `public-pricing.png`
- `public-docs.png`
- `public-security.png`
- `public-privacy.png`
- `public-terms.png`
- `public-burn.png`
- `console-overview.png`
- `console-leases.png`

The 404, forgot-password and component kit baselines stayed within the configured tolerance. No behaviour tests, test names or tolerances changed. The actual UI walkthrough used visible Google Chrome. The automated suite used the project's Playwright configuration with mocked responses. Sign-in callbacks, review decisions, one-time credentials and overlays were tested with local or synthetic data. No live identity provider, payment or email delivery was needed.
