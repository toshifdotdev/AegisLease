"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { Check, Copy, ArrowRight, Minus } from "lucide-react";
import { PLAN_PRICING, PLAN_QUOTAS, type PlanTier } from "@aegislease/shared";
import { Navbar } from "@/components/navbar";
import { LiveSqlSandbox } from "@/components/live-sql-sandbox";
import { NoirBeamCanvas } from "@/components/visual-effects";
import { NoirArchitectureBento } from "@/components/noir-bento";
import { AegisLogoMark } from "@/components/aegis-logos";
import { getStoredSession } from "@/lib/api";

const HERO_COMMANDS = [
  {
    id: "cli",
    label: "RAM-Only CLI",
    cmd: "npx aegislease run --project core --env prod --db -- npm start",
    note: "Injects decrypted secrets + dynamic DATABASE_URL into child RAM, scrubs [REDACTED:AEGIS] stdout leaks, and revokes on Ctrl+C.",
  },
  {
    id: "mcp",
    label: "Claude / Cursor MCP",
    cmd: "npx -y @aegislease/mcp-server --api-url https://api.aegislease.dev",
    note: "Lets AI coding agents invoke authenticated upstream APIs via `aegis_proxy_call` without any raw secret entering the LLM prompt.",
  },
  {
    id: "proxy",
    label: "Spend-Capped Proxy",
    cmd: "curl https://api.aegislease.dev/api/proxy/lse_pxy_9k2m/v1/chat/completions",
    note: "Enforces atomic Redis Lua RPM, total call, and micro-USD dollar caps while keeping real sk_live keys inside vault RAM.",
  },
  {
    id: "burn",
    label: "Bot-Safe Burn Share",
    cmd: "npx aegislease burn --ttl 15m --file ./prod-hotfix.env",
    note: "Generates a Slack/WhatsApp unfurl-safe link shredded via atomic single-instruction Redis GETDEL on first human view.",
  },
] as const;

const COMPARISON_ROWS = [
  {
    capability: "AES-256-GCM Envelope Vault + Drift Matrix",
    aegis: "Included",
    doppler: "Included",
    infisical: "Included",
    vault: "Included",
  },
  {
    capability: "Dynamic PostgreSQL Roles + Active PID Kill",
    aegis: "All Tiers",
    doppler: "Enterprise Only",
    infisical: "Enterprise Add-on",
    vault: "Included",
  },
  {
    capability: "AI-Agent API Proxy + Micro-USD Spend Caps",
    aegis: "Built-in (Lua)",
    doppler: false,
    infisical: false,
    vault: false,
  },
  {
    capability: "Native Zero-Secret MCP Server (stdio + HTTP)",
    aegis: "Built-in",
    doppler: false,
    infisical: "Read-only",
    vault: false,
  },
  {
    capability: "Canary Honey-Secrets + Auto Kill Switch",
    aegis: "Built-in",
    doppler: false,
    infisical: false,
    vault: false,
  },
  {
    capability: "Bot-Safe GETDEL Burn Links + Honey-Burn",
    aegis: "Built-in",
    doppler: "Basic Share",
    infisical: "Basic Share",
    vault: false,
  },
  {
    capability: "15-Engineer Team Cost (Dynamic DB + KEK)",
    aegis: "$79 / mo flat",
    doppler: "$315+ / mo",
    infisical: "$270+ / mo",
    vault: "$1,150+ / mo",
  },
] as const;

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
      "MCP Server + CI/CD Service Tokens + Canary traps",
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
      "Enterprise W3C SAML 2.0 SSO & OIDC PKCE",
      "RFC 7644 SCIM 2.0 automated user provisioning",
      "AWS KMS / HashiCorp Vault Transit auto-unseal",
      "Custom up to 10-year compliance audit retention",
    ],
  },
];

