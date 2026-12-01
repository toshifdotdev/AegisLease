"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  Check,
  Copy,
  ArrowRight,
  KeyRound,
  Database,
  Cpu,
  ShieldAlert,
} from "lucide-react";
import { Navbar } from "@/components/navbar";
import { SiteFooter } from "@/components/site-footer";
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
    label: "MCP Agent Server",
    cmd: "npx -y @aegislease/mcp-server --api-url https://api.aegislease.dev",
    note: "Lets autonomous coding agents invoke authenticated APIs via `aegis_proxy_call` without any raw secret entering the model context.",
  },
  {
    id: "proxy",
    label: "Spend-Capped Proxy",
    cmd: "curl https://api.aegislease.dev/api/proxy/lse_pxy_9k2m/v1/chat/completions",
    note: "Enforces atomic Redis Lua RPM, total call, and micro-USD dollar caps while keeping real upstream API keys inside vault RAM.",
  },
  {
    id: "burn",
    label: "Bot-Safe Burn Share",
    cmd: "npx aegislease burn --ttl 15m --file ./prod-hotfix.env",
    note: "Generates an unfurl-bot-safe link shredded via atomic single-instruction Redis GETDEL on first human reveal.",
  },
] as const;

const LIFECYCLE_STAGES = [
  {
    step: "01",
    title: "Authenticated Lease Request",
    detail: "CLI, CI token, or MCP agent requests scoped access",
    icon: KeyRound,
  },
  {
    step: "02",
    title: "Tenant Envelope Unwrap",
    detail: "Per-org KEK unwraps 256-bit DEK strictly in RAM",
    icon: Cpu,
  },
  {
    step: "03",
    title: "Ephemeral Broker Execution",
    detail: "CREATE ROLE VALID UNTIL or Redis Lua spend gate",
    icon: Database,
  },
  {
    step: "04",
    title: "Deterministic Zero-Clock Drop",
    detail: "pg_terminate_backend(pid) + SHA-256 audit block",
    icon: ShieldAlert,
  },
] as const;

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
          <motion.span
            key={active.id}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="text-neutral-100"
          >
            {active.cmd}
          </motion.span>
        </div>
      </div>

      <div className="border-t border-white/[0.06] bg-black/45 px-5 py-2.5 text-xs text-neutral-400">
        {active.note}
      </div>
    </div>
  );
}

/**
 * Animated 4-Stage Ephemeral Lease Pipeline — shows live pulse stepping across
 * Request -> Per-Tenant Unwrap -> Ephemeral Role -> Zero-Clock Revocation.
 */
