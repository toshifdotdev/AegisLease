import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, Mail } from "@/components/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Contact | AegisLease",
  description: "Support, security, billing and grievance contacts for AegisLease.",
};

export default function ContactPage() {
  return (
    <LegalPage
      title="Contact"
      intro={<p>AegisLease is run by {LEGAL.entity}. We answer every message ourselves.</p>}
      sections={[
        {
          heading: "Support and sales",
          body: <p>Questions, help with setup, refunds, and Citadel workspaces that need more than 50 seats: <Mail to={LEGAL.supportEmail} />. We reply within 2 business days, usually sooner.</p>,
        },
        {
          heading: "Security",
          body: <p>Report a vulnerability to <Mail to={LEGAL.securityEmail} />. Please don&apos;t test against other customers&apos; workspaces or data. Our <Link href="/.well-known/security.txt" className="underline hover:text-white">security.txt</Link> has the details.</p>,
        },
        {
          heading: "Billing",
          body: <p>Invoices and payment questions: <Mail to={LEGAL.billingEmail} />. Payments are taken by Dodo Payments, our merchant of record; see the <Link href="/refund" className="underline hover:text-white">refund policy</Link>.</p>,
        },
        {
          heading: "Grievance Officer",
          body: (
            <>
              <p>Under India&apos;s Consumer Protection (E-Commerce) Rules, 2020 and the Information Technology Act, 2000, complaints can be sent to our Grievance Officer:</p>
              <p>
                {LEGAL.ownerName}, Proprietor<br />
                <Mail to={LEGAL.supportEmail} /> · {LEGAL.phone}<br />
                {LEGAL.address}
              </p>
              <p>We acknowledge a complaint within 48 hours and resolve it within one month.</p>
            </>
          ),
        },
        {
          heading: "Postal address",
          body: <p>{LEGAL.entity}<br />{LEGAL.address}<br />Phone: {LEGAL.phone}</p>,
        },
      ]}
    />
  );
}
