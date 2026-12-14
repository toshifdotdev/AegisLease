import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, List, Mail } from "@/components/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Terms of Service | AegisLease",
  description: "The agreement for using AegisLease: plans, billing through Dodo Payments, acceptable use, liability and governing law.",
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      intro={<p>These terms are an agreement between {LEGAL.entity}, {LEGAL.address} (&quot;AegisLease&quot;, &quot;we&quot;), and you. If you use AegisLease for an organization, you accept them for that organization and confirm you may do so.</p>}
      sections={[
        {
          heading: "The service",
          body: <p>AegisLease stores encrypted secrets, issues short-lived database credentials and scoped API tokens, and keeps a tamper-evident audit log (&quot;the Service&quot;). It includes the website, the console, the API, the CLI, the SDK, the MCP server and the connector. Features and limits for each plan are on the <Link href="/pricing" className="underline hover:text-white">pricing page</Link>.</p>,
        },
        {
          heading: "Your account and keys",
          body: (
            <>
              <p>You must give accurate details and keep your sign-in, recovery codes, CLI tokens and service tokens safe. You are responsible for what happens under your account and for the permissions you give the people, tokens and agents in your workspace.</p>
              <p>You remain responsible for your own databases: AegisLease creates and removes the database users you ask for, with the administrator access you give it. If you run AegisLease yourself, losing your master key makes the encrypted data unrecoverable by design.</p>
            </>
          ),
        },
        {
          heading: "Plans, payment and renewal",
          body: (
            <>
              <p>Paid plans are subscriptions, billed in advance monthly or yearly. Dodo Payments is our merchant of record: it sells the subscription to you, takes the payment, charges any tax and issues the invoice, under its own buyer terms shown at checkout.</p>
              <p>Subscriptions renew automatically until cancelled. You can cancel at any time from the billing page; the plan then runs to the end of the paid period. Refunds follow the <Link href="/refund" className="underline hover:text-white">Refund and Cancellation Policy</Link>, which includes a {LEGAL.refundDays}-day money-back guarantee on your first payment.</p>
              <p>We may change prices or plan limits. A price change applies from your next renewal, and we email you at least 30 days before. If a workspace is over a lower plan&apos;s limits, nothing is deleted, but it can&apos;t add more until it is back under them.</p>
            </>
          ),
        },
        {
          heading: "Acceptable use",
          body: (
            <>
              <p>You may not use AegisLease to:</p>
              <List items={[
                "store or send unlawful material, malware, or credentials you have no right to hold;",
                "connect to databases, APIs or systems you aren't authorized to access;",
                "probe, scan or attack AegisLease, other customers or anyone else, except in a security test we have agreed in writing;",
                "get around plan limits, rate limits or the isolation between workspaces;",
                "abuse the public SQL sandbox, which is shared, rate-limited and reset often;",
                "resell the Service without our written agreement.",
              ]} />
              <p>Security research is welcome under the rules on the <Link href="/contact" className="underline hover:text-white">contact page</Link>.</p>
            </>
          ),
        },
        {
          heading: "Your data",
          body: <p>What you put into AegisLease stays yours. You let us host, process and transmit it only to provide the Service, as described in the <Link href="/privacy" className="underline hover:text-white">Privacy Policy</Link>. You can export it, and deleting it removes it from the Service and, within 35 days, from backups.</p>,
        },
        {
          heading: "Availability and support",
          body: <p>We work to keep AegisLease available and secure, but we don&apos;t promise uninterrupted service unless we sign a separate service-level agreement with you. We may change features, and we will tell you in advance before removing something material that you pay for. Support is by email at <Mail to={LEGAL.supportEmail} />.</p>,
        },
        {
          heading: "Suspension and termination",
          body: <p>You can stop using AegisLease and delete your workspace or account at any time. We may suspend or close an account that breaks these terms, puts the Service or other customers at risk, or doesn&apos;t pay, and where we can we warn you first and give you time to export your data. Sections 5, 8 and 10 continue after termination.</p>,
        },
        {
          heading: "Warranties and liability",
          body: (
            <>
              <p>The Service is provided &quot;as is&quot;. To the extent the law allows, we exclude implied warranties such as fitness for a particular purpose.</p>
              <p>To the extent the law allows, neither side is liable for indirect or consequential loss, lost profits or lost data, and our total liability for all claims in any 12 months is limited to what your workspace paid us in those 12 months. Nothing here limits liability that can&apos;t be limited by law, such as for fraud.</p>
            </>
          ),
        },
        {
          heading: "Changes to these terms",
          body: <p>We will email account owners at least 30 days before a material change takes effect. If you keep using AegisLease after that, the new terms apply; if you don&apos;t accept them, you can cancel before they take effect.</p>,
        },
        {
          heading: "Governing law and disputes",
          body: <p>These terms are governed by {LEGAL.governingLaw}, and {LEGAL.courts} have jurisdiction. Before going to court, please write to us so we can try to resolve the problem within 30 days. If you are a consumer, you keep the protection of the mandatory consumer laws of the country you live in, and you can bring a claim there.</p>,
        },
        {
          heading: "Contact",
          body: <p>{LEGAL.entity}, {LEGAL.address}. <Mail to={LEGAL.supportEmail} />, {LEGAL.phone}.</p>,
        },
      ]}
    />
  );
}
