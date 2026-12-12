import React from "react";
import type { Metadata } from "next";
import { Navbar } from "@/components/navbar";
import { SiteFooter } from "@/components/site-footer";

export const metadata: Metadata = {
  title: "Terms of Service | AegisLease",
  description:
    "Terms of Service governing use of the AegisLease secret vault, dynamic database broker, API proxy, and SaaS workspaces.",
};

export default function TermsPage() {
  return (
    <div className="film-grain min-h-screen bg-canvas">
      <Navbar />

      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 sm:py-24">
        <div className="font-mono text-xs text-neutral-500">
          EFFECTIVE DECEMBER 1, 2026
        </div>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Terms of Service
        </h1>

        <div className="specular-card mt-8 space-y-6 rounded-2xl border border-white/10 bg-[#07070a] p-6 text-xs leading-relaxed text-neutral-300 sm:p-8 sm:text-sm sm:leading-5">
          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">
              1. Scope of Service
            </h2>
            <p className="text-neutral-400">
              AegisLease provides multi-tenant secret envelope storage, dynamic
              database credential leasing, policy-enforced API proxy gateways,
              and tamper-evident audit logging (&quot;Services&quot;). By creating a
              workspace or executing the AegisLease CLI/SDK, you agree to these
              Terms on behalf of yourself and your organization.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">
              2. Account Security &amp; Key Custody
            </h2>
            <p className="text-neutral-400">
              You are responsible for safeguarding account credentials, TOTP
              recovery codes, CLI Personal Access Tokens, and CI/CD Service
              Tokens. In self-hosted or BYO-KMS deployments, loss of your root
              Master Key Encryption Key renders encrypted envelopes
              mathematically unrecoverable by design.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">
              3. Acceptable Use
            </h2>
            <p className="text-neutral-400">
              You may not use AegisLease to store or transmit unlawful material,
              conduct unauthorized network probing, bypass rate limits, or abuse
              the public PostgreSQL sandbox. Public sandbox roles are strictly
              ephemeral and rate-limited per IP.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">
              4. Subscriptions, Merchant of Record &amp; Cancellation
            </h2>
            <p className="text-neutral-400">
              Paid workspace plans (Ward, Shield, Citadel) are billed in advance
              on a monthly or annual cycle through our authorized Merchant of
              Record, Dodo Payments, which handles global tax compliance and
              invoicing. You may cancel or modify your plan at any time through
              the Workspace Billing portal; cancellations take effect at the end
              of the current paid billing period.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">
              5. Availability &amp; Limitation of Liability
            </h2>
            <p className="text-neutral-400">
              To the maximum extent permitted by applicable law, the Services
              are provided &quot;as is&quot; and AegisLease&apos;s aggregate liability
              arising out of or related to these Terms shall not exceed the
              total fees paid by your workspace in the twelve (12) months
              preceding the claim.
            </p>
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
