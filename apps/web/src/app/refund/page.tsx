import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, List, Mail } from "@/components/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Refund and Cancellation Policy | AegisLease",
  description: `A ${LEGAL.refundDays}-day money-back guarantee on your first payment, how to cancel, and how refunds are paid through Dodo Payments.`,
};

export default function RefundPolicyPage() {
  const days = LEGAL.refundDays;
  return (
    <LegalPage
      title="Refund and Cancellation Policy"
      intro={<p>Your first payment comes with a {days}-day money-back guarantee. After that you can cancel at any time and keep your plan until the end of the period you paid for. This policy is part of our <Link href="/terms" className="underline hover:text-white">Terms of Service</Link>.</p>}
      sections={[
        {
          heading: `${days}-day money-back guarantee`,
          body: (
            <>
              <p>If AegisLease isn't right for you, ask within {days} days of your first payment and we refund everything you paid in those {days} days, tax included. You don&apos;t need to give a reason.</p>
              <List items={[
                `The ${days} days start at your first payment, not at sign-up or first use.`,
                "It covers your first paid subscription, monthly or yearly, and anything else paid in those days, such as an upgrade.",
                "It applies once per customer. A second workspace, or a new subscription after a refund, doesn't start it again.",
                "Renewals don't start a new guarantee.",
                "We may refuse a request when there's evidence of abuse, such as signing up repeatedly to claim it.",
              ]} />
            </>
          ),
        },
        {
          heading: "What a guarantee refund changes",
          body: <p>We cancel the subscription straight away, so you aren&apos;t charged again, and the workspace moves to the free Spark plan the same day. Nothing is deleted. Anything above Spark&apos;s limits keeps working but you can&apos;t add more of it, and you can export your data at any time. Choosing a paid plan again restores what it includes.</p>,
        },
        {
          heading: "Cancelling",
          body: (
            <>
              <p>An owner or admin can cancel from <strong>Billing → Manage billing</strong> in the console. Cancelling stops the next renewal. Your plan keeps working until the end of the period you already paid for, and then the workspace moves to Spark.</p>
              <p>Outside the guarantee, cancelling doesn&apos;t refund the rest of the current period, monthly or yearly, because the service for it has already been provided.</p>
            </>
          ),
        },
        {
          heading: "Plan changes",
          body: <p>When you change plans, Dodo Payments shows the amount charged or credited for the rest of the period before you confirm. A plan change isn&apos;t a refund, and a charge for an upgrade is only refunded under the guarantee.</p>,
        },
        {
          heading: "Other refunds",
          body: (
            <>
              <p>Outside the guarantee we also refund, at our discretion, when:</p>
              <List items={[
                "you were charged twice, or charged in error;",
                "a paid feature was unavailable for a sustained period because of us;",
                "we removed something material you were paying for.",
              ]} />
              <p>Our payment provider only allows refunds within {LEGAL.refundLimitDays} days of a payment, so please write to us promptly.</p>
            </>
          ),
        },
        {
          heading: "How to ask for a refund",
          body: (
            <>
              <p>Email <Mail to={LEGAL.supportEmail} /> from the address on the account, with the workspace name and the date of the charge. We reply within 2 business days.</p>
              <p>We never ask for your card details, and a refund only goes back to the card or account that paid.</p>
            </>
          ),
        },
        {
          heading: "Who pays the refund, and how long it takes",
          body: <p>Dodo Payments is the merchant of record for AegisLease: it sells the subscription to you, takes the payment and makes the refund. We approve the refund and Dodo Payments sends it to your original payment method, with a receipt by email. It usually reaches you 5 to 10 business days after it&apos;s made. You can also contact Dodo Payments directly from the link on your receipt.</p>,
        },
        {
          heading: "Failed payments",
          body: <p>If a renewal fails, Dodo Payments retries it and your plan keeps working while it does. If the payment still fails, the workspace moves to Spark. Nothing is deleted.</p>,
        },
        {
          heading: "Disputes and chargebacks",
          body: <p>Please write to us before disputing a charge with your bank. We can usually fix a billing problem faster than a chargeback, and a chargeback delays any refund you&apos;re owed.</p>,
        },
        {
          heading: "Your statutory rights",
          body: <p>Nothing in this policy limits rights you have under the consumer law of your country. If local law gives you a broader right to cancel or to a refund, that right applies.</p>,
        },
        {
          heading: "Contact",
          body: <p>{LEGAL.entity}. {LEGAL.address}. <Mail to={LEGAL.supportEmail} />, {LEGAL.phone}.</p>,
        },
      ]}
    />
  );
}
