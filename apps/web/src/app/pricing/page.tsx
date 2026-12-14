"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Minus, ChevronDown, Server } from "lucide-react";
import { PLAN_PRICING, PLAN_QUOTAS, type PlanTier } from "@aegislease/shared";
import { Navbar } from "@/components/navbar";
import { SiteFooter } from "@/components/site-footer";
import { SpotlightCard } from "@/components/visual-effects";
import { AnimatedPrice } from "@/components/motion-primitives";
import { getStoredSession } from "@/lib/api";
import { LEGAL } from "@/lib/legal";

const ORDER: PlanTier[] = ["SPARK", "WARD", "SHIELD", "CITADEL"];
const UNLIMITED = 1000;
const count = (n: number, one: string, many = `${one}s`) =>
  n >= UNLIMITED ? `Unlimited ${many}` : `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const leaseLength = (seconds: number) =>
  seconds >= 86400 ? `${seconds / 86400} ${seconds === 86400 ? "day" : "days"}` : `${seconds / 3600} ${seconds === 3600 ? "hour" : "hours"}`;
const auditYears = (days: number) => `${days / 365} ${days === 365 ? "year" : "years"}`;
const q = PLAN_QUOTAS;

const TIERS: Array<{
  tier: PlanTier;
  name: string;
  badge?: string;
  featured?: boolean;
  features: string[];
}> = [
  {
    tier: "SPARK",
    name: "Spark",
    features: [
      `Up to ${count(q.SPARK.maxSeats, "seat")}, ${count(q.SPARK.maxProjects, "project")} with ${q.SPARK.maxSecretsPerProject} secrets each`,
      `${count(q.SPARK.maxDbTargets, "PostgreSQL database")}, leases up to ${leaseLength(q.SPARK.maxLeaseTtlSeconds)}`,
      "Signed revocation receipts and on-demand drills",
      "Private-network connector for databases in a VPC",
      "MCP server with read-only SQL for agents",
      "Hash-chained audit log with JSONL and CEF export",
    ],
  },
  {
    tier: "WARD",
    name: "Ward",
    features: [
      `Up to ${count(q.WARD.maxSeats, "seat")} with roles and invites`,
      `${count(q.WARD.maxProjects, "project")}, ${q.WARD.maxSecretsPerProject} secrets each`,
      `${count(q.WARD.maxDbTargets, "PostgreSQL database")}, leases up to ${leaseLength(q.WARD.maxLeaseTtlSeconds)}`,
      "AI proxy tokens with hard spend caps",
      "Signed webhooks with Slack and Teams review links",
      `${count(q.WARD.maxCanaries, "canary key")}`,
    ],
  },
  {
    tier: "SHIELD",
    name: "Shield",
    badge: "Production",
    featured: true,
    features: [
      `Up to ${count(q.SHIELD.maxSeats, "seat")}, ${count(q.SHIELD.maxProjects, "project")}`,
      `${count(q.SHIELD.maxDbTargets, "PostgreSQL database")}, leases up to ${leaseLength(q.SHIELD.maxLeaseTtlSeconds)}`,
      "Revocation drills on a schedule",
      "Named emergency approvers and two approvals for production",
      "Workspace key rotation without decrypting secrets",
      "Workspace SAML sign-in",
      `${auditYears(q.SHIELD.maxAuditRetentionDays)} of audit history, ${count(q.SHIELD.maxCanaries, "canary key")}`,
    ],
  },
  {
    tier: "CITADEL",
    name: "Citadel",
    features: [
      `Up to ${count(q.CITADEL.maxSeats, "seat")}, more on request`,
      `Unlimited projects and databases, leases up to ${leaseLength(q.CITADEL.maxLeaseTtlSeconds)}`,
      `${auditYears(q.CITADEL.maxAuditRetentionDays)} of audit history`,
      "Unlimited canary keys",
      "SCIM 2.0 directory provisioning",
      "Everything in Shield, including SAML sign-in",
    ],
  },
];

type Cell = string | boolean;
const perPlan = (value: (tier: PlanTier) => Cell) =>
  Object.fromEntries(ORDER.map((tier) => [tier, value(tier)])) as Record<PlanTier, Cell>;
const everyPlan = perPlan(() => true);

/** Limits come from the quotas the API enforces; features list the lowest plan that includes them. */
const MATRIX_ROWS: Array<{ feature: string; values: Record<PlanTier, Cell> }> = [
  { feature: "Seats", values: perPlan((t) => (t === "CITADEL" ? `${count(q[t].maxSeats, "seat")}, more on request` : count(q[t].maxSeats, "seat"))) },
  { feature: "Projects", values: perPlan((t) => count(q[t].maxProjects, "project")) },
  // Enforced on every plan, so it's a number even on Citadel.
  { feature: "Secrets per project", values: perPlan((t) => q[t].maxSecretsPerProject.toLocaleString("en-US")) },
  { feature: "PostgreSQL databases", values: perPlan((t) => count(q[t].maxDbTargets, "database")) },
  { feature: "Longest lease", values: perPlan((t) => leaseLength(q[t].maxLeaseTtlSeconds)) },
  { feature: "Canary keys", values: perPlan((t) => count(q[t].maxCanaries, "key")) },
  { feature: "Audit history", values: perPlan((t) => `Up to ${auditYears(q[t].maxAuditRetentionDays)}`) },
  { feature: "Dynamic PostgreSQL leases and existing-role grants", values: everyPlan },
  { feature: "Private-network connector", values: everyPlan },
  { feature: "Signed revocation receipts", values: everyPlan },
  { feature: "Revocation drills on demand", values: everyPlan },
  { feature: "Kill switch with blast-radius preview", values: everyPlan },
  { feature: "MCP server, read-only mode and read-only SQL", values: everyPlan },
  { feature: "Break-glass access requests", values: everyPlan },
  { feature: "Audit export (JSONL and CEF) and live stream", values: everyPlan },
  { feature: "Admin password rotation with rollback", values: everyPlan },
  { feature: "Google and GitHub sign-in, 2FA", values: everyPlan },
  { feature: "RAM-only CLI and stdout redaction", values: everyPlan },
  { feature: "AI proxy tokens with spend caps", values: perPlan((t) => q[t].allowScopedProxy) },
  { feature: "Signed webhooks, Slack and Teams review links", values: perPlan((t) => q[t].allowWebhooks) },
  { feature: "Scheduled revocation drills", values: perPlan((t) => q[t].allowScheduledDrills) },
  { feature: "Named emergency approvers, two production approvers", values: perPlan((t) => q[t].allowApprovalPolicies) },
  { feature: "Workspace key rotation", values: perPlan((t) => q[t].allowKekRotation) },
  { feature: "Workspace SAML sign-in", values: perPlan((t) => q[t].allowSaml) },
  { feature: "SCIM 2.0 directory provisioning", values: perPlan((t) => q[t].allowScim) },
];

const FAQS = [
  {
    q: "Why does AegisLease charge flat workspace tiers instead of per-seat pricing?",
    a: "Per-seat pricing penalizes security adoption: teams avoid inviting contractors or junior engineers to save seat fees and fall back to sharing credentials over chat. Each plan includes a set number of seats at one predictable monthly price. Citadel includes 50 seats, and larger teams can ask us for more.",
  },
  {
    q: "Which sign-in methods can we use on Spark?",
    a: "Email and password, Google, GitHub and TOTP two-factor authentication are available on Spark. Microsoft account linking requires an explicitly verified email claim. Workspace SAML sign-in is included from Shield, and SCIM provisioning on Citadel. OIDC is configured by the deployment operator.",
  },
  {
    q: "Can we deploy AegisLease inside our own AWS, GCP, or Kubernetes VPC?",
    a: "The repository includes Docker Compose and Helm manifests and supports AWS KMS or Vault Transit. Validate migrations, failure recovery and network isolation in your own staging environment before routing production traffic.",
  },
  {
    q: "Can the hosted service reach a database inside our private network?",
    a: "Yes, on every plan. Run the AegisLease connector, a small container, next to the database. It dials out to AegisLease over HTTPS, so nothing needs to be opened to the internet, and the database admin password never leaves your network. A database behind a connector counts toward your plan's databases like any other.",
  },
  {
    q: "How do AI proxy limits work without inspecting prompt contents?",
    a: "Each scoped proxy lease carries a request quota, an optional per-minute rate and an optional spend cap in dollars. Before a call is forwarded, one Redis Lua script checks them all and holds the most the call could cost; afterwards the call pays what the provider's token usage says it cost. Calls running at the same time can't pass the cap together, which stops runaway agent loops. AegisLease reads only the usage numbers, never the prompt or the answer.",
  },
  {
    q: "Do the limits cover all of our workspaces?",
    a: "No. Each workspace has its own plan, its own encryption key and its own audit log, and its limits count across all of its projects. Most teams need one workspace with several projects. Each person can own one free workspace; further workspaces need a paid plan.",
  },
  {
    q: "Can we get a refund?",
    a: `Yes. Your first payment comes with a ${LEGAL.refundDays}-day money-back guarantee, once per customer: we cancel the subscription, the workspace moves to Spark and nothing is deleted. After that you can cancel at any time and keep the plan until the end of the period you paid for. The refund policy has the details.`,
  },
  {
    q: "What happens if we move to a lower plan?",
    a: "Nothing is deleted. Anything over the new limits keeps working, but you can't add more until you're back under them. Webhooks stop sending and scheduled drills stop running until you upgrade again. Canary keys keep watching, approval policies keep applying until an owner clears them, and your audit history keeps its current retention.",
  },
];

function WorkspaceEstimate({ annual }: { annual: boolean }) {
  const [teamSize, setTeamSize] = useState(5);
  const tier = TIERS.find(({ tier }) => PLAN_QUOTAS[tier].maxSeats >= teamSize)!.tier;
  const price = PLAN_PRICING[tier];
  const monthly = annual ? price.annualMonthlyEquivalentUsd : price.monthlyUsd;
  return (
    <div className="mx-auto grid max-w-6xl items-center gap-6 rounded-xl border border-line bg-[#0a0a0c] p-6 sm:grid-cols-2">
      <div>
        <h2 className="text-xl font-semibold text-white">Which plan fits your team?</h2>
        <label htmlFor="estimate-seats" className="mt-4 block text-sm text-neutral-300">
          Team size · {teamSize} {teamSize === 1 ? "seat" : "seats"}
        </label>
        <input id="estimate-seats" type="range" min={1} max={50} value={teamSize}
          onChange={(event) => setTeamSize(Number(event.target.value))}
          className="mt-2 w-full accent-white" />
      </div>
      <div aria-live="polite" className="self-center">
        <p className="text-lg font-semibold text-white">{TIERS.find((item) => item.tier === tier)!.name} · ${monthly}/month</p>
        <p className="mt-1 text-sm text-neutral-300">
          {annual ? `$${monthly * 12} billed annually` : "Billed monthly"} · up to {PLAN_QUOTAS[tier].maxSeats.toLocaleString("en-US")} seats.
        </p>
        <p className="mt-1 text-sm text-neutral-400">{teamSize >= PLAN_QUOTAS.CITADEL.maxSeats
            ? <>More than 50 people? <a href={`mailto:${LEGAL.supportEmail}?subject=Citadel%20seats`} className="underline hover:text-white">Ask us about more Citadel seats</a>.</>
            : "Estimate based on seats. Check project, target and secret limits below."}</p>
      </div>
    </div>
  );
}

export default function PricingPage() {
  const [annual, setAnnual] = useState(true);
  const [loggedIn, setLoggedIn] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    setLoggedIn(Boolean(getStoredSession()));
  }, []);

  return (
    <div className="public-site pricing-site min-h-screen bg-canvas">
      <Navbar />

      <section className="relative overflow-hidden border-b border-line pb-14 pt-10 sm:pb-16 sm:pt-16">
        <div className="relative mx-auto max-w-6xl px-4 sm:px-6">
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col items-start gap-7"
          >
            <div className="max-w-3xl">
              <p className="font-mono text-xs uppercase tracking-widest text-white">Pricing</p>
              <h1 className="mt-3 text-4xl font-semibold tracking-tight text-white sm:text-5xl">
                One price per <em className="font-display-serif font-normal text-white">workspace.</em>
              </h1>
              <p className="mt-4 max-w-2xl text-[15px] leading-6 text-neutral-400">
                Every plan includes PostgreSQL leases, signed revocation receipts,
                the private network connector, MCP, the CLI and a hash-chained audit log.
              </p>
            </div>
            {/* Spring-Gliding Monthly / Annual Billing Switch */}
            <div
              role="group"
              aria-label="Billing interval"
              className="relative inline-flex items-center rounded-xl border border-white/[0.14] bg-[#08080b] p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
            >
              <button
                type="button"
                aria-pressed={!annual}
                onClick={() => setAnnual(false)}
                className={`relative z-10 rounded-lg px-4 py-2 text-[13px] font-semibold transition-colors duration-200 ${
                  !annual ? "text-neutral-950" : "text-neutral-400 hover:text-white"
                }`}
              >
                {!annual && (
                  <motion.span
                    layoutId="pricing-billing-pill"
                    transition={{ type: "spring", stiffness: 450, damping: 32 }}
                    className="absolute inset-0 -z-10 rounded-lg bg-white shadow-[0_2px_12px_rgba(255,255,255,0.22)]"
                  />
                )}
                Monthly
              </button>

              <button
                type="button"
                aria-pressed={annual}
                onClick={() => setAnnual(true)}
                className={`relative z-10 flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold transition-colors duration-200 ${
                  annual ? "text-neutral-950" : "text-neutral-400 hover:text-white"
                }`}
              >
                {annual && (
                  <motion.span
                    layoutId="pricing-billing-pill"
                    transition={{ type: "spring", stiffness: 450, damping: 32 }}
                    className="absolute inset-0 -z-10 rounded-lg bg-white shadow-[0_2px_12px_rgba(255,255,255,0.22)]"
                  />
                )}
                <span>Annual</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold transition-colors ${
                    annual
                      ? "bg-neutral-950 text-white"
                      : "bg-white/15 text-neutral-200"
                  }`}
                >
                  -20%
                </span>
              </button>
            </div>
          </motion.div>

          {/* 4 Cloud SaaS Tier Cards with Slot-Reel Animated Prices */}
          <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {TIERS.map((t, idx) => {
              const pricing = PLAN_PRICING[t.tier];
              const price = annual
                ? pricing.annualMonthlyEquivalentUsd
                : pricing.monthlyUsd;
              const intervalParam = annual ? "annual" : "monthly";
              const targetHref =
                t.tier === "SPARK"
                  ? loggedIn
                    ? "/dashboard"
                    : "/register"
                  : loggedIn
                    ? `/dashboard/billing?upgrade=${t.tier}&interval=${intervalParam}`
                    : `/register?plan=${t.tier}&interval=${intervalParam}`;

              return (
                <motion.div
                  key={t.tier}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.45,
                    delay: idx * 0.06,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                >
                  <SpotlightCard
                    className={`flex h-full flex-col justify-between rounded-xl border p-5 transition ${
                      t.featured
                        ? "production-tier"
                        : "specular-card border-white/10 hover:border-white/20"
                    }`}
                  >
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 sm:min-h-8">
                        <span className="flex items-center gap-1.5 text-lg font-semibold text-white">
                          <svg aria-hidden="true" width="19" height="22" viewBox="0 0 22 24" fill="none" className={t.featured ? "text-white" : "text-[#b2b2ba]"}>
                            <path d="m1 7 10-5 10 5-10 5z" fill="currentColor" fillOpacity=".22" stroke="currentColor" strokeLinejoin="round" />
                            {[0, 1, 2].map(level => <path key={level} d={`M1 ${10 + level * 3.5}l10 5 10-5`} stroke="currentColor" opacity={level < idx ? 1 : .2} />)}
                          </svg>
                          {t.name}
                        </span>
                        {t.badge && (
                          <span className="rounded-md bg-white/10 px-1.5 py-1 text-[10px] font-semibold text-white">
                            {t.badge}
                          </span>
                        )}
                      </div>

                      <p className="mt-1 text-xs text-neutral-400 sm:min-h-10">
                        {pricing.tagline}
                      </p>

                      <div className="mt-5 border-b border-white/8 pb-5 tabular-nums">
                        <div className="flex items-baseline gap-1.5">
                          <AnimatedPrice
                            value={price}
                            className="text-3xl font-bold tracking-tight text-white"
                          />
                          <span className="text-xs text-neutral-400">
                            {price === 0 ? "/ forever" : "/ workspace / mo"}
                          </span>
                        </div>

                        <div className="mt-1 min-h-[16px] overflow-hidden font-mono text-[10px] text-neutral-500">
                          {price > 0 ? (
                            <AnimatePresence mode="wait" initial={false}>
                              <motion.div
                                key={annual ? "annual-note" : "monthly-note"}
                                initial={{ opacity: 0, y: 5 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -5 }}
                                transition={{ duration: 0.18 }}
                              >
                                {annual
                                  ? `Billed $${pricing.annualTotalUsd.toLocaleString()}/yr via Dodo Payments`
                                  : "Billed monthly · save 20% on annual"}
                              </motion.div>
                            </AnimatePresence>
                          ) : (
                            <span>No credit card required</span>
                          )}
                        </div>
                      </div>

                      <ul className="mt-5 space-y-3 text-[13px] leading-[1.45] text-neutral-300">
                        {t.features.map((feat) => (
                          <li key={feat} className="flex items-start gap-2.5">
                            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <Link
                      href={targetHref}
                      className={`mt-8 block rounded-xl py-2.5 text-center text-xs font-semibold transition ${
                        t.featured
                          ? "bg-white text-[#101013] hover:bg-[#e5e5e7]"
                          : "border border-white/15 bg-white/4 text-white hover:border-white/30 hover:bg-white/8"
                      }`}
                    >
                      {price === 0
                        ? "Start Free on Spark"
                        : `Upgrade to ${t.name}`}
                    </Link>
                  </SpotlightCard>
                </motion.div>
              );
            })}
          </div>

          {/* 5th Plan: Sovereign Self-Hosted VPC / Kubernetes Cluster */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.26, ease: [0.22, 1, 0.36, 1] }}
            className="specular-card mt-6 flex flex-col justify-between gap-6 rounded-2xl border border-white/[0.14] bg-[#07070a] p-6 sm:flex-row sm:items-center sm:p-8"
          >
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-neutral-300">
                <Server className="h-3.5 w-3.5 text-white" />
                <span>Sovereign Self-Hosted &amp; Dedicated VPC</span>
              </div>
              <h2 className="text-xl font-semibold text-white">
                Run AegisLease inside your own Kubernetes cluster or air-gapped VPC
              </h2>
              <p className="max-w-2xl text-xs leading-relaxed text-neutral-400 sm:text-sm sm:leading-5">
                Deploy with our official Helm chart (
                <code className="font-mono text-neutral-200">
                  charts/aegislease
                </code>
                ) or hardened multi-stage Docker images, bring your own root KMS
                key, and keep 100% of vault ciphertexts and database network
                routes inside your private perimeter.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-3">
              <Link
                href="/docs"
                className="rounded-xl border border-white/15 bg-white/5 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-white hover:text-black"
              >
                Self-Host Deployment Docs →
              </Link>
            </div>
          </motion.div>
        </div>
      </section>

      <section className="border-b border-line px-4 py-12">
        <WorkspaceEstimate annual={annual} />
      </section>

      {/* Detailed Tier Specification Matrix */}
      <section className="border-b border-line py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Detailed plan specifications
          </h2>
          <div className="specular-card mt-8 overflow-x-auto rounded-2xl border border-white/10 bg-[#07070a]">
            <table className="w-full min-w-[745px] text-left text-[13px]">
              <thead className="border-b border-white/9 bg-white/2 font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                <tr>
                  <th className="px-5 py-4 font-semibold text-neutral-200">
                    Capability
                  </th>
                  <th className="px-5 py-4">Spark</th>
                  <th className="px-5 py-4">Ward</th>
                  <th className="px-5 py-4 text-white">Shield</th>
                  <th className="px-5 py-4">Citadel</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6 tabular-nums">
                {MATRIX_ROWS.map((row) => (
                  <tr key={row.feature} className="hover:bg-white/1.5">
                    <td className="px-5 py-3.5 font-medium text-neutral-200">
                      {row.feature}
                    </td>
                    {ORDER.map((tier) => {
                      const val = row.values[tier];
                      return (
                        <td
                          key={tier}
                          className="px-5 py-3.5 font-mono text-neutral-300"
                        >
                          {val === true ? (
                            <><Check className="h-4 w-4 text-white" aria-hidden /><span className="sr-only">Included</span></>
                          ) : val === false ? (
                            <><Minus className="h-3.5 w-3.5 text-neutral-600" aria-hidden /><span className="sr-only">Not included</span></>
                          ) : (
                            val
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Animated FAQ Accordion */}
      <section className="py-20">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <h2 className="text-center text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Frequently asked questions
          </h2>
          <div className="mt-8 space-y-3">
            {FAQS.map((item, idx) => {
              const open = openFaq === idx;
              return (
                <div
                  key={item.q}
                  className="specular-card overflow-hidden rounded-2xl border border-white/10 bg-[#07070a]"
                >
                  <button
                    type="button"
                    onClick={() => setOpenFaq(open ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-medium text-white transition hover:bg-white/2"
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-neutral-400 transition-transform duration-200 ${
                        open ? "rotate-180 text-white" : ""
                      }`}
                    />
                  </button>
                  <AnimatePresence initial={false}>
                    {open && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{
                          duration: 0.22,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                        className="overflow-hidden"
                      >
                        <div className="border-t border-white/6 px-5 py-4 text-xs leading-relaxed text-neutral-400">
                          {item.a}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
