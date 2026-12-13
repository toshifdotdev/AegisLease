import React from "react";
import type { Metadata } from "next";
import { Navbar } from "@/components/navbar";
import { SiteFooter } from "@/components/site-footer";

export const metadata: Metadata = {
  title: "Privacy Policy | AegisLease",
  description:
    "How AegisLease protects customer metadata, enforces per-tenant AES-256-GCM encryption, and handles authentication and billing data.",
};

export default function PrivacyPolicyPage() {
  return (
    <div className="public-site policies min-h-screen bg-canvas">
      <Navbar />

      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-16">
        <div className="font-mono text-[11px] tracking-wider text-neutral-400">
          LAST UPDATED DECEMBER 1, 2026
        </div>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-5xl">
          Privacy Policy
        </h1>

        <div className="mt-9 border-t border-line">
          <section className="space-y-3 border-b border-line py-7 text-[15px] leading-7">
            <h2 className="text-lg font-semibold tracking-tight text-white">
              1. Cryptographic Envelope Isolation
            </h2>
            <p className="text-neutral-400">
              Secret values, database target DSNs, and webhook signing keys are
              never stored in plaintext. Every secret version is encrypted with
              a unique 256-bit Data Encryption Key (DEK) wrapped by your
              organization&apos;s Tenant Key Encryption Key (AES-256-GCM). One-time
              burn links reside solely in volatile Redis RAM and are destroyed
              atomically upon retrieval via <code className="font-mono">GETDEL</code>.
            </p>
          </section>

          <section className="space-y-3 border-b border-line py-7 text-[15px] leading-7">
            <h2 className="text-lg font-semibold tracking-tight text-white">
              2. Account &amp; Telemetry Data Collected
            </h2>
            <p className="text-neutral-400">
              We collect only the minimum operational metadata required to run
              your workspace: account name, verified email address, hashed
              passwords or federated OAuth/SAML identifiers, session IP and
              user-agent strings (for your own active-session security view),
              and hash-chained audit metadata.
            </p>
          </section>

          <section className="space-y-3 border-b border-line py-7 text-[15px] leading-7">
            <h2 className="text-lg font-semibold tracking-tight text-white">
              3. Password Breach Screening (k-Anonymity)
            </h2>
            <p className="text-neutral-400">
              When screening passwords against known breach corpora, only the
              first 5 hexadecimal characters of the SHA-1 digest leave the
              server. Your plaintext password and full hash are never transmitted
              to any external service.
            </p>
          </section>

          <section className="space-y-3 border-b border-line py-7 text-[15px] leading-7">
            <h2 className="text-lg font-semibold tracking-tight text-white">
              4. Payment Processing
            </h2>
            <p className="text-neutral-400">
              Payment card details and tax invoices are processed directly by
              Dodo Payments as Merchant of Record. AegisLease stores only your
              workspace&apos;s customer and subscription identifiers, never raw
              card numbers or bank credentials.
            </p>
          </section>

          <section className="space-y-3 border-b border-line py-7 text-[15px] leading-7">
            <h2 className="text-lg font-semibold tracking-tight text-white">
              5. Data Retention &amp; Deletion
            </h2>
            <p className="text-neutral-400">
              Workspace administrators control audit log retention windows (from
              7 days up to 10 years) directly inside the console. Deleting a
              secret, project, or workspace permanently purges all associated
              ciphertexts and DEK envelopes.
            </p>
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
