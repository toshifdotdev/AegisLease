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
