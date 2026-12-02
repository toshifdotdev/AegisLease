"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Minus, ChevronDown, ChevronUp, Server } from "lucide-react";
import { PLAN_PRICING, PLAN_QUOTAS, type PlanTier } from "@aegislease/shared";
import { Navbar } from "@/components/navbar";
import { SiteFooter } from "@/components/site-footer";
import { InteractiveHeroField } from "@/components/visual-effects";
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
      "Google, GitHub & Microsoft OAuth + TOTP 2FA",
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
    badge: "Most Popular",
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
      "Unlimited projects, secrets & PostgreSQL targets",
      "Up to 7-day custom lease TTLs + Dead-Man's Switch",
      "Enterprise W3C SAML 2.0 SSO & Custom OIDC PKCE",
      "RFC 7644 SCIM 2.0 automated user provisioning",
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
    citadel: "Unlimited",
  },
  {
    feature: "Encrypted Projects",
    spark: "2",
    ward: "5",
    shield: "20",
    citadel: "Unlimited",
  },
  {
    feature: "Secrets per Project",
    spark: "25",
    ward: "150",
    shield: "1,000",
    citadel: "Unlimited",
  },
  {
    feature: "Dynamic PostgreSQL Targets",
    spark: "1 target",
    ward: "3 targets",
    shield: "10 targets",
    citadel: "Unlimited",
  },
  {
    feature: "Maximum Ephemeral Lease TTL",
    spark: "1 hour",
    ward: "4 hours",
    shield: "24 hours",
    citadel: "7 days",
  },
  {
    feature: "Google, GitHub & Microsoft OAuth + 2FA",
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
    feature: "Enterprise SAML 2.0 & Custom OIDC Federation",
    spark: false,
    ward: false,
    shield: false,
    citadel: true,
  },
  {
    feature: "RFC 7644 SCIM 2.0 Directory Provisioning",
    spark: false,
    ward: false,
    shield: false,
    citadel: true,
  },
];

const CATEGORY_COMPARISON = [
  {
    capability: "Per-Tenant AES-256-GCM Envelope Vault",
    aegis: "Included",
    staticVaults: "Shared Keyring",
    pamGateways: false,
  },
  {
    capability: "Dynamic PostgreSQL Roles + Active PID Kill",
    aegis: "All Plans (incl. Free)",
    staticVaults: "Enterprise Add-on",
    pamGateways: "Included",
  },
  {
    capability: "AI-Agent API Proxy + Micro-USD Spend Caps",
    aegis: "Built-in (Redis Lua)",
    staticVaults: false,
    pamGateways: false,
  },
  {
    capability: "Native Zero-Secret MCP Server (stdio + HTTP)",
    aegis: "Built-in",
    staticVaults: "Read-only / None",
    pamGateways: false,
  },
  {
    capability: "Canary Honey-Secrets + Auto Kill Switch",
    aegis: "Built-in",
    staticVaults: false,
    pamGateways: false,
  },
  {
    capability: "15-Engineer Team Cost (Dynamic DB + KEK)",
    aegis: "$59 / mo (annual)",
    staticVaults: "$270 to $320+ / mo",
    pamGateways: "$1,050+ / mo",
  },
] as const;

