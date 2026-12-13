"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { MinuteKey } from "@/components/minute-key";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  Copy,
  ArrowRight,
  KeyRound,
  Database,
  Cpu,
  ShieldAlert,
  Terminal,
  GitBranch,
} from "lucide-react";
import { PLAN_PRICING, type PlanTier } from "@aegislease/shared";
import { Navbar } from "@/components/navbar";
import { SiteFooter } from "@/components/site-footer";
import { LiveSqlSandbox } from "@/components/live-sql-sandbox";
import "./landing.css";
import { SpotlightCard } from "@/components/visual-effects";
import { AnimatedPrice } from "@/components/motion-primitives";
import { NoirArchitectureBento } from "@/components/noir-bento";
import { getStoredSession } from "@/lib/api";

const HERO_COMMANDS = [
  {
    id: "cli",
    label: "RAM-Only CLI",
    cmd: "npx aegislease run --project core --env prod --db -- npm start",
    note: "Start your app with secrets and a temporary DATABASE_URL in memory. Press Ctrl+C to revoke access.",
  },
  {
    id: "mcp",
    label: "MCP Agent Server",
    cmd: "npx -y @aegislease/mcp-server --api-url https://api.aegislease.dev",
    note: "Lets autonomous coding agents call authenticated upstream APIs via aegis_proxy_call without placing raw secrets in the prompt context.",
  },
  {
    id: "proxy",
    label: "Agent API Proxy",
    cmd: "curl -H 'X-Aegis-Proxy-Token: lse_pxy_9k2m' https://api.aegislease.dev/api/proxy/v1/chat/completions",
    note: "Enforces RPM, a total request quota and a spend cap metered on real token usage in one Redis Lua call, while real API keys stay in the vault.",
  },
  {
    id: "burn",
    label: "One-Time Burn Link",
    cmd: "npx aegislease burn --ttl 15m --file ./prod-hotfix.env",
    note: "Share a file with a link that expires after 15 minutes or when the recipient opens it, whichever comes first.",
  },
] as const;

const LIFECYCLE_STAGES = [
  {
    step: "01",
    title: "Authenticate",
    detail: "CLI, CI service token, or MCP agent requests scoped access",
    icon: KeyRound,
  },
  {
    step: "02",
    title: "Decrypt in memory",
    detail: "Per-org KEK unwraps 256-bit DEK strictly in volatile RAM",
    icon: Cpu,
  },
  {
    step: "03",
    title: "Grant access",
    detail: "CREATE ROLE VALID UNTIL or Redis Lua request firewall",
    icon: Database,
  },
  {
    step: "04",
    title: "Revoke access",
    detail: "pg_terminate_backend(pid) plus SHA-256 audit block",
    icon: ShieldAlert,
  },
] as const;

const INTEGRATION_ROOMS = [
  {
    title: "Local Engineering Workstations",
    badge: "@aegislease/cli",
    icon: Terminal,
    summary:
      "Delete plaintext .env files from laptops. Inject personal developer overrides and interpolated secrets straight into child-process memory.",
    code: `$ npx aegislease run \\
  --project payments-api \\
  --env dev --db \\
  -- npm run dev`,
  },
  {
    title: "Locked CI/CD Deployment Runners",
    badge: "agl_st_ tokens",
    icon: GitBranch,
    summary:
      "Mint read-only machine tokens bound to a single project and environment. Compromised staging builds cannot read production secrets.",
    code: `env:
  AEGIS_SERVICE_TOKEN: \${{ secrets.AEGIS_ST }}
run: |
  npx aegislease run --project core --env staging -- npm test`,
  },
  {
    title: "Autonomous AI & MCP Agents",
    badge: "@aegislease/mcp-server",
    icon: Cpu,
    summary:
      "Let agents read data through aegis_query, which runs SQL server-side so no password reaches the model, and call APIs through quota-limited proxy handles.",
    code: `{
  "tool": "aegis_query",
  "environment": "prod",
  "sql": "SELECT plan, count(*) FROM accounts GROUP BY 1",
  "maxRows": 50
}`,
  },
] as const;

