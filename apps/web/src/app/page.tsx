"use client";

import React, { useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { Check, Copy, ArrowRight } from "lucide-react";
import { PLAN_QUOTAS, type PlanTier } from "@aegislease/shared";
import { Navbar } from "@/components/navbar";
import { LiveSqlSandbox } from "@/components/live-sql-sandbox";
import { NoirBeamCanvas } from "@/components/visual-effects";
import { NoirArchitectureBento } from "@/components/noir-bento";
import { AegisLogoMark } from "@/components/aegis-logos";

const HERO_COMMANDS = [
  {
    id: "cli",
    label: "RAM-Only CLI",
    cmd: "npx aegislease run --project core --env prod --db -- npm start",
    note: "Injects decrypted secrets + dynamic DATABASE_URL into child RAM. Auto-revokes on Ctrl+C.",
  },
  {
    id: "proxy",
    label: "Scoped API Proxy",
    cmd: "curl https://api.aegislease.dev/api/proxy/lse_pxy_9k2m/v1/chat/completions",
    note: "Enforces atomic Redis Lua request quotas without exposing your real sk_live key.",
  },
  {
    id: "burn",
    label: "One-Time Burn Share",
    cmd: "npx aegislease burn --ttl 15m --file ./staging.key",
    note: "Creates a WhatsApp/Slack bot-safe link shredded via atomic Redis GETDEL on first view.",
  },
] as const;

const TIERS: Array<{
  tier: PlanTier;
  name: string;
  monthlyUsd: number;
  annualUsd: number;
  summary: string;
  badge?: string;
  featured?: boolean;
  features: string[];
}> = [
  {
    tier: "SPARK",
    name: "Spark",
    monthlyUsd: 0,
    annualUsd: 0,
    summary: "For solo developers, OSS & hackathons",
    features: [
      `${PLAN_QUOTAS.SPARK.maxProjects} encrypted projects`,
      `${PLAN_QUOTAS.SPARK.maxDbTargets} dynamic PostgreSQL target`,
      "Up to 1 hour lease TTL",
      "RAM-only CLI + Burn-After-Reading",
      "Per-tenant SHA-256 audit log",
    ],
  },
  {
    tier: "WARD",
    name: "Ward",
    monthlyUsd: 19,
    annualUsd: 15,
    summary: "For early-stage startups & contractors",
    features: [
      `${PLAN_QUOTAS.WARD.maxProjects} encrypted projects`,
      `${PLAN_QUOTAS.WARD.maxDbTargets} dynamic PostgreSQL targets`,
      "Up to 4 hours lease TTL",
      `Up to ${PLAN_QUOTAS.WARD.maxSeats} team RBAC seats`,
      "Scoped API Proxy (Redis Lua Quotas)",
    ],
  },
  {
    tier: "SHIELD",
    name: "Shield",
    monthlyUsd: 49,
    annualUsd: 39,
    summary: "For production engineering teams",
    badge: "Most Popular",
    featured: true,
    features: [
      `${PLAN_QUOTAS.SHIELD.maxProjects} encrypted projects`,
      `${PLAN_QUOTAS.SHIELD.maxDbTargets} dynamic PostgreSQL targets`,
      "Up to 24 hours lease TTL",
      `Up to ${PLAN_QUOTAS.SHIELD.maxSeats} team RBAC seats`,
      "Zero-Re-Encryption Master KEK Rotation",
      "Real-time SSE Audit Stream & Emergency Kill Switch",
    ],
  },
  {
    tier: "CITADEL",
    name: "Citadel",
    monthlyUsd: 149,
    annualUsd: 119,
    summary: "For high-compliance & regulated orgs",
    features: [
      "Unlimited projects & environments",
      "Unlimited PostgreSQL targets",
      "Up to 7 days custom lease TTL",
      "Unlimited RBAC seats & CLI PATs",
      "Dedicated cluster & external KMS integration",
    ],
  },
];

function HeroCommandWorkbench() {
  const [activeId, setActiveId] = useState<"cli" | "proxy" | "burn">("cli");
  const [copied, setCopied] = useState(false);

  const active =
    HERO_COMMANDS.find((c) => c.id === activeId) ?? HERO_COMMANDS[0];

  const handleCopy = () => {
    navigator.clipboard.writeText(active.cmd);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="specular-card mx-auto mt-10 max-w-3xl overflow-hidden rounded-2xl border border-white/[0.12] bg-[#070709]/95 text-left shadow-[0_24px_70px_rgba(0,0,0,0.85)] backdrop-blur-xl">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-white/[0.02] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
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

      <div className="border-t border-white/[0.06] bg-black/40 px-5 py-2.5 text-xs text-neutral-400">
        {active.note}
      </div>
    </div>
  );
}

export default function LandingPage() {
  const [annual, setAnnual] = useState(true);

  return (
    <div className="film-grain min-h-screen bg-canvas">
      <Navbar />

      {/* ====================================================================
          HERO SECTION
         ==================================================================== */}
      <section className="relative overflow-hidden border-b border-line">
        <NoirBeamCanvas />

        <div className="relative mx-auto max-w-5xl px-4 pb-20 pt-16 text-center sm:px-6 sm:pb-28 sm:pt-24">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45 }}
          >
            <div className="inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-white/[0.04] px-4 py-1.5 font-mono text-[11px] text-neutral-300 backdrop-blur-md">
              <AegisLogoMark className="h-3.5 w-3.5" />
              <span>AES-256-GCM Envelope</span>
              <span className="text-neutral-600">·</span>
              <span>Dynamic PG Roles</span>
              <span className="text-neutral-600">·</span>
              <span>SHA-256 Audit Chain</span>
            </div>

            <h1 className="mx-auto mt-7 max-w-4xl bg-gradient-to-b from-white via-white to-neutral-400 bg-clip-text text-4xl font-semibold tracking-[-0.035em] text-transparent sm:text-7xl sm:leading-[1.03]">
              Secrets that{" "}
              <span className="font-display-serif font-normal italic text-white">
                evaporate
              </span>{" "}
              when the clock hits zero.
            </h1>

            <p className="mx-auto mt-6 max-w-2xl text-sm leading-relaxed text-neutral-400 sm:text-base">
              Eliminate permanent{" "}
              <code className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-xs text-neutral-200">
                .env
              </code>{" "}
              files and shared root passwords. AegisLease mints short-lived
              PostgreSQL roles, meters OpenAI & Stripe keys behind atomic Redis
              Lua scripts, and severs live sessions on command.
            </p>

            <div className="mt-9 flex flex-wrap items-center justify-center gap-3.5">
              <Link
                href="/register"
                className="inline-flex items-center gap-2 rounded-full bg-white px-7 py-3 text-xs font-semibold text-neutral-950 shadow-[0_0_30px_rgba(255,255,255,0.22)] transition hover:bg-neutral-200"
              >
                <span>Start Building Free</span>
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
        </div>
      </section>

      {/* ====================================================================
          LIVE ZERO-LOGIN POSTGRESQL SANDBOX (Restrained Monochrome Header)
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
                Provision a real 45-second database user below—run{" "}
                <code className="font-mono text-xs text-neutral-200">SELECT</code>,
                watch{" "}
                <code className="font-mono text-xs text-neutral-200">DELETE</code>{" "}
                fail at the wire, and trigger the Kill Switch.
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
              02 / System Architecture
            </div>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
              Engineered from cryptographic{" "}
              <span className="font-display-serif font-normal italic">
                first principles.
              </span>
            </h2>
            <p className="mt-2 text-sm text-neutral-400">
              Interact with every subsystem below—test Master KEK rotation,
              simulate Redis Lua proxy calls, and inspect our zero-disk process
              model.
            </p>
          </div>

          <NoirArchitectureBento />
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
                03 / Workspace Allocations
              </div>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
                Plans that scale with your{" "}
                <span className="font-display-serif font-normal italic">
                  security posture.
                </span>
              </h2>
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
                  -20%
                </span>
              </button>
            </div>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {TIERS.map((t) => {
              const price = annual ? t.annualUsd : t.monthlyUsd;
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

                    <p className="mt-1 text-xs text-neutral-400">{t.summary}</p>

                    <div className="mt-5 flex items-baseline gap-1 border-b border-white/[0.08] pb-5">
                      <span className="text-3xl font-bold tracking-tight text-white">
                        ${price}
                      </span>
                      <span className="text-xs text-neutral-400">
                        {price === 0 ? "/ forever" : "/ workspace / mo"}
                      </span>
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
                    href="/register"
                    className={`mt-8 block rounded-xl py-2.5 text-center text-xs font-semibold transition ${
                      t.featured
                        ? "bg-white text-neutral-950 shadow-[0_0_24px_rgba(255,255,255,0.18)] hover:bg-neutral-200"
                        : "border border-white/15 bg-white/[0.04] text-white hover:border-white/30 hover:bg-white/[0.08]"
                    }`}
                  >
                    {price === 0 ? "Start Free on Spark" : `Choose ${t.name}`}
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
              — Zero-Trust Ephemeral Secret & Database Broker
            </span>
          </div>

          <div className="flex items-center gap-2 font-mono text-[11px] text-neutral-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>All cryptographic subsystems nominal</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