function AnimatedLeasePipeline() {
  const [activeStage, setActiveStage] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setActiveStage((s) => (s + 1) % LIFECYCLE_STAGES.length);
    }, 2200);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="mx-auto mt-14 max-w-5xl">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {LIFECYCLE_STAGES.map((stage, idx) => {
          const isCurrent = activeStage === idx;
          return (
            <div
              key={stage.step}
              className={`relative overflow-hidden rounded-2xl border p-4 text-left transition-all duration-500 ${
                isCurrent
                  ? "border-white/35 bg-white/[0.06] shadow-[0_0_30px_rgba(255,255,255,0.06)]"
                  : "border-white/[0.08] bg-[#060608]/80"
              }`}
            >
              {isCurrent && (
                <motion.div
                  layoutId="lease-stage-bar"
                  className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-white to-transparent"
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

  useEffect(() => {
    setLoggedIn(Boolean(getStoredSession()));
  }, []);

  return (
    <div className="film-grain min-h-screen bg-canvas">
      <Navbar />

      {/* ====================================================================
          HERO SECTION (GPU WebGL Volumetric Curtain + Kinetic Pipeline)
         ==================================================================== */}
      <section className="relative overflow-hidden border-b border-line">
        <div className="architectural-grid pointer-events-none absolute inset-0" />
        <NoirBeamCanvas />

        <div className="relative mx-auto max-w-5xl px-4 pb-20 pt-16 text-center sm:px-6 sm:pb-24 sm:pt-24">
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-4 py-1.5 font-mono text-[11px] text-neutral-300 backdrop-blur-md">
              <AegisLogoMark className="h-3.5 w-3.5" />
              <span>Per-Tenant AES-256-GCM</span>
              <span className="text-neutral-600">·</span>
              <span>Dynamic PostgreSQL Roles</span>
              <span className="text-neutral-600">·</span>
              <span>AI Spend Firewall &amp; MCP</span>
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
              files, standing root database passwords, and exposed upstream API
              keys. AegisLease brokers short-lived PostgreSQL roles, meters AI
              agent spend in atomic Redis Lua, and severs compromised sessions
              in milliseconds.
            </p>

            <div className="mt-9 flex flex-wrap items-center justify-center gap-3.5">
              <Link
                href={loggedIn ? "/dashboard" : "/register"}
                className="inline-flex items-center gap-2 rounded-full bg-white px-7 py-3 text-xs font-semibold text-neutral-950 shadow-[0_0_30px_rgba(255,255,255,0.22)] transition hover:bg-neutral-200"
              >
                <span>
                  {loggedIn ? "Open Security Console" : "Start Building Free"}
                </span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <a
                href="#sandbox"
                className="rounded-full border border-white/20 bg-white/[0.04] px-6 py-3 text-xs font-medium text-white backdrop-blur-md transition hover:border-white/35 hover:bg-white/[0.09]"
              >
                Try Live SQL Sandbox ↓
              </a>
              <Link
                href="/docs"
                className="rounded-full px-4 py-3 text-xs font-medium text-neutral-400 transition hover:text-white"
              >
                Read CLI &amp; MCP Docs →
              </Link>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
          >
            <HeroCommandWorkbench />
          </motion.div>

          <AnimatedLeasePipeline />

          {/* Measured Cloud Benchmark Telemetry Bar */}
          <div className="mx-auto mt-10 grid max-w-4xl grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/[0.09] bg-white/[0.08] sm:grid-cols-4">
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
      </motion.section>

      {/* ====================================================================
          INTERACTIVE ANIMATED BENTO ARCHITECTURE SHOWCASE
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
              <div className="font-mono text-xs text-neutral-500">
                02 / Cryptographic &amp; Agentic Architecture
              </div>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
                Built for engineers, CI pipelines, and{" "}
                <span className="font-display-serif font-normal italic">
                  autonomous agents.
                </span>
              </h2>
              <p className="mt-2 text-sm text-neutral-400">
                Interact with every subsystem below—rotate per-tenant KEKs, test
                micro-USD AI spend caps, and inspect MCP, canary honey-traps,
                and Citadel SSO enforcement.
              </p>
            </div>
            <Link
              href="/security"
              className="font-mono text-xs text-neutral-300 underline decoration-white/25 underline-offset-4 transition hover:text-white"
            >
              Read full cryptographic architecture →
            </Link>
          </div>

          <NoirArchitectureBento />
        </div>
      </motion.section>

      {/* ====================================================================
          FOCUSED BOTTOM CTA BAND (Links to Dedicated /pricing & /docs)
         ==================================================================== */}
      <section className="py-20 sm:py-28">
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6">
          <div className="featured-shield-card rounded-3xl border border-white/25 px-6 py-14 sm:px-14">
            <div className="font-mono text-xs uppercase tracking-widest text-neutral-400">
              Zero Standing Credentials
            </div>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-5xl">
              Ready to eliminate permanent{" "}
              <span className="font-display-serif font-normal italic">
                secrets
              </span>
              ?
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-xs leading-relaxed text-neutral-300 sm:text-sm">
              Start free forever on Spark with dynamic PostgreSQL roles,
              RAM-only CLI injection, and hash-chained audit logs—or explore
              flat workspace tiers with zero per-seat tax.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                href={loggedIn ? "/dashboard" : "/register"}
                className="inline-flex items-center gap-2 rounded-full bg-white px-7 py-3 text-xs font-semibold text-neutral-950 shadow-[0_0_24px_rgba(255,255,255,0.2)] transition hover:bg-neutral-200"
              >
                <span>{loggedIn ? "Open Console" : "Create Free Workspace"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link
                href="/pricing"
                className="rounded-full border border-white/20 bg-white/[0.05] px-6 py-3 text-xs font-medium text-white transition hover:border-white/35 hover:bg-white/[0.1]"
              >
                Compare Plans &amp; Pricing →
              </Link>
            </div>
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
