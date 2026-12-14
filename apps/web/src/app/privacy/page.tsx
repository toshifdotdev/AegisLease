import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, List, Mail } from "@/components/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy Policy | AegisLease",
  description: "What AegisLease collects, why, where it is stored, who processes it and the rights you have.",
};

export default function PrivacyPolicyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro={<p>This policy explains what personal data AegisLease collects, why, and what you can do about it. AegisLease is run by {LEGAL.entity}, {LEGAL.address} (&quot;we&quot;). Write to <Mail to={LEGAL.supportEmail} /> with any question.</p>}
      sections={[
        {
          heading: "Who is responsible",
          body: (
            <>
              <p>For your account, sign-in and billing data, we decide how it&apos;s used and are responsible for it (the &quot;controller&quot; or &quot;data fiduciary&quot;).</p>
              <p>For what a workspace puts into AegisLease (its secrets, database details, members and audit log), we process it on the workspace owner&apos;s instructions, to provide the service. The workspace owner decides what goes in. Business customers can ask for our data processing agreement at <Mail to={LEGAL.supportEmail} />.</p>
            </>
          ),
        },
        {
          heading: "What we collect",
          body: (
            <List items={[
              <><strong>Account:</strong> your name, email address, a hash of your password (never the password itself), two-factor settings, and the account identifier from Google, GitHub, Microsoft or your identity provider if you sign in with one.</>,
              <><strong>Security:</strong> the IP address and browser of each session, sign-in attempts, and the workspace audit log of actions people and machines take.</>,
              <><strong>Workspace content:</strong> secrets, database connection details, webhook settings, logos and profile pictures you upload. Secrets, database passwords and signing keys are encrypted before they are stored (see section 4).</>,
              <><strong>Billing:</strong> your plan and the customer and subscription identifiers from Dodo Payments. Dodo Payments collects your card and billing details; we never see the card number.</>,
              <><strong>Support:</strong> the emails you send us.</>,
            ]} />
          ),
        },
        {
          heading: "Why we use it",
          body: (
            <List items={[
              "To provide the service you signed up for: sign-in, workspaces, leases, the audit log and billing (needed to perform our contract with you).",
              "To keep the service and your account secure: rate limits, lockouts, breach screening, fraud and abuse prevention, and security alerts (our legitimate interest, and yours).",
              "To send account email: verification, password resets, invitations, security alerts and billing notices. We don't send marketing email unless you ask for it.",
              "To meet legal obligations, such as tax records kept by Dodo Payments.",
            ]} />
          ),
        },
        {
          heading: "How secrets are protected",
          body: (
            <>
              <p>Every secret version is encrypted with its own 256-bit key (AES-256-GCM), and that key is wrapped by your workspace&apos;s own key, which is in turn protected by a master key held in a cloud key management service. One-time burn links live only in memory and are deleted the moment they are read.</p>
              <p>When you choose a password we check it against known breaches by sending only the first 5 characters of its SHA-1 hash to Have I Been Pwned. Your password never leaves our server. More detail is on the <Link href="/security" className="underline hover:text-white">security page</Link>.</p>
            </>
          ),
        },
        {
          heading: "Who else processes it",
          body: <p>We use a small number of providers for hosting, email, payments and sign-in. They are listed, with what they handle and where, on the <Link href="/subprocessors" className="underline hover:text-white">subprocessors page</Link>. We don&apos;t sell personal data or share it for advertising, and we don&apos;t use analytics or tracking services.</p>,
        },
        {
          heading: "Where it is stored",
          body: <p>AegisLease runs in {LEGAL.hostingRegion}. Email and payment providers may process data in the United States, the United Kingdom and India, under their data processing terms, which include the EU Standard Contractual Clauses where they are required.</p>,
        },
        {
          heading: "How long we keep it",
          body: (
            <List items={[
              "Account data: until you delete your account.",
              "Workspace content: until it, or the workspace, is deleted. Deleting a secret, project or workspace removes its encrypted data and keys.",
              "Audit log: for the retention period the workspace chooses, from 7 days to 10 years depending on the plan. The log is tamper-evident, so its entries keep the email address of the person who acted even after that account is deleted, until retention removes them.",
              "Sessions: until they expire or are signed out.",
              "Backups: up to 35 days, after which deleted data is gone from them too.",
              "Billing records: kept by Dodo Payments for as long as tax law requires.",
            ]} />
          ),
        },
        {
          heading: "Your rights",
          body: (
            <>
              <p>You can export your account data and delete your account from the Account page in the console. You can also ask us to tell you what we hold about you, correct it, delete it, or stop or limit a use of it, by writing to <Mail to={LEGAL.supportEmail} />. We answer within 30 days.</p>
              <p>These rights come from laws such as India&apos;s Digital Personal Data Protection Act, 2023 and the EU and UK GDPR. You can also complain to your data protection authority. If your data is in a workspace someone else owns, ask the workspace owner first; we will help them answer you.</p>
            </>
          ),
        },
        {
          heading: "Cookies and browser storage",
          body: <p>We don&apos;t set advertising or tracking cookies. The console keeps your sign-in tokens and a few preferences (the workspace you last opened, the sidebar width) in your browser&apos;s local storage, which is needed for the console to work. Signing out removes the tokens.</p>,
        },
        {
          heading: "Security incidents",
          body: <p>If a breach affects your personal data, we tell the people affected, and the authorities where the law requires it, without undue delay.</p>,
        },
        {
          heading: "Children",
          body: <p>AegisLease is a service for businesses and isn&apos;t meant for anyone under 18.</p>,
        },
        {
          heading: "Changes",
          body: <p>We will email account owners before a material change to this policy takes effect. The date at the top shows when it last changed.</p>,
        },
        {
          heading: "Contact and grievances",
          body: <p>{LEGAL.entity}, {LEGAL.address}. Email <Mail to={LEGAL.supportEmail} /> or call {LEGAL.phone}. Our Grievance Officer is listed on the <Link href="/contact" className="underline hover:text-white">contact page</Link>.</p>,
        },
      ]}
    />
  );
}
