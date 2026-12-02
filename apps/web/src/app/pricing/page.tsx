"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Minus, ChevronDown, Server, Users } from "lucide-react";
import { PLAN_PRICING, PLAN_QUOTAS, type PlanTier } from "@aegislease/shared";
import { Navbar } from "@/components/navbar";
import { SiteFooter } from "@/components/site-footer";
import { InteractiveHeroField, SpotlightCard } from "@/components/visual-effects";
import { AnimatedPrice, SmoothCounter } from "@/components/motion-primitives";
import { getStoredSession } from "@/lib/api";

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
      `${PLAN_QUOTAS.SPARK.maxProjects} encrypted projects (${PLAN_QUOTAS.SPARK.maxSecretsPerProject} secrets/project)`,
      `${PLAN_QUOTAS.SPARK.maxDbTargets} dynamic PostgreSQL target (up to 1h TTL)`,
      "Google and GitHub sign-in + TOTP 2FA",
      "RAM-only CLI + [REDACTED:AEGIS] stdout scrubbing",
      "Bot-safe Redis GETDEL burn-after-reading links",
      "Per-tenant SHA-256 hash-chained audit ledger",
    ],
  },
  {
    tier: "WARD",
    name: "Ward",
    features: [
      `${PLAN_QUOTAS.WARD.maxProjects} encrypted projects (${PLAN_QUOTAS.WARD.maxSecretsPerProject} secrets/project)`,
      `${PLAN_QUOTAS.WARD.maxDbTargets} dynamic PostgreSQL targets (up to 4h TTL)`,
      `Up to ${PLAN_QUOTAS.WARD.maxSeats} team RBAC seats + email invites`,
      "AI-Agent API Proxy (RPM + micro-USD spend caps)",
      "MCP Agent Server + CI/CD Service Tokens",
      "Canary Honey-Secrets & Honey-Burn tripwires",
    ],
  },
  {
    tier: "SHIELD",
    name: "Shield",
    badge: "For production teams",
    featured: true,
    features: [
      `${PLAN_QUOTAS.SHIELD.maxProjects} encrypted projects (${PLAN_QUOTAS.SHIELD.maxSecretsPerProject.toLocaleString()} secrets/project)`,
      `${PLAN_QUOTAS.SHIELD.maxDbTargets} dynamic PostgreSQL targets + verified rotation`,
      `Up to ${PLAN_QUOTAS.SHIELD.maxSeats} team RBAC seats (up to 24h lease TTL)`,
      "Zero-decryption per-tenant Master KEK rotation",
      "JIT Break-Glass approvals + live SSE audit stream",
      "JSONL / ArcSight CEF SIEM export + signed webhooks",
    ],
  },
  {
    tier: "CITADEL",
    name: "Citadel",
    features: [
      `${PLAN_QUOTAS.CITADEL.maxProjects.toLocaleString("en-US")} projects, ${PLAN_QUOTAS.CITADEL.maxSecretsPerProject.toLocaleString("en-US")} secrets/project and ${PLAN_QUOTAS.CITADEL.maxDbTargets.toLocaleString("en-US")} targets`,
      "Up to 7-day custom lease TTLs + Dead-Man's Switch",
      "Enterprise SAML sign-in temporarily unavailable",
      "SCIM provisioning temporarily unavailable",
      "Cloud KMS / Transit auto-unseal keyring",
      "Custom up to 10-year compliance audit retention",
    ],
  },
];

