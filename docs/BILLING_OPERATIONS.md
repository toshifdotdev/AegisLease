# Billing operations: refunds, cancellations and disputes

Dodo Payments is the merchant of record. AegisLease never refunds a customer directly: it asks Dodo, and Dodo pays the refund from our Dodo balance. The published policy is `/refund` (`apps/web/src/app/refund/page.tsx`); the rules in code are in `apps/api/src/modules/billing/refund-policy.ts`, and the guarantee length is `REFUND_GUARANTEE_DAYS` in `packages/shared`.

## The policy in short

- **7-day money-back guarantee** on the customer's first payment, once per customer (same Dodo customer or same workspace owner). It returns everything paid in those 7 days and cancels the subscription at once.
- **Goodwill refunds** after that, for our errors, outages or double charges. They don't cancel the subscription unless asked.
- **Dodo's limit:** no refund is possible more than 30 days after a payment.

## Running a refund

The command is in the API image. In production, through ECS Exec on an API task:

```bash
node apps/api/dist/src/modules/billing/refund-cli.js check <workspace-id-or-slug>
node apps/api/dist/src/modules/billing/refund-cli.js issue <workspace> --reason "Not a fit"            # shows the plan
node apps/api/dist/src/modules/billing/refund-cli.js issue <workspace> --reason "Not a fit" --yes      # does it
node apps/api/dist/src/modules/billing/refund-cli.js issue <workspace> --goodwill --reason "Double charge" [--payment pay_...] [--cancel] --yes
node apps/api/dist/src/modules/billing/refund-cli.js list
```

Locally: `npm run refund --workspace=@aegislease/api -- check <workspace>`.

`issue` does this, in order:

1. Checks the payments in Dodo and the earlier refunds for this customer.
2. For the guarantee (or `--cancel`), cancels the subscription in Dodo and moves the workspace to Spark. If Dodo refuses the cancellation, it stops and nothing is refunded, so the customer can't be charged again while a refund is open.
3. Records one refund per payment and asks Dodo for it.
4. Emails the workspace owners that the refund was requested.

## When Dodo refuses a refund

Dodo pays refunds from the balance, and a refund fails while the balance can't cover it. Early on this is normal: a first payment adds less to the balance than its full refund takes back, because tax and fees come off first, and payouts empty the balance on schedule.

AegisLease keeps the refund open as `RETRYING` and tries again after 1, 3 and 6 hours, then every 12 hours, from the reaper sweep. It emails `AEGIS_OPERATOR_EMAIL`:

- the first time Dodo refuses it, with Dodo's error;
- 5 days before Dodo's 30-day window closes, if it still hasn't gone through;
- when the window has closed (`EXPIRED`). Then email `support@dodopayments.com` from the address registered with Dodo, quote the payment ID, and agree how the money is returned.

To avoid this, keep enough balance in Dodo to cover a refund of the largest plan (Citadel yearly, 2,388 USD) once payouts start, for example with a higher payout threshold.

Accepted refunds are `PENDING` until Dodo's `refund.succeeded` webhook arrives. They are also polled every 12 hours in case a webhook is missed. Refunds made directly in the Dodo dashboard are written to the workspace's audit log when their webhook arrives.

## Disputes

`dispute.*` webhooks are written to the workspace's audit log as `BILLING_DISPUTE_UPDATED`. An opened or lost dispute is emailed to `AEGIS_OPERATOR_EMAIL`. Answer disputes in the Dodo dashboard before their deadline. Dodo deducts the amount and a fee when a dispute opens, refunds Visa disputes up to 100 USD automatically, and can close an account whose refunds and chargebacks pass 0.5% of orders in a month.

## Dodo webhook events to enable

`subscription.*`, `dunning.recovered`, `refund.succeeded`, `refund.failed` and `dispute.*`, all to `https://api.aegislease.com/api/webhooks/dodo`.
