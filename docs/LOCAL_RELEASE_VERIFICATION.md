# AegisLease local release verification

The items 1–3 checkpoint is `20f6c1a`. Its verified baseline was 157 tests across 26 files and seven migrations with zero schema drift. The new environments and legacy target cleanup are included. All rehearsals below use disposable databases and synthetic credentials.

## Item 4 — Billing lifecycle

Checkout now returns a controlled upstream error when the provider rejects the request. A subscription failure retains its plan, interval and paid-through date during dunning. A Dodo recovery notice has no product or period, so a matching notice can restore the status of an already-entitled subscription while paid grants still require an authoritative subscription event with a configured product. Prices, quotas and cancellation policy are unchanged.

Run `npm --workspace=@aegislease/api test -- test/billing.test.ts test/billing-order.test.ts` with disposable PostgreSQL and Redis after applying the seven migrations. The test run passed 11 tests across both files. It mocked the checkout provider, signed the synthetic webhook bodies, and verified checkout without immediate entitlement, renewal, failed payment and retry status, recovery, plan downgrade, cancellation, concurrent duplicate delivery, delayed delivery and equal-time cancellation. Assertions covered stored state, effective quotas and audit updates. `npm --workspace=@aegislease/api run typecheck` passed.

Dodo test-mode checkout and portal redirects, provider product-ID mapping, webhook delivery/retry timing, and the authoritative event accompanying recovery after cancellation still need provider verification. A raw payment-failure notification does not change subscription policy. The test covers the subscription hold event that moves an entitled workspace to `past_due`.