const MATRIX_ROWS: Array<{
  feature: string;
  spark: string | boolean;
  ward: string | boolean;
  shield: string | boolean;
  citadel: string | boolean;
}> = [
  {
    feature: "Workspace RBAC Seats Included",
    spark: "1 seat",
    ward: "5 seats",
    shield: "15 seats",
    citadel: `${PLAN_QUOTAS.CITADEL.maxSeats.toLocaleString("en-US")} seats`,
  },
  {
    feature: "Encrypted Projects",
    spark: "2",
    ward: "5",
    shield: "20",
    citadel: `${PLAN_QUOTAS.CITADEL.maxProjects.toLocaleString("en-US")}`,
  },
  {
    feature: "Secrets per Project",
    spark: "25",
    ward: "150",
    shield: "1,000",
    citadel: `${PLAN_QUOTAS.CITADEL.maxSecretsPerProject.toLocaleString("en-US")}`,
  },
  {
    feature: "Dynamic PostgreSQL Targets",
    spark: "1 target",
    ward: "3 targets",
    shield: "10 targets",
    citadel: `${PLAN_QUOTAS.CITADEL.maxDbTargets.toLocaleString("en-US")} targets`,
  },
  {
    feature: "Maximum Ephemeral Lease TTL",
    spark: "1 hour",
    ward: "4 hours",
    shield: "24 hours",
    citadel: "7 days",
  },
  {
    feature: "Google and GitHub sign-in + 2FA",
    spark: true,
    ward: true,
    shield: true,
    citadel: true,
  },
  {
    feature: "RAM-Only CLI + Stdout Redaction",
    spark: true,
    ward: true,
    shield: true,
    citadel: true,
  },
  {
    feature: "AI-Agent Proxy Firewall + Micro-USD Caps",
    spark: false,
    ward: true,
    shield: true,
    citadel: true,
  },
  {
    feature: "Model Context Protocol (MCP) Server",
    spark: false,
    ward: true,
    shield: true,
    citadel: true,
  },
  {
    feature: "Zero-Decryption Tenant KEK Rotation",
    spark: false,
    ward: false,
    shield: true,
    citadel: true,
  },
  {
    feature: "Verified DB Root Rotation (Auto-Rollback)",
    spark: false,
    ward: true,
    shield: true,
    citadel: true,
  },
  {
    feature: "JSONL & ArcSight CEF SIEM Export",
    spark: false,
    ward: false,
    shield: true,
    citadel: true,
  },
  {
    feature: "Workspace SAML sign-in",
    spark: false,
    ward: false,
    shield: false,
    citadel: "On hold",
  },
  {
    feature: "RFC 7644 SCIM 2.0 Directory Provisioning",
    spark: false,
    ward: false,
    shield: false,
    citadel: "On hold",
  },
];

const PROVIDER_PRICE_MATRIX = [
  {
    dimension: "Pricing Model",
    aegis: "Flat workspace tier",
    secretManagers: "$18 to $21 / seat / mo",
    dbBrokers: "$65 to $70 / seat / mo",
    enterpriseVaults: "$1,350+ / cluster / mo",
  },
  {
    dimension: "5-Engineer Startup Cost",
    aegis: "$19 / mo (Ward)",
    secretManagers: "~$95 / mo",
    dbBrokers: "~$340 / mo",
    enterpriseVaults: "$1,350+ / mo",
  },
  {
    dimension: "15-Engineer Growth Team Cost",
    aegis: "$59 / mo (Shield)",
    secretManagers: "~$285 / mo",
    dbBrokers: "~$1,020 / mo",
    enterpriseVaults: "$1,580+ / mo",
  },
  {
    dimension: "40-Engineer Org + SAML / SCIM",
    aegis: "$199 / mo (Citadel)",
    secretManagers: "$840+ / mo",
    dbBrokers: "$2,800+ / mo",
    enterpriseVaults: "$3,200+ / mo",
  },
  {
    dimension: "Per-Tenant AES-256-GCM Envelope Vault",
    aegis: "Included on all plans",
    secretManagers: "Shared or Enterprise",
    dbBrokers: false,
    enterpriseVaults: "Included",
  },
  {
    dimension: "Dynamic PostgreSQL Roles + PID Termination",
    aegis: "Included (even on $0 Spark)",
    secretManagers: "Enterprise add-on",
    dbBrokers: "Included",
    enterpriseVaults: "Included",
  },
  {
    dimension: "AI-Agent Proxy + Micro-USD Spend Firewall",
    aegis: "Built-in request budget checks",
    secretManagers: false,
    dbBrokers: false,
    enterpriseVaults: false,
  },
  {
    dimension: "Zero-Secret MCP Server + Canary Honey-Traps",
    aegis: "Built-in",
    secretManagers: false,
    dbBrokers: false,
    enterpriseVaults: false,
  },
] as const;