const HOME_TIER_PREVIEW: Array<{
  tier: PlanTier;
  name: string;
  seats: string;
  highlight?: boolean;
}> = [
  { tier: "SPARK", name: "Spark", seats: "1 seat · Dynamic PG · Receipts · Connector" },
  { tier: "WARD", name: "Ward", seats: "5 seats · AI proxy · Webhooks" },
  {
    tier: "SHIELD",
    name: "Shield",
    seats: "15 seats · Scheduled drills · Approval policies",
    highlight: true,
  },
  {
    tier: "CITADEL",
    name: "Citadel",
    seats: "Unlimited · 10-year audit · SAML and SCIM",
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
    <div className="lease-terminal overflow-hidden rounded-xl text-left">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-white/[.025] px-3 py-2.5 sm:px-4">
        <div className="grid grid-cols-2 gap-1 sm:flex">
          {HERO_COMMANDS.map((tab) => {
            const isSelected = tab.id === activeId;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setActiveId(tab.id)}
                className={`relative z-10 rounded-lg px-3 py-1 font-mono text-[11px] font-medium transition-colors duration-200 ${
                  isSelected
                    ? "text-neutral-950"
                    : "text-neutral-400 hover:text-white"
                }`}
              >
                {isSelected && (
                  <motion.span
                    layoutId="hero-cmd-pill"
                    transition={{ type: "spring", stiffness: 440, damping: 32 }}
                    className="absolute inset-0 -z-10 rounded-lg bg-white"
                  />
                )}
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/4 px-2.5 py-1 font-mono text-[11px] text-neutral-300 transition hover:border-white/25 hover:text-white"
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

      <div className="px-4 py-4 font-mono text-xs leading-6 sm:px-6 sm:text-sm">
        <div className="flex items-start gap-3 [overflow-wrap:anywhere]">
          <span className="select-none text-white">$</span>
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={active.id}
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -5 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="text-neutral-100"
            >
              {active.cmd}
            </motion.span>
          </AnimatePresence>
        </div>
      </div>

      <div className="overflow-hidden border-t border-white/6 bg-black/45 px-5 py-2.5 text-xs text-neutral-400">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`${active.id}-note`}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
          >
            {active.note}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

function AnimatedLeasePipeline() {
  const [activeStage, setActiveStage] = useState(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => {
      setActiveStage((s) => (s + 1) % LIFECYCLE_STAGES.length);
    }, 2200);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="mx-auto mt-10">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {LIFECYCLE_STAGES.map((stage, idx) => {
          const isCurrent = activeStage === idx;
          return (
            <div
              key={stage.step}
              className={`relative overflow-hidden rounded-2xl border p-4 text-left transition-all duration-500 ${
                isCurrent
                  ? "border-white/40 bg-white/5 shadow-[0_0_30px_rgba(255,255,255,0.06)]"
                  : "border-white/8 bg-[#060608]/80"
              }`}
            >
              {isCurrent && (
                <motion.div
                  layoutId="lease-stage-bar"
                  className="absolute inset-x-0 top-0 h-[2px] bg-linear-to-r from-transparent via-white to-transparent"
                  transition={{ type: "spring", stiffness: 320, damping: 30 }}
                />
              )}
              <div className="flex items-center justify-between font-mono text-[10px] text-neutral-500">
                <span>STAGE {stage.step}</span>
                <stage.icon
                  className={`h-3.5 w-3.5 transition-colors ${
                    isCurrent ? "text-white" : "text-neutral-500"
                  }`}
                />
              </div>
              <div className="mt-2.5 text-xs font-semibold text-white">
                {stage.title}
              </div>
              <div className="mt-1 text-[11px] leading-relaxed text-neutral-400">
                {stage.detail}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function LandingPage() {
  const [loggedIn, setLoggedIn] = useState(false);
  const [homeAnnual, setHomeAnnual] = useState(true);

  useEffect(() => {
    setLoggedIn(Boolean(getStoredSession()));
  }, []);

  return (
    <div className="site-home min-h-screen bg-canvas">
      <Navbar />

      <section className="lease-intro">
        <div className="mx-auto max-w-6xl px-5 sm:px-6">
          <div className="lease-hero">
            <div className="relative z-10">
              <Link href="/security" className="lease-kicker">
                <KeyRound size={15} aria-hidden /> Access security <ArrowRight size={13} aria-hidden />
              </Link>
              <h1>
                Secrets that <br />
                <em>evaporate</em> when <br />
                the clock hits zero.
              </h1>
              <p className="max-w-[30rem] text-[15px] leading-relaxed text-[#bcbcbf] sm:text-[17px]">
                Give people, CI jobs and AI agents temporary PostgreSQL credentials.
                Set a time limit, revoke access early and keep a signed receipt.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link href={loggedIn ? "/dashboard" : "/register"} className="lease-start">
                  {loggedIn ? "Open console" : "Start free"} <ArrowRight size={16} aria-hidden />
                </Link>
                <a href="#sandbox" className="lease-try"><Terminal size={16} aria-hidden /> Try live SQL</a>
              </div>
              <div className="mt-5 flex gap-5 text-[13px] font-medium text-[#b6b6b9]">
                <Link className="hover:text-white" href="/docs">Read the docs →</Link>
                <Link className="hover:text-white" href="/pricing">See pricing →</Link>
              </div>
            </div>
            <div className="lease-instrument" aria-hidden="true">
              <MinuteKey />
              {/* Same origin and units as lease-dial.svg so the trace stays on its engraved track. */}
              <svg viewBox="0 0 560 458" fill="none" className="lease-trace">
                <g transform="translate(280 218)">
                  <path className="lease-trace-arc" d="M0-161A161 161 0 0 1 161 0" pathLength="1" stroke="#fff4de" strokeWidth="3" />
                  <g className="lease-hand">
                    <path d="M0-134V-185" stroke="#fbf4e7" strokeWidth="1.5" />
                    <circle cy="-161" r="10" fill="#ffebc8" opacity=".18" />
                    <circle cy="-161" r="4" fill="#fffce9" />
                  </g>
                  <path className="lease-signal lease-issued" d="M-256-108h45l20 20h54" />
                  <path className="lease-signal lease-revoked" d="M-116 115h-83l-19 19h-38" />
                  <path className="lease-signal lease-recorded" d="M130 97h59l22 22h44" />
                </g>
              </svg>
            </div>
          </div>
          <HeroCommandWorkbench />
          <AnimatedLeasePipeline />

          {/* Measured Cloud Benchmark Telemetry Bar */}
          <div className="mx-auto mt-10 grid max-w-4xl grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/9 bg-white/8 sm:grid-cols-4">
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
          01 / LIVE ZERO-LOGIN POSTGRESQL TESTING ENGINE
         ==================================================================== */}
      <motion.section
        id="sandbox"
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ duration: 0.5 }}
        className="border-b border-line py-20 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="font-mono text-xs text-neutral-400">
                01 / Live sandbox
              </div>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
                Try a 45-second PostgreSQL lease.
              </h2>
              <p className="mt-1.5 text-sm text-neutral-400">
                Mint a real 45-second database role below. Run{" "}
                <code className="font-mono text-xs text-neutral-200">SELECT</code>,
                watch{" "}
                <code className="font-mono text-xs text-neutral-200">DELETE</code>{" "}
                fail at PostgreSQL wire permissions, and trigger the Kill Switch.
              </p>
            </div>
          </div>

          <LiveSqlSandbox />
        </div>
      </motion.section>

      {/* ====================================================================
          02 / INTERACTIVE SUBSYSTEM ARCHITECTURE BENTO
         ==================================================================== */}
      <motion.section
        id="architecture"
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ duration: 0.5 }}
        className="border-b border-line py-20 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <div className="font-mono text-xs text-neutral-400">
                02 / Access controls
              </div>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
                Built for engineers, CI pipelines, and{" "}
                <span className="font-display-serif font-normal italic">
                  autonomous agents.
                </span>
              </h2>
              <p className="mt-2 text-sm text-neutral-400">
                Explore key rotation, AI request limits, canary alerts and SSO in these interactive examples.
              </p>
            </div>
            <Link
              href="/security"
              className="font-mono text-xs text-neutral-300 underline decoration-white/25 underline-offset-4 transition hover:text-white"
            >
              Read cryptographic architecture →
            </Link>
          </div>

          <NoirArchitectureBento />
        </div>
      </motion.section>

      {/* ====================================================================
          03 / THREE DEPLOYMENT SURFACES (WORKSTATION, CI/CD, AI AGENTS)
         ==================================================================== */}
      <motion.section
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ duration: 0.5 }}
        className="border-b border-line py-20 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <div className="font-mono text-xs text-neutral-400">
                03 / Integrations
              </div>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
                From your terminal to production.
              </h2>
              <p className="mt-2 text-sm text-neutral-400">
                One unified lease model across developer terminals, automated
                deployment pipelines, and Model Context Protocol tool calls.
              </p>
            </div>
            <Link
              href="/docs"
              className="font-mono text-xs text-neutral-300 underline decoration-white/25 underline-offset-4 transition hover:text-white"
            >
              Full CLI &amp; SDK reference →
            </Link>
          </div>

          <div className="mt-10 grid gap-5 lg:grid-cols-3">
            {INTEGRATION_ROOMS.map((room) => (
              <SpotlightCard
                key={room.title}
                className="specular-card flex flex-col justify-between rounded-2xl border border-white/10 p-6"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/4">
                      <room.icon className="h-4 w-4 text-white" />
                    </span>
                    <span className="rounded-sm border border-white/10 bg-white/3 px-2 py-0.5 font-mono text-[10px] text-neutral-300">
                      {room.badge}
                    </span>
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-white">
                    {room.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-neutral-400">
                    {room.summary}
                  </p>
                </div>

                <pre className="mt-5 overflow-x-auto rounded-xl border border-white/8 bg-[#040406] p-3.5 font-mono text-[11px] leading-relaxed text-neutral-200">
                  {room.code}
                </pre>
              </SpotlightCard>
            ))}
          </div>
        </div>
      </motion.section>

      {/* ====================================================================
          04 / WORKSPACE TIERS PREVIEW & FINAL CTA
         ==================================================================== */}
      <motion.section
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ duration: 0.5 }}
        className="py-20 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="font-mono text-xs text-neutral-400">
                04 / Plans
              </div>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
                One price per workspace.
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="billing-toggle relative inline-flex items-center rounded-xl border border-white/12 bg-[#08080b] p-1">
                <button
                  type="button"
                  aria-pressed={!homeAnnual}
                  onClick={() => setHomeAnnual(false)}
                  className={`relative z-10 rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                    !homeAnnual
                      ? "text-neutral-950"
                      : "text-neutral-400 hover:text-white"
                  }`}
                >
                  {!homeAnnual && (
                    <motion.span
                      layoutId="home-billing-pill"
                      transition={{
                        type: "spring",
                        stiffness: 440,
                        damping: 32,
                      }}
                      className="absolute inset-0 -z-10 rounded-lg bg-white"
                    />
                  )}
                  Monthly
                </button>
                <button
                  type="button"
                  aria-pressed={homeAnnual}
                  onClick={() => setHomeAnnual(true)}
                  className={`relative z-10 rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                    homeAnnual
                      ? "text-neutral-950"
                      : "text-neutral-400 hover:text-white"
                  }`}
                >
                  {homeAnnual && (
                    <motion.span
                      layoutId="home-billing-pill"
                      transition={{
                        type: "spring",
                        stiffness: 440,
                        damping: 32,
                      }}
                      className="absolute inset-0 -z-10 rounded-lg bg-white"
                    />
                  )}
                  Annual -20%
                </button>
              </div>

              <Link
                href="/pricing"
                className="group inline-flex items-center gap-1.5 rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
              >
                <span>Compare All Plans &amp; Self-Hosted</span>
                <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
              </Link>
            </div>
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {HOME_TIER_PREVIEW.map((item) => {
              const price = homeAnnual
                ? PLAN_PRICING[item.tier].annualMonthlyEquivalentUsd
                : PLAN_PRICING[item.tier].monthlyUsd;
              return (
                <Link
                  key={item.tier}
                  href="/pricing"
                  className={`group rounded-2xl border p-5 transition ${
                    item.highlight
                      ? "featured-shield-card border-white/30"
                      : "specular-card border-white/9 hover:border-white/25"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-white">
                      {item.name}
                    </span>
                    <span className="inline-flex items-baseline font-mono text-lg font-bold text-white tabular-nums">
                      <AnimatedPrice value={price} />
                      <span className="ml-0.5 text-[11px] font-normal text-neutral-400">
                        {price === 0 ? "" : "/mo"}
                      </span>
                    </span>
                  </div>
                  <p className="mt-2 font-mono text-[11px] text-neutral-400">
                    {item.seats}
                  </p>
                </Link>
              );
            })}
          </div>
        </div>
      </motion.section>

      <SiteFooter />
    </div>
  );
}