const FAQS = [
  {
    q: "Why does AegisLease charge flat workspace tiers instead of per-seat pricing?",
    a: "Per-seat pricing penalizes security adoption: teams avoid inviting contractors or junior engineers to save seat fees and fall back to sharing credentials over chat. Flat workspace allocations give your whole team RBAC, 2FA, and audit visibility at one predictable monthly number.",
  },
  {
    q: "Are Google, GitHub, and Microsoft sign-in available on the free Spark tier?",
    a: "Yes. Google OAuth, GitHub OAuth, Microsoft OAuth, email/password, and RFC 6238 TOTP two-factor authentication are included free on every tier, including Spark. Custom corporate SAML 2.0 Identity Providers, dedicated OIDC federation, and automated SCIM 2.0 lifecycle provisioning are gated to the Citadel plan.",
  },
  {
    q: "Can we deploy AegisLease inside our own AWS, GCP, or Kubernetes VPC?",
    a: "Yes. Our Sovereign Self-Hosted deployment option ships with a production Kubernetes Helm chart (StatefulSets, PodDisruptionBudget, rolling zero-downtime migrations), hardened non-root Docker Compose images, and BYO Cloud KMS or Transit auto-unseal.",
  },
  {
    q: "How do micro-USD AI spend caps work without inspecting prompt contents?",
    a: "Each scoped proxy lease stores an estimated cost-per-request and total budget in micro-USD inside Redis. A single-threaded Lua script checks and increments projected spend atomically in 0.38ms before forwarding the upstream call, blocking runaway agent loops with 429 SPEND_CAP_EXCEEDED.",
  },
];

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

      <section className="relative overflow-hidden border-b border-line pb-20 pt-16 sm:pb-24 sm:pt-20">
        <div className="architectural-grid pointer-events-none absolute inset-0" />
        <InteractiveHeroField />

        <div className="relative mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-6">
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

            <div className="inline-flex items-center rounded-xl border border-white/15 bg-[#09090b] p-1">
              <button
                type="button"
                onClick={() => setAnnual(false)}
                className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition ${
                  !annual
                    ? "bg-white text-neutral-950"
                    : "text-neutral-400 hover:text-white"
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setAnnual(true)}
                className={`flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition ${
                  annual
                    ? "bg-white text-neutral-950"
                    : "text-neutral-400 hover:text-white"
                }`}
              >
                <span>Annual</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                    annual
                      ? "bg-neutral-950 text-white"
                      : "bg-white/15 text-neutral-200"
                  }`}
                >
                  -20%
                </span>
              </button>
            </div>
          </div>

          {/* 4 Cloud SaaS Tier Cards */}
          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {TIERS.map((t) => {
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
                <div
                  key={t.tier}
                  className={`flex flex-col justify-between rounded-2xl border p-6 transition ${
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
                      <div className="flex items-baseline gap-1">
                        <span className="text-3xl font-bold tracking-tight text-white">
                          ${price}
                        </span>
                        <span className="text-xs text-neutral-400">
                          {price === 0 ? "/ forever" : "/ workspace / mo"}
                        </span>
                      </div>
                      {price > 0 && (
                        <div className="mt-1 font-mono text-[10px] text-neutral-500">
                          {annual
                            ? `Billed $${pricing.annualTotalUsd}/yr via Dodo Payments`
                            : "Billed monthly · switch to annual anytime"}
                        </div>
                      )}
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
                </div>
              );
            })}
          </div>

          {/* 5th Plan: Sovereign Self-Hosted VPC / Kubernetes Cluster */}
          <div className="specular-card mt-6 flex flex-col justify-between gap-6 rounded-2xl border border-white/[0.14] bg-[#07070a] p-6 sm:flex-row sm:items-center sm:p-8">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-neutral-300">
                <Server className="h-3.5 w-3.5 text-white" />
                <span>Sovereign Self-Hosted &amp; Dedicated VPC</span>
              </div>
              <h2 className="text-xl font-semibold text-white">
                Run AegisLease inside your own Kubernetes cluster or air-gapped VPC
              </h2>
              <p className="max-w-2xl text-xs leading-relaxed text-neutral-400 sm:text-sm">
                Deploy with our official Helm chart (<code className="font-mono text-neutral-200">charts/aegislease</code>)
                or hardened multi-stage Docker images, bring your own root KMS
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
          </div>
        </div>
      </section>

      {/* Full Feature Matrix */}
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

      {/* Architecture Category Comparison */}
      <section className="border-b border-line py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            How AegisLease compares by category
          </h2>
          <p className="mt-1.5 text-sm text-neutral-400">
            Consolidate static secret sync, dynamic SQL role brokering, and AI
            API spend firewalls into one platform.
          </p>

          <div className="specular-card mt-8 overflow-x-auto rounded-2xl border border-white/[0.1] bg-[#07070a]">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b border-white/[0.09] bg-white/[0.02] font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                <tr>
                  <th className="px-5 py-4 font-semibold text-neutral-300">
                    Dimension
                  </th>
                  <th className="px-5 py-4 font-semibold text-white">
                    AegisLease
                  </th>
                  <th className="px-5 py-4">Static Cloud Vaults</th>
                  <th className="px-5 py-4">Legacy PAM Gateways</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] tabular-nums">
                {CATEGORY_COMPARISON.map((row) => (
                  <tr key={row.capability} className="hover:bg-white/[0.02]">
                    <td className="px-5 py-3.5 font-medium text-neutral-200">
                      {row.capability}
                    </td>
                    <td className="px-5 py-3.5 font-mono font-semibold text-white">
                      {row.aegis}
                    </td>
                    {[row.staticVaults, row.pamGateways].map((c, idx) => (
                      <td
                        key={idx}
                        className="px-5 py-3.5 font-mono text-neutral-400"
                      >
                        {c === false ? (
                          <Minus className="h-3.5 w-3.5 text-neutral-600" />
                        ) : (
                          c
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Structured FAQ */}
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
                  className="specular-card rounded-2xl border border-white/[0.1] bg-[#07070a]"
                >
                  <button
                    type="button"
                    onClick={() => setOpenFaq(open ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-medium text-white"
                  >
                    <span>{item.q}</span>
                    {open ? (
                      <ChevronUp className="h-4 w-4 shrink-0 text-neutral-400" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-neutral-400" />
                    )}
                  </button>
                  {open && (
                    <div className="border-t border-white/[0.06] px-5 py-4 text-xs leading-relaxed text-neutral-400">
                      {item.a}
                    </div>
                  )}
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