const FAQS = [
  {
    q: "Why does AegisLease charge flat workspace tiers instead of per-seat pricing?",
    a: "Per-seat pricing penalizes security adoption: teams avoid inviting contractors or junior engineers to save seat fees and fall back to sharing credentials over chat. Flat workspace allocations give your whole team RBAC, 2FA, and audit visibility at one predictable monthly number.",
  },
  {
    q: "Which sign-in methods can we use on Spark?",
    a: "Email and password, Google, GitHub and TOTP two-factor authentication are available on Spark. Microsoft account linking requires an explicitly verified email claim. Workspace SAML sign-in and SCIM provisioning are temporarily unavailable. OIDC is configured by the deployment operator.",
  },
  {
    q: "Can we deploy AegisLease inside our own AWS, GCP, or Kubernetes VPC?",
    a: "Yes. Our Sovereign Self-Hosted deployment option ships with a production Kubernetes Helm chart (StatefulSets, PodDisruptionBudget, rolling zero-downtime migrations), hardened non-root Docker Compose images, and BYO Cloud KMS or Transit auto-unseal.",
  },
  {
    q: "How do micro-USD AI spend caps work without inspecting prompt contents?",
    a: "Each scoped proxy lease stores an estimated cost-per-request and total budget in micro-USD inside Redis. A single-threaded Lua script checks and increments projected spend atomically before forwarding the upstream call, blocking runaway agent loops with 429 SPEND_CAP_EXCEEDED.",
  },
];

