import React from "react";
import type { Metadata } from "next";
import { LegalPage, List, Mail } from "@/components/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Subprocessors | AegisLease",
  description: "The service providers that process data for AegisLease, what they handle and where.",
};

const ROWS: Array<[string, string, string, string]> = [
  ["Amazon Web Services", "Hosting: the application, its PostgreSQL database, Redis, key management (KMS) and storage for logos and profile pictures", "Everything AegisLease stores. Secrets and database credentials are encrypted before they are stored", "European Union (Frankfurt)"],
  ["Resend", "Account and security email", "Your email address and name, and the content of the email", "United States"],
  ["Dodo Payments (Dodo Payments Inc., Dodope Payments Limited, Sarvapanchhi Technologies Private Limited)", "Merchant of record: checkout, subscriptions, invoices, tax and refunds", "Billing name, email, address and payment details. Dodo Payments holds the card details; we never see them", "United States, United Kingdom and India"],
  ["Google, GitHub and Microsoft", "Sign-in, only if you choose it", "Your name, email address and account identifier with that provider", "The provider's regions"],
  ["Have I Been Pwned", "Checking new passwords against known breaches", "The first 5 characters of the password's SHA-1 hash. Never the password or the full hash", "Global"],
];

export default function SubprocessorsPage() {
  return (
    <LegalPage
      title="Subprocessors"
      intro={<p>The providers below process personal data for us. We give 30 days&apos; notice by email to workspace owners before adding or replacing one, and you can object by writing to <Mail to={LEGAL.supportEmail} />.</p>}
      sections={[
        {
          heading: "Current subprocessors",
          body: (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-[13px]">
                <thead className="text-neutral-200">
                  <tr><th className="py-2 pr-4">Provider</th><th className="py-2 pr-4">What it does</th><th className="py-2 pr-4">Data it handles</th><th className="py-2">Where</th></tr>
                </thead>
                <tbody className="divide-y divide-white/10 align-top">
                  {ROWS.map(([name, what, data, where]) => (
                    <tr key={name}><td className="py-2.5 pr-4 text-neutral-200">{name}</td><td className="py-2.5 pr-4">{what}</td><td className="py-2.5 pr-4">{data}</td><td className="py-2.5">{where}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ),
        },
        {
          heading: "Services you connect",
          body: (
            <>
              <p>These aren&apos;t our subprocessors. You choose them, under your own agreement with each provider, and AegisLease sends them only what you configure:</p>
              <List items={[
                "your own PostgreSQL databases, and the connector you run next to them;",
                "AI and API providers you call through the AegisLease proxy, with your own keys;",
                "Slack, Microsoft Teams and other webhook endpoints you add;",
                "your identity provider, if you set up SAML sign-in or SCIM provisioning.",
              ]} />
            </>
          ),
        },
        {
          heading: "What we don't use",
          body: <p>No analytics, advertising, session-recording or tracking services, on the website or in the console.</p>,
        },
      ]}
    />
  );
}