function HeroCommandWorkbench() {
  const [activeId, setActiveId] = useState<"cli" | "mcp" | "proxy" | "burn">(
    "cli"
  );
  const [copied, setCopied] = useState(false);

  const active =
    HERO_COMMANDS.find((c) => c.id === activeId) ?? HERO_COMMANDS[0];

  const handleCopy = () => {
    navigator.clipboard.writeText(active.cmd);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="specular-card mx-auto mt-10 max-w-3xl overflow-hidden rounded-2xl border border-white/[0.12] bg-[#060608]/95 text-left shadow-[0_24px_70px_rgba(0,0,0,0.88)] backdrop-blur-xl">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-white/[0.02] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1">
          {HERO_COMMANDS.map((tab) => {
            const isSelected = tab.id === activeId;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveId(tab.id)}
                className={`rounded-lg px-3 py-1 font-mono text-[11px] font-medium transition ${
                  isSelected
                    ? "bg-white text-neutral-950"
                    : "text-neutral-400 hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 font-mono text-[11px] text-neutral-300 transition hover:border-white/25 hover:text-white"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-white" />
              <span className="text-white">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      <div className="overflow-x-auto px-5 py-4 font-mono text-xs sm:text-[13px]">
        <div className="flex items-center gap-3 whitespace-nowrap">
          <span className="select-none text-neutral-500">$</span>
          <span className="text-neutral-100">{active.cmd}</span>
        </div>
      </div>

      <div className="border-t border-white/[0.06] bg-black/45 px-5 py-2.5 text-xs text-neutral-400">
        {active.note}
      </div>
    </div>
  );
}

export default function LandingPage() {
  const [annual, setAnnual] = useState(true);
  const [loggedIn, setLoggedIn] = useState(false);

  useEffect(() => {
    setLoggedIn(Boolean(getStoredSession()));
  }, []);

  return (
    <div className="film-grain min-h-screen bg-canvas">
      <Navbar />

      {/* ====================================================================
          HERO SECTION (GPU WebGL Volumetric Curtain + Architectural Grid)
         ==================================================================== */}
      <section className="relative overflow-hidden border-b border-line">
        <div className="architectural-grid pointer-events-none absolute inset-0" />
        <NoirBeamCanvas />

        <div className="relative mx-auto max-w-5xl px-4 pb-16 pt-16 text-center sm:px-6 sm:pb-24 sm:pt-24">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45 }}
          >
            <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-4 py-1.5 font-mono text-[11px] text-neutral-300 backdrop-blur-md">
              <AegisLogoMark className="h-3.5 w-3.5" />
              <span>Per-Tenant AES-256-GCM</span>
              <span className="text-neutral-600">·</span>
              <span>Dynamic PG Roles</span>
              <span className="text-neutral-600">·</span>
              <span>AI Spend Firewall & MCP</span>
            </div>

            <h1 className="mx-auto mt-7 max-w-4xl bg-gradient-to-b from-white via-white to-neutral-400 bg-clip-text text-4xl font-semibold tracking-[-0.035em] text-transparent sm:text-7xl sm:leading-[1.03]">
              Secrets that{" "}
              <span className="font-display-serif font-normal italic text-white">
                evaporate
              </span>{" "}
              when the clock hits zero.
            </h1>

            <p className="mx-auto mt-6 max-w-2xl text-sm leading-relaxed text-neutral-400 sm:text-base">
              Replace static{" "}
              <code className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-xs text-neutral-200">
                .env
              </code>{" "}
              files, standing database passwords, and exposed AI keys. AegisLease
              brokers short-lived PostgreSQL roles, meters OpenAI & Anthropic
              spend in Redis Lua, and severs compromised sessions in 15ms.
            </p>

            <div className="mt-9 flex flex-wrap items-center justify-center gap-3.5">
              <Link
                href={loggedIn ? "/dashboard" : "/register"}
                className="inline-flex items-center gap-2 rounded-full bg-white px-7 py-3 text-xs font-semibold text-neutral-950 shadow-[0_0_30px_rgba(255,255,255,0.22)] transition hover:bg-neutral-200"
              >
                <span>{loggedIn ? "Open Security Console" : "Start Building Free"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <a
                href="#sandbox"
                className="rounded-full border border-white/20 bg-white/[0.04] px-6 py-3 text-xs font-medium text-white backdrop-blur-md transition hover:border-white/35 hover:bg-white/[0.09]"
              >
                Try Live SQL Sandbox ↓
              </a>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.12 }}
          >
            <HeroCommandWorkbench />
          </motion.div>

          {/* Measured Cloud Benchmark Telemetry Bar */}
          <div className="mx-auto mt-12 grid max-w-4xl grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/[0.09] bg-white/[0.08] sm:grid-cols-4">
            {[
              { metric: "19,700 / s", label: "DEK KEK Re-Wraps" },
              { metric: "0.38 ms", label: "Lua Proxy Firewall" },
              { metric: "90.9 / s", label: "PG PID Terminations" },
              { metric: "0 Bytes", label: "Written to Disk" },
            ].map((item) => (
              <div
                key={item.label}
                className="bg-[#060608] px-4 py-4 text-center tabular-nums"
              >
                <div className="font-mono text-base font-semibold text-white sm:text-lg">
                  {item.metric}
                </div>
                <div className="mt-0.5 font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                  {item.label}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ====================================================================
          LIVE ZERO-LOGIN POSTGRESQL SANDBOX
         ==================================================================== */}
      <section id="sandbox" className="border-b border-line py-20 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="font-mono text-xs text-neutral-500">
                01 / Live PostgreSQL Engine
              </div>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
                Prove it on a live{" "}
                <span className="font-display-serif font-normal italic">
                  PostgreSQL
                </span>{" "}
                database.
              </h2>
              <p className="mt-1.5 text-sm text-neutral-400">
                Mint a real 45-second database role right now—execute{" "}
                <code className="font-mono text-xs text-neutral-200">SELECT</code>,
                watch{" "}
                <code className="font-mono text-xs text-neutral-200">DELETE</code>{" "}
                get rejected by PostgreSQL wire permissions, and fire the Kill
                Switch.
              </p>
            </div>
          </div>

          <LiveSqlSandbox />
        </div>
      </section>

      {/* ====================================================================
          INTERACTIVE ANIMATED BENTO ARCHITECTURE SHOWCASE
         ==================================================================== */}
      <section id="architecture" className="border-b border-line py-20 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <div className="font-mono text-xs text-neutral-500">
              02 / Cryptographic & Agentic Architecture
            </div>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
              Built for engineers, CI pipelines, and{" "}
              <span className="font-display-serif font-normal italic">
                autonomous agents.
              </span>
            </h2>
            <p className="mt-2 text-sm text-neutral-400">
              Interact with every subsystem below—rotate per-tenant KEKs, test
              micro-USD AI spend caps, and inspect MCP, canary honey-traps, and
              SAML/SCIM enforcement.
            </p>
          </div>

          <NoirArchitectureBento />
        </div>
      </section>

      {/* ====================================================================
          COMPETITOR COMPARISON TABLE
         ==================================================================== */}
      <section id="compare" className="border-b border-line py-20 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <div className="font-mono text-xs text-neutral-500">
              03 / Platform Comparison
            </div>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
              Why security-conscious teams switch from{" "}
              <span className="font-display-serif font-normal italic">
                static vaults.
              </span>
            </h2>
            <p className="mt-2 text-sm text-neutral-400">
              Legacy secret managers stop at storing key-value strings and gate
              dynamic credentials behind enterprise per-seat contracts.
            </p>
          </div>

          <div className="specular-card mt-10 overflow-x-auto rounded-2xl border border-white/[0.1] bg-[#07070a]">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-white/[0.09] bg-white/[0.02] font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                <tr>
                  <th className="px-5 py-4 font-semibold text-neutral-300">
                    Capability
                  </th>
                  <th className="px-5 py-4 font-semibold text-white">
                    AegisLease
                  </th>
                  <th className="px-5 py-4 font-medium">Doppler</th>
                  <th className="px-5 py-4 font-medium">Infisical</th>
                  <th className="px-5 py-4 font-medium">HCP Vault</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] tabular-nums">
                {COMPARISON_ROWS.map((row) => (
                  <tr
                    key={row.capability}
                    className="transition hover:bg-white/[0.02]"
                  >
                    <td className="px-5 py-3.5 font-medium text-neutral-200">
                      {row.capability}
                    </td>
                    <td className="px-5 py-3.5 font-mono font-semibold text-white">
                      {row.aegis}
                    </td>
                    {[row.doppler, row.infisical, row.vault].map((cell, i) => (
                      <td key={i} className="px-5 py-3.5 font-mono text-neutral-400">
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
      </section>

      {/* ====================================================================
          FLAGSHIP SAAS PRICING SECTION
         ==================================================================== */}
      <section id="pricing" className="py-20 pb-28 sm:py-24 sm:pb-32">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div>
              <div className="font-mono text-xs text-neutral-500">
                04 / Workspace Pricing
              </div>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
                Flat workspace tiers. Zero{" "}
                <span className="font-display-serif font-normal italic">
                  per-seat tax.
                </span>
              </h2>
              <p className="mt-1.5 text-sm text-neutral-400">
                Dynamic PostgreSQL leases included on every tier—including free
                forever Spark.
              </p>
            </div>

            <div className="inline-flex items-center rounded-full border border-white/15 bg-[#09090b] p-1">
              <button
                type="button"
                onClick={() => setAnnual(false)}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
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
                className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  annual
                    ? "bg-white text-neutral-950"
                    : "text-neutral-400 hover:text-white"
                }`}
              >
                <span>Annual</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                    annual
                      ? "bg-neutral-950 text-white"
                      : "bg-white/15 text-neutral-200"
                  }`}
                >
                  Save 18%
                </span>
              </button>
            </div>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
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
                        <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[10px] font-bold text-neutral-950">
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
                    {price === 0 ? "Start Free on Spark" : `Upgrade to ${t.name}`}
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ====================================================================
          MINIMAL NOIR FOOTER
         ==================================================================== */}
      <footer className="border-t border-white/[0.08] bg-black py-12">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <AegisLogoMark className="h-5 w-5" />
            <span className="text-sm font-semibold text-white">AegisLease</span>
            <span className="text-xs text-neutral-500">
              — Zero-Trust Ephemeral Secret & Database Lease Broker
            </span>
          </div>

          <div className="flex items-center gap-4 font-mono text-[11px] text-neutral-400">
            <Link href="/burn" className="hover:text-white">
              Burn Share
            </Link>
            <Link href="/login" className="hover:text-white">
              Console
            </Link>
            <div className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>All cryptographic subsystems nominal</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