function InteractiveSavingsCalculator({ annual }: { annual: boolean }) {
  const [teamSize, setTeamSize] = useState(12);

  const recommendedTier: PlanTier =
    teamSize <= 1
      ? "SPARK"
      : teamSize <= 5
        ? "WARD"
        : teamSize <= 15
          ? "SHIELD"
          : "CITADEL";

  const aegisMonthly = annual
    ? PLAN_PRICING[recommendedTier].annualMonthlyEquivalentUsd
    : PLAN_PRICING[recommendedTier].monthlyUsd;

  const perSeatVaultMonthly = teamSize * (annual ? 18 : 21);
  const perSeatDbBrokerMonthly = teamSize * (annual ? 65 : 70);
  const combinedStackMonthly = perSeatVaultMonthly + perSeatDbBrokerMonthly;

  const maxBar = Math.max(combinedStackMonthly, 250);
  const annualSavingsVsVault = Math.max(
    0,
    (perSeatVaultMonthly - aegisMonthly) * 12
  );
  const annualSavingsVsStack = Math.max(
    0,
    (combinedStackMonthly - aegisMonthly) * 12
  );
  const perEngineer =
    teamSize > 0 ? (aegisMonthly / teamSize).toFixed(2) : "0.00";

  const rows = [
    {
      label: `AegisLease ${recommendedTier.charAt(0) + recommendedTier.slice(1).toLowerCase()} (Vault + Dynamic SQL + AI Firewall)`,
      cost: aegisMonthly,
      sub: `$${perEngineer} / engineer / mo`,
      highlight: true,
    },
    {
      label: "Typical Per-Seat Secret Manager (Static Secrets Only)",
      cost: perSeatVaultMonthly,
      sub: `~$${annual ? 18 : 21} / user / mo`,
      highlight: false,
    },
    {
      label: "Typical Per-Seat Database Access Broker (SQL Proxy Only)",
      cost: perSeatDbBrokerMonthly,
      sub: `~$${annual ? 65 : 70} / user / mo`,
      highlight: false,
    },
    {
      label: "Combined Per-Seat Stack (Secret Vault + DB Broker)",
      cost: combinedStackMonthly,
      sub: "Illustrative combined subscription cost",
      highlight: false,
    },
  ];

  return (
    <div className="specular-card rounded-2xl border border-white/[0.12] bg-[#07070a] p-6 sm:p-8">
      <div className="grid gap-8 lg:grid-cols-12">
        {/* Left 5 Cols: Team Size Slider & Savings Summary */}
        <div className="flex flex-col justify-between space-y-6 lg:col-span-5">
          <div>
            <div className="inline-flex items-center gap-2 rounded-md border border-white/[0.12] bg-white/[0.03] px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-neutral-300">
              <Users className="h-3 w-3 text-white" />
              <span>Interactive Team Cost Estimator</span>
            </div>
            <h3 className="mt-3 text-xl font-semibold tracking-tight text-white sm:text-2xl">
              See what per-seat pricing actually costs your team.
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-neutral-400">
              Slide your engineering headcount to compare AegisLease&apos;s
              unified workspace rate against illustrative per-seat assumptions.
            </p>
          </div>

          <div className="space-y-3 rounded-xl border border-white/[0.09] bg-black/50 p-4">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-neutral-400">
                Engineering Team Size
              </span>
              <span className="rounded-md border border-white/15 bg-white/[0.08] px-2.5 py-0.5 font-mono text-sm font-bold text-white tabular-nums">
                {teamSize} {teamSize === 1 ? "engineer" : "engineers"}
              </span>
            </div>

            <input
              type="range"
              min={1}
              max={50}
              value={teamSize}
              onChange={(e) => setTeamSize(Number(e.target.value))}
              aria-label="Engineering team size"
              className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-white"
            />

            <div className="flex flex-wrap gap-1.5 pt-1">
              {[3, 12, 25, 50].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setTeamSize(preset)}
                  className={`rounded-md px-2.5 py-1 font-mono text-[10px] transition ${
                    teamSize === preset
                      ? "bg-white font-semibold text-neutral-950"
                      : "border border-white/10 bg-white/[0.03] text-neutral-400 hover:text-white"
                  }`}
                >
                  {preset} devs
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-white/20 bg-gradient-to-b from-white/[0.07] to-white/[0.02] p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-neutral-400">
              Estimated Annual Workspace Savings
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-2">
              <SmoothCounter
                value={annualSavingsVsVault}
                className="font-mono text-2xl font-bold text-white"
              />
              <span className="font-mono text-xs text-neutral-400">to</span>
              <SmoothCounter
                value={annualSavingsVsStack}
                className="font-mono text-2xl font-bold text-white"
              />
              <span className="font-mono text-xs text-neutral-400">/ yr</span>
            </div>
            <div className="mt-1 font-mono text-[11px] text-neutral-400">
              Matched tier:{" "}
              <strong className="text-white">{recommendedTier}</strong> ($
              {aegisMonthly}/mo flat)
            </div>
          </div>
        </div>

        {/* Right 7 Cols: Animated Bar Comparison */}
        <div className="flex flex-col justify-center space-y-4 lg:col-span-7">
          {rows.map((row) => {
            const widthPct = Math.max(
              row.cost === 0 ? 3 : 6,
              Math.min(100, (row.cost / maxBar) * 100)
            );
            return (
              <div
                key={row.label}
                className={`rounded-xl border p-4 transition ${
                  row.highlight
                    ? "border-white/30 bg-white/[0.05]"
                    : "border-white/[0.07] bg-black/40"
                }`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <div
                      className={`text-xs font-semibold ${
                        row.highlight ? "text-white" : "text-neutral-300"
                      }`}
                    >
                      {row.label}
                    </div>
                    <div className="font-mono text-[10px] text-neutral-500">
                      {row.sub}
                    </div>
                  </div>
                  <div className="font-mono text-base font-bold text-white">
                    <SmoothCounter value={row.cost} suffix="/mo" />
                  </div>
                </div>

                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <motion.div
                    initial={false}
                    animate={{ width: `${widthPct}%` }}
                    transition={{
                      type: "spring",
                      stiffness: 260,
                      damping: 28,
                    }}
                    className={`h-full rounded-full ${
                      row.highlight
                        ? "bg-white shadow-[0_0_16px_rgba(255,255,255,0.6)]"
                        : "bg-neutral-600"
                    }`}
                  />
                </div>
              </div>
            );
          })}
        </div>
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
    <div className="film-grain min-h-screen bg-canvas">
      <Navbar />

      <section className="relative overflow-hidden border-b border-line pb-20 pt-14 sm:pb-24 sm:pt-20">
        <div className="architectural-grid pointer-events-none absolute inset-0" />
        <InteractiveHeroField />

        <div className="relative mx-auto max-w-6xl px-4 sm:px-6">
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-wrap items-end justify-between gap-6"
          >
            <div className="max-w-2xl">
              <div className="font-mono text-xs text-neutral-400">
                WORKSPACE ALLOCATIONS
              </div>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-5xl">
                Flat workspace tiers. Zero{" "}
                <span className="font-display-serif font-normal italic">
                  per-seat tax.
                </span>
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-neutral-400">
                Every tier includes dynamic PostgreSQL role provisioning,
                Google, GitHub &amp; Microsoft OAuth, RAM-only CLI injection,
                and per-tenant SHA-256 audit chains.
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
                onClick={() => setAnnual(false)}
                className={`relative z-10 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors duration-200 ${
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
                onClick={() => setAnnual(true)}
                className={`relative z-10 flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors duration-200 ${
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
          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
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
                    ? `/dashboard?tab=billing&upgrade=${t.tier}&interval=${intervalParam}`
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
                    className={`flex h-full flex-col justify-between rounded-2xl border p-6 transition ${
                      t.featured
                        ? "featured-shield-card border-white/35"
                        : "specular-card border-white/[0.1] hover:border-white/20"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-lg font-semibold text-white">
                          {t.name}
                        </span>
                        {t.badge && (
                          <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-neutral-950">
                            {t.badge}
                          </span>
                        )}
                      </div>

                      <p className="mt-1 text-xs text-neutral-400">
                        {pricing.tagline}
                      </p>

                      <div className="mt-5 border-b border-white/[0.08] pb-5 tabular-nums">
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

                      <ul className="mt-5 space-y-2.5 text-xs text-neutral-300">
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
                          ? "bg-white text-neutral-950 shadow-[0_0_24px_rgba(255,255,255,0.18)] hover:bg-neutral-200"
                          : "border border-white/15 bg-white/[0.04] text-white hover:border-white/30 hover:bg-white/[0.08]"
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
              <p className="max-w-2xl text-xs leading-relaxed text-neutral-400 sm:text-sm">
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
                className="rounded-xl border border-white/15 bg-white/[0.05] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-white hover:text-black"
              >
                Self-Host Deployment Docs →
              </Link>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Interactive Team Cost Calculator + Industry Price Comparison Matrix */}
      <section className="border-b border-line py-20">
        <div className="mx-auto max-w-6xl space-y-12 px-4 sm:px-6">
          <InteractiveSavingsCalculator annual={annual} />

          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              Price &amp; architecture comparison across provider types
            </h2>
            <p className="mt-1.5 text-sm text-neutral-400">
              Other platforms bill per seat and split secret storage, database
              role brokering, and AI spend controls into separate subscriptions.
            </p>

            <div className="specular-card mt-6 overflow-x-auto rounded-2xl border border-white/[0.1] bg-[#07070a]">
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="border-b border-white/[0.09] bg-white/[0.02] font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                  <tr>
                    <th className="px-5 py-4 font-semibold text-neutral-300">
                      Dimension
                    </th>
                    <th className="bg-white/[0.04] px-5 py-4 font-semibold text-white">
                      AegisLease
                    </th>
                    <th className="px-5 py-4">Per-Seat Secret Managers</th>
                    <th className="px-5 py-4">Per-Seat DB Access Brokers</th>
                    <th className="px-5 py-4">Managed Enterprise Vaults</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] tabular-nums">
                  {PROVIDER_PRICE_MATRIX.map((row) => (
                    <tr key={row.dimension} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3.5 font-medium text-neutral-200">
                        {row.dimension}
                      </td>
                      <td className="bg-white/[0.03] px-5 py-3.5 font-mono font-semibold text-white">
                        {row.aegis}
                      </td>
                      {[
                        row.secretManagers,
                        row.dbBrokers,
                        row.enterpriseVaults,
                      ].map((cell, idx) => (
                        <td
                          key={idx}
                          className="px-5 py-3.5 font-mono text-neutral-400"
                        >
                          {cell === false ? (
                            <Minus className="h-3.5 w-3.5 text-neutral-600" />
                          ) : (
                            cell
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* Detailed Tier Specification Matrix */}
      <section className="border-b border-line py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Detailed plan specifications
          </h2>
          <div className="specular-card mt-8 overflow-x-auto rounded-2xl border border-white/[0.1] bg-[#07070a]">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-white/[0.09] bg-white/[0.02] font-mono text-[11px] uppercase tracking-wider text-neutral-400">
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
              <tbody className="divide-y divide-white/[0.06] tabular-nums">
                {MATRIX_ROWS.map((row) => (
                  <tr key={row.feature} className="hover:bg-white/[0.015]">
                    <td className="px-5 py-3.5 font-medium text-neutral-200">
                      {row.feature}
                    </td>
                    {[row.spark, row.ward, row.shield, row.citadel].map(
                      (val, idx) => (
                        <td
                          key={idx}
                          className="px-5 py-3.5 font-mono text-neutral-300"
                        >
                          {val === true ? (
                            <Check className="h-4 w-4 text-white" />
                          ) : val === false ? (
                            <Minus className="h-3.5 w-3.5 text-neutral-600" />
                          ) : (
                            val
                          )}
                        </td>
                      )
                    )}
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
                  className="specular-card overflow-hidden rounded-2xl border border-white/[0.1] bg-[#07070a]"
                >
                  <button
                    type="button"
                    onClick={() => setOpenFaq(open ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-medium text-white transition hover:bg-white/[0.02]"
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
                        <div className="border-t border-white/[0.06] px-5 py-4 text-xs leading-relaxed text-neutral-400">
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
