"use client";

import React, { useState } from "react";
import Link from "next/link";
import { PLAN_QUOTAS, type PlanTier } from "@aegislease/shared";
import { Navbar } from "@/components/navbar";
import { LiveSqlSandbox } from "@/components/live-sql-sandbox";
import { useDesign } from "@/components/design-provider";
import {
  EnvelopeCipherSchematic,
  NoirBeamCanvas,
  SpotlightCard,
} from "@/components/visual-effects";

const TIERS: Array<{
  tier: PlanTier;
  name: string;
  summary: string;
  projects: string;
  dbTargets: string;
  maxTtl: string;
  seats: string;
  extras: string;
  featured?: boolean;
}> = [
  {
    tier: "SPARK",
    name: "Spark",
    summary: "Solo builders & hackathons",
    projects: `${PLAN_QUOTAS.SPARK.maxProjects} projects`,
    dbTargets: `${PLAN_QUOTAS.SPARK.maxDbTargets} Postgres target`,
    maxTtl: "1 hour",
    seats: "1 seat",
    extras: "RAM CLI + Burn-After-Reading",
  },
  {
    tier: "WARD",
    name: "Ward",
    summary: "Early startup teams",
    projects: `${PLAN_QUOTAS.WARD.maxProjects} projects`,
    dbTargets: `${PLAN_QUOTAS.WARD.maxDbTargets} Postgres targets`,
    maxTtl: "4 hours",
    seats: `${PLAN_QUOTAS.WARD.maxSeats} seats`,
    extras: "Scoped API Proxy (Lua Quotas)",
  },
  {
    tier: "SHIELD",
    name: "Shield",
    summary: "Production engineering orgs",
    projects: `${PLAN_QUOTAS.SHIELD.maxProjects} projects`,
    dbTargets: `${PLAN_QUOTAS.SHIELD.maxDbTargets} Postgres targets`,
    maxTtl: "24 hours",
    seats: `${PLAN_QUOTAS.SHIELD.maxSeats} seats`,
    extras: "Zero-Re-Encrypt KEK Rotation + SSE Audit",
    featured: true,
  },
  {
    tier: "CITADEL",
    name: "Citadel",
    summary: "High-compliance & self-hosted",
    projects: "Unlimited",
    dbTargets: "Unlimited",
    maxTtl: "7 days",
    seats: "Unlimited",
    extras: "Dedicated Docker Cluster & Full KMS",
  },
];

const ARCHITECTURE_SPECS = [
  {
    code: "01",
    roman: "I",
    title: "AES-256-GCM Envelope Vault",
    detail:
      "Every secret version generates a fresh 256-bit DEK wrapped by your Master KEK. Rotate master keys across 100k+ secrets without ever decrypting a single secret ciphertext into memory.",
    meta: "crypto.scrypt + 96-bit IV + 128-bit AuthTag",
  },
  {
    code: "02",
    roman: "II",
    title: "Dynamic PostgreSQL Role Broker",
    detail:
      "Issues ephemeral CREATE ROLE credentials scoped to SELECT or READ_WRITE with connection limits, 5s statement timeouts, pg_advisory_lock DDL serialization, and BullMQ delayed reapers.",
    meta: "pg_terminate_backend + DROP OWNED BY",
  },
  {
    code: "03",
    roman: "III",
    title: "Scoped API Proxy with Redis Lua",
    detail:
      "Grant contractors or AI agents temporary lse_pxy_ tokens for OpenAI & Stripe. Atomic single-threaded Redis Lua scripts enforce exact request caps while keeping real keys in server RAM.",
    meta: "EVAL atomic HINCRBY + O(1) kill check",
  },
  {
    code: "04",
    roman: "IV",
    title: "RAM-Only Process Injection CLI",
    detail:
      "npx aegislease run spawns your application with decrypted variables and leased DATABASE_URL strings inherited strictly in child-process memory—wiping and revoking on SIGINT.",
    meta: "Zero .env disk writes • Auto-revoke on Ctrl+C",
  },
  {
    code: "05",
    roman: "V",
    title: "Bot-Safe Burn-After-Reading",
    detail:
      "Separates non-destructive metadata inspection from atomic Redis GETDEL consumption so Slack and WhatsApp link-unfurl crawlers never prematurely destroy one-time credentials.",
    meta: "SHA-256 key hashing + single-winner GETDEL",
  },
  {
    code: "06",
    roman: "VI",
    title: "Tamper-Evident SHA-256 Audit Chain",
    detail:
      "Every tenant maintains an append-only cryptographic ledger serialized via transaction advisory locks and streamed over SSE. Any direct SQL mutation breaks verification immediately.",
    meta: "Canonical JSONB + per-tenant hash chain",
  },
];

function CopyCliPill() {
  const [copied, setCopied] = useState(false);
  const cmd = "npx aegislease run --project core --env dev --db -- npm run dev";

  return (
    <button
      onClick={() => {
        navigator.clipboard.writeText(cmd);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }}
      className="group inline-flex max-w-full items-center gap-3 overflow-hidden rounded-btn border border-line bg-surface px-3.5 py-2 font-mono text-xs text-inkMuted transition hover:border-lineStrong hover:text-ink"
    >
      <span className="text-inkFaint">$</span>
      <span className="truncate">{cmd}</span>
      <span className="shrink-0 border-l border-line pl-2.5 text-[10px] uppercase tracking-wider text-ink">
        {copied ? "copied" : "copy"}
      </span>
    </button>
  );
}

export default function LandingPage() {
  const { design } = useDesign();

  /* ========================================================================
     DIRECTION 2: INDUSTRIAL BLUEPRINT (Oxide / Teenage Engineering Datasheet)
     ======================================================================== */
  if (design === "blueprint") {
    return (
      <div className="min-h-screen bg-canvas">
        <Navbar />

        <main className="mx-auto max-w-6xl border-x border-lineStrong">
          {/* Telemetry Specification Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-lineStrong bg-elevated px-5 py-2 font-mono text-[10px] uppercase tracking-widest text-inkMuted">
            <span>SPEC_SHEET // AGL-VAULT-REV.04</span>
            <span>CIPHER: AES-256-GCM (DEK/KEK)</span>
            <span>RUNTIME: POSTGRES_16 + REDIS_7_LUA</span>
          </div>

          {/* Ruled Split Broadsheet Hero */}
          <section className="grid border-b border-lineStrong lg:grid-cols-12">
            <div className="border-b border-lineStrong p-6 sm:p-10 lg:col-span-7 lg:border-b-0 lg:border-r">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-widest text-accent">
                [00] ZERO-DISK CREDENTIAL BROKER
              </div>
              <h1 className="mt-4 text-4xl font-bold uppercase leading-[0.95] tracking-[-0.03em] text-ink sm:text-6xl">
                Static .env files are an unrevokable liability.
              </h1>
              <p className="mt-6 max-w-xl text-sm leading-relaxed text-inkMuted">
                Replace permanent shared passwords with time-bounded leases.
                AegisLease provisions least-privilege PostgreSQL roles on
                demand, proxies third-party APIs behind Redis Lua quotas, and
                terminates active backend PIDs the instant a timer expires.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  href="/register"
                  className="bg-accent px-6 py-3 font-mono text-xs font-semibold uppercase tracking-wider text-accentFg transition hover:bg-accentHover"
                >
                  Deploy Workspace →
                </Link>
                <a
                  href="#sandbox"
                  className="border border-lineStrong bg-surface px-5 py-3 font-mono text-xs font-semibold uppercase tracking-wider text-ink transition hover:bg-elevated"
                >
                  Inspect Live PG Sandbox
                </a>
              </div>

              <div className="mt-6">
                <CopyCliPill />
              </div>
            </div>

            <div className="flex flex-col justify-between bg-surface p-6 sm:p-8 lg:col-span-5">
              <div className="blueprint-crosshair border border-line bg-canvas p-5">
                <EnvelopeCipherSchematic />
              </div>

              <div className="mt-6 border-t border-line pt-4 font-mono text-[11px] text-inkMuted">
                <div className="flex justify-between py-1">
                  <span>DDL_CONCURRENCY_GUARD</span>
                  <span className="text-ink">pg_advisory_lock(918273645)</span>
                </div>
                <div className="flex justify-between py-1">
                  <span>BURN_LINK_PRIMITIVE</span>
                  <span className="text-ink">REDIS ATOMIC GETDEL</span>
                </div>
                <div className="flex justify-between py-1">
                  <span>AUDIT_VERIFICATION</span>
                  <span className="text-ink">CANONICAL SHA-256 CHAIN</span>
                </div>
              </div>
            </div>
          </section>

          {/* Sandbox Section */}
          <section id="sandbox" className="border-b border-lineStrong p-6 sm:p-10">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="font-mono text-[11px] font-semibold uppercase tracking-widest text-accent">
                  [01] INTERACTIVE WIRE-LEVEL VERIFICATION
                </div>
                <h2 className="mt-1 text-2xl font-bold uppercase tracking-tight text-ink">
                  Live PostgreSQL Ephemeral Role Bench
                </h2>
              </div>
              <span className="font-mono text-xs text-inkMuted">
                NO ACCOUNT REQUIRED • REAL PG:16 INSTANCE
              </span>
            </div>
            <LiveSqlSandbox />
          </section>

          {/* Ruled 6-Cell Engineering Datasheet (Zero gaps, shared hairlines) */}
          <section id="architecture" className="border-b border-lineStrong">
            <div className="border-b border-line bg-elevated px-6 py-3 font-mono text-[11px] font-semibold uppercase tracking-widest text-ink">
              [02] SYSTEM ARCHITECTURE SPECIFICATIONS
            </div>
            <div className="grid divide-y divide-line sm:grid-cols-2 sm:divide-x lg:grid-cols-3">
              {ARCHITECTURE_SPECS.map((s) => (
                <div key={s.code} className="flex flex-col justify-between p-6">
                  <div>
                    <div className="font-mono text-xs font-semibold text-accent">
                      SPEC // {s.code}
                    </div>
                    <h3 className="mt-2 text-base font-bold uppercase tracking-tight text-ink">
                      {s.title}
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-inkMuted">
                      {s.detail}
                    </p>
                  </div>
                  <div className="mt-5 border-t border-line pt-2.5 font-mono text-[10px] text-inkFaint">
                    {s.meta}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Tabular Datasheet Pricing Matrix */}
          <section id="pricing" className="p-6 sm:p-10">
            <div className="mb-6 font-mono text-[11px] font-semibold uppercase tracking-widest text-accent">
              [03] CONTROL PLANE ALLOCATION TIERS
            </div>
            <div className="overflow-x-auto border border-lineStrong bg-surface">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-lineStrong bg-elevated text-[10px] uppercase tracking-wider text-ink">
                  <tr>
                    <th className="p-3.5">Tier</th>
                    <th className="p-3.5">Projects</th>
                    <th className="p-3.5">Dynamic DBs</th>
                    <th className="p-3.5">Max Lease TTL</th>
                    <th className="p-3.5">Capabilities</th>
                    <th className="p-3.5 text-right">Provision</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {TIERS.map((t) => (
                    <tr
                      key={t.tier}
                      className={t.featured ? "bg-accentSoft" : ""}
                    >
                      <td className="p-3.5 font-bold text-ink">
                        {t.name.toUpperCase()}
                        {t.featured && (
                          <span className="ml-2 bg-accent px-1.5 py-0.5 text-[9px] text-accentFg">
                            REC
                          </span>
                        )}
                      </td>
                      <td className="p-3.5 text-inkMuted">{t.projects}</td>
                      <td className="p-3.5 text-inkMuted">{t.dbTargets}</td>
                      <td className="p-3.5 text-inkMuted">{t.maxTtl}</td>
                      <td className="p-3.5 text-inkMuted">{t.extras}</td>
                      <td className="p-3.5 text-right">
                        <Link
                          href="/register"
                          className="inline-block border border-lineStrong bg-canvas px-3 py-1 text-[11px] font-semibold uppercase text-ink hover:bg-accent hover:text-accentFg"
                        >
                          Select →
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      </div>
    );
  }

  /* ========================================================================
     DIRECTION 3: EDITORIAL PRESS (Anthropic / Ramp / Stripe Press Literary)
     ======================================================================== */
  if (design === "editorial") {
    return (
      <div className="min-h-screen bg-canvas">
        <Navbar />

        <main className="mx-auto max-w-5xl px-4 pb-24 sm:px-6">
          {/* Literary Two-Column Hero + Bearer Lease Certificate */}
          <section className="grid items-center gap-12 border-b border-line py-16 sm:py-24 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-inkMuted">
                Cryptographic Access Infrastructure
              </p>
              <h1 className="font-display-serif mt-4 text-4xl font-normal leading-[1.06] tracking-tight text-ink sm:text-6xl">
                Credentials should be{" "}
                <em className="italic text-accent">borrowed</em>, never
                permanently owned.
              </h1>
              <p className="mt-6 max-w-xl text-base leading-relaxed text-inkMuted">
                Every week, engineering teams leak production databases and API
                keys through forgotten <code className="font-mono text-sm">.env</code>{" "}
                files on laptops and chat threads. AegisLease replaces static
                secrets with short-lived leases injected strictly into memory.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <Link
                  href="/register"
                  className="rounded-btn bg-accent px-5 py-2.5 text-sm font-medium text-accentFg transition hover:bg-accentHover"
                >
                  Open a Free Vault
                </Link>
                <a
                  href="#sandbox"
                  className="border-b border-ink pb-0.5 text-sm font-medium text-ink transition hover:text-accent"
                >
                  Try the live PostgreSQL sandbox ↓
                </a>
              </div>
            </div>

            {/* Tactile Paper "Bearer Lease Certificate" */}
            <div className="lg:col-span-5">
              <div className="rounded-card border border-lineStrong bg-surface p-6 shadow-[0_12px_32px_rgba(25,23,21,0.06)]">
                <div className="flex items-center justify-between border-b border-line pb-3">
                  <span className="font-display-serif text-lg italic text-ink">
                    Certificate of Ephemeral Lease
                  </span>
                  <span className="rounded bg-accentSoft px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-accent">
                    Valid 30m
                  </span>
                </div>
                <div className="mt-4 space-y-3">
                  <EnvelopeCipherSchematic compact />
                </div>
                <div className="mt-5 border-t border-line pt-3 text-xs leading-relaxed text-inkMuted">
                  Upon expiration or Kill-Switch invocation, active backend
                  sessions are severed via{" "}
                  <code className="font-mono text-[11px] text-ink">
                    pg_terminate_backend
                  </code>{" "}
                  and the role ceases to exist.
                </div>
              </div>
            </div>
          </section>

          {/* Sandbox */}
          <section id="sandbox" className="border-b border-line py-16">
            <div className="mb-8 max-w-2xl">
              <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-inkMuted">
                Chapter I — Empirical Proof
              </p>
              <h2 className="font-display-serif mt-2 text-3xl text-ink sm:text-4xl">
                Verify dynamic PostgreSQL role revocation firsthand.
              </h2>
            </div>
            <LiveSqlSandbox />
          </section>

          {/* Editorial Asymmetric Essay Index (No Cards!) */}
          <section id="architecture" className="border-b border-line py-16">
            <div className="grid gap-10 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-inkMuted">
                  Chapter II — Architecture
                </p>
                <h2 className="font-display-serif mt-2 text-3xl leading-tight text-ink">
                  Six primitives engineered for zero-trust teams.
                </h2>
              </div>

              <div className="divide-y divide-line border-t border-line lg:col-span-8">
                {ARCHITECTURE_SPECS.map((item) => (
                  <div
                    key={item.code}
                    className="grid gap-3 py-6 sm:grid-cols-12"
                  >
                    <div className="font-display-serif text-xl italic text-inkMuted sm:col-span-2">
                      {item.roman}.
                    </div>
                    <div className="sm:col-span-10">
                      <h3 className="text-base font-semibold text-ink">
                        {item.title}
                      </h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-inkMuted">
                        {item.detail}
                      </p>
                      <p className="mt-2 font-mono text-[11px] text-accent">
                        {item.meta}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Editorial Horizontal Ruled Ledger Pricing */}
          <section id="pricing" className="pt-16">
            <div className="mb-8">
              <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-inkMuted">
                Chapter III — Membership Tiers
              </p>
              <h2 className="font-display-serif mt-2 text-3xl text-ink">
                Transparent workspace allocations.
              </h2>
            </div>

            <div className="divide-y divide-line border-y border-lineStrong">
              {TIERS.map((plan) => (
                <div
                  key={plan.tier}
                  className="grid items-center gap-4 py-5 sm:grid-cols-12"
                >
                  <div className="sm:col-span-3">
                    <span className="font-display-serif text-2xl text-ink">
                      {plan.name}
                    </span>
                    <p className="text-xs text-inkMuted">{plan.summary}</p>
                  </div>
                  <div className="font-mono text-xs text-inkMuted sm:col-span-6">
                    {plan.projects} · {plan.dbTargets} · up to {plan.maxTtl} TTL
                    · {plan.extras}
                  </div>
                  <div className="sm:col-span-3 sm:text-right">
                    <Link
                      href="/register"
                      className={`inline-block rounded-btn px-4 py-2 text-xs font-semibold transition ${
                        plan.featured
                          ? "bg-accent text-accentFg hover:bg-accentHover"
                          : "border border-lineStrong bg-surface text-ink hover:bg-elevated"
                      }`}
                    >
                      Begin with {plan.name}
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </main>
      </div>
    );
  }

  /* ========================================================================
     DIRECTION 4: KINETIC BENTO (Clerk / Fey / Spotlight Graphite & Amber)
     ======================================================================== */
  if (design === "bento") {
    return (
      <div className="film-grain min-h-screen bg-canvas">
        <Navbar />

        <main className="mx-auto max-w-6xl px-4 pb-24 pt-14 sm:px-6 sm:pt-20">
          {/* Left-Aligned Kinetic Header */}
          <section className="max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-lineStrong bg-accentSoft px-3 py-1 font-mono text-[11px] font-medium text-accent">
              AES-256-GCM Envelope Vault + Dynamic PG Broker
            </div>
            <h1 className="mt-5 text-4xl font-bold tracking-[-0.03em] text-ink sm:text-6xl sm:leading-[1.05]">
              Zero-disk secrets for fast-moving engineering teams.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-inkMuted">
              Issue self-destructing PostgreSQL roles, meter OpenAI & Stripe
              keys behind atomic Redis Lua proxies, and stream hash-chained
              audit logs in real time.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                href="/register"
                className="rounded-btn bg-accent px-5 py-2.5 text-xs font-bold text-accentFg transition hover:bg-accentHover"
              >
                Create Free Workspace →
              </Link>
              <CopyCliPill />
            </div>
          </section>

          {/* Asymmetric Mouse-Reactive Spotlight Bento Grid */}
          <section id="architecture" className="mt-14 grid gap-4 lg:grid-cols-12">
            <SpotlightCard className="specular-card rounded-card border border-line bg-surface p-6 lg:col-span-7">
              <div className="flex h-full flex-col justify-between">
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-widest text-accent">
                    Zero-Re-Encryption Keyring
                  </span>
                  <h3 className="mt-1.5 text-xl font-bold text-ink">
                    Two-Layer Envelope Cryptography
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-inkMuted">
                    Each secret version gets its own 256-bit DEK wrapped under a
                    versioned Master KEK. Rotate master keys across your entire
                    org without ever decrypting secret ciphertexts.
                  </p>
                </div>
                <div className="mt-6 rounded-btn border border-line bg-codebg p-4">
                  <EnvelopeCipherSchematic compact />
                </div>
              </div>
            </SpotlightCard>

            <SpotlightCard className="specular-card rounded-card border border-line bg-surface p-6 lg:col-span-5">
              <div className="flex h-full flex-col justify-between">
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-widest text-accent">
                    Single-Threaded Lua Guard
                  </span>
                  <h3 className="mt-1.5 text-xl font-bold text-ink">
                    Scoped Third-Party API Proxy
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-inkMuted">
                    Hand out <code className="font-mono text-ink">lse_pxy_</code>{" "}
                    tokens instead of raw <code className="font-mono">sk_live</code>{" "}
                    keys. Atomic Redis Lua scripts enforce exact call caps with
                    zero race conditions.
                  </p>
                </div>
                <div className="mt-6 space-y-1.5 rounded-btn border border-line bg-codebg p-4 font-mono text-[11px]">
                  <div className="text-neutral-400">
                    POST /api/proxy/lse_pxy_8k2m/v1/chat/completions
                  </div>
                  <div className="text-amber-400">
                    → EVAL lua: check revoked + HINCRBY -1 (0.4ms)
                  </div>
                  <div className="text-emerald-400">
                    → Inject Bearer sk_live_*** in server RAM
                  </div>
                </div>
              </div>
            </SpotlightCard>

            {ARCHITECTURE_SPECS.slice(3, 6).map((item) => (
              <SpotlightCard
                key={item.code}
                className="specular-card rounded-card border border-line bg-surface p-5 lg:col-span-4"
              >
                <span className="font-mono text-[10px] uppercase tracking-widest text-inkMuted">
                  {item.meta}
                </span>
                <h3 className="mt-2 text-base font-bold text-ink">
                  {item.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-inkMuted">
                  {item.detail}
                </p>
              </SpotlightCard>
            ))}
          </section>

          {/* Interactive SQL Sandbox */}
          <section id="sandbox" className="mt-16">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <span className="font-mono text-[11px] uppercase tracking-widest text-accent">
                  Live Wire-Level Demo
                </span>
                <h2 className="mt-1 text-2xl font-bold tracking-tight text-ink">
                  Provision & Kill a Real PostgreSQL Role in Your Browser
                </h2>
              </div>
            </div>
            <LiveSqlSandbox />
          </section>

          {/* Spotlight Pricing Deck */}
          <section id="pricing" className="mt-20">
            <h2 className="text-2xl font-bold tracking-tight text-ink">
              Workspace Tiers
            </h2>
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {TIERS.map((t) => (
                <SpotlightCard
                  key={t.tier}
                  className={`specular-card rounded-card border p-5 ${
                    t.featured
                      ? "border-lineStrong bg-elevated"
                      : "border-line bg-surface"
                  }`}
                >
                  <div className="flex h-full flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-lg font-bold text-ink">
                          {t.name}
                        </span>
                        {t.featured && (
                          <span className="rounded bg-accent px-2 py-0.5 font-mono text-[10px] font-bold text-accentFg">
                            POPULAR
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-inkMuted">{t.summary}</p>
                      <div className="mt-4 space-y-2 border-t border-line pt-4 font-mono text-xs text-inkMuted">
                        <div>• {t.projects}</div>
                        <div>• {t.dbTargets}</div>
                        <div>• Max {t.maxTtl} lease TTL</div>
                        <div>• {t.seats}</div>
                        <div className="text-ink">• {t.extras}</div>
                      </div>
                    </div>
                    <Link
                      href="/register"
                      className="mt-6 block rounded-btn bg-accent py-2 text-center text-xs font-bold text-accentFg transition hover:bg-accentHover"
                    >
                      Start {t.name}
                    </Link>
                  </div>
                </SpotlightCard>
              ))}
            </div>
          </section>
        </main>
      </div>
    );
  }

  /* ========================================================================
     DIRECTION 1 (DEFAULT): MONOCHROME NOIR (Resend / Cursor / Raycast Craft)
     Pure #000000 void, Canvas beam shader, Instrument Serif italic contrast
     ======================================================================== */
  return (
    <div className="film-grain min-h-screen bg-canvas">
      <Navbar />

      {/* Volumetric Light-Cone Hero */}
      <section className="relative overflow-hidden border-b border-line">
        <NoirBeamCanvas />
        <div className="relative mx-auto max-w-5xl px-4 pb-20 pt-20 text-center sm:px-6 sm:pb-28 sm:pt-28">
          <div className="inline-flex items-center gap-2 rounded-full border border-line bg-white/[0.03] px-3.5 py-1 font-mono text-[11px] text-inkMuted">
            <span>AES-256-GCM Envelope</span>
            <span className="text-inkFaint">·</span>
            <span>Dynamic PG Roles</span>
            <span className="text-inkFaint">·</span>
            <span>SHA-256 Audit Chain</span>
          </div>

          <h1 className="mx-auto mt-7 max-w-4xl bg-gradient-to-b from-white via-white to-neutral-500 bg-clip-text text-4xl font-semibold tracking-[-0.035em] text-transparent sm:text-7xl sm:leading-[1.03]">
            Secrets that{" "}
            <span className="font-display-serif font-normal italic text-white">
              evaporate
            </span>{" "}
            when the clock hits zero.
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-sm leading-relaxed text-inkMuted sm:text-base">
            Eliminate permanent <code className="font-mono text-ink">.env</code>{" "}
            files and shared root passwords. AegisLease issues short-lived
            PostgreSQL roles, meters API keys behind Redis Lua scripts, and
            severs live sessions on command.
          </p>

          <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/register"
              className="rounded-btn bg-white px-6 py-2.5 text-xs font-semibold text-black transition hover:bg-neutral-200"
            >
              Start Building Free
            </Link>
            <a
              href="#sandbox"
              className="rounded-btn border border-lineStrong bg-white/[0.03] px-6 py-2.5 text-xs font-medium text-ink transition hover:bg-white/[0.08]"
            >
              Run Live SQL Sandbox
            </a>
          </div>

          <div className="mt-7 flex justify-center">
            <CopyCliPill />
          </div>
        </div>
      </section>

      {/* Live Zero-Login Sandbox */}
      <section id="sandbox" className="border-b border-line py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                Prove it on a live{" "}
                <span className="font-display-serif italic font-normal">
                  PostgreSQL
                </span>{" "}
                engine.
              </h2>
              <p className="mt-1.5 text-sm text-inkMuted">
                Provision a real 45-second database user below—no signup, no
                mocks.
              </p>
            </div>
          </div>
          <LiveSqlSandbox />
        </div>
      </section>

      {/* Clean Hairline Architectural Grid (Zero icon-box clichés) */}
      <section id="architecture" className="border-b border-line py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-xl">
            <h2 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              Engineered from cryptographic{" "}
              <span className="font-display-serif italic font-normal">
                first principles.
              </span>
            </h2>
          </div>

          <div className="mt-12 grid gap-px overflow-hidden rounded-card border border-line bg-white/[0.08] sm:grid-cols-2 lg:grid-cols-3">
            {ARCHITECTURE_SPECS.map((s) => (
              <div
                key={s.code}
                className="flex flex-col justify-between bg-canvas p-7"
              >
                <div>
                  <span className="font-mono text-[11px] text-inkFaint">
                    {s.code}
                  </span>
                  <h3 className="mt-3 text-sm font-semibold text-ink">
                    {s.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-inkMuted">
                    {s.detail}
                  </p>
                </div>
                <div className="mt-6 font-mono text-[10px] text-inkFaint">
                  {s.meta}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Minimal Monochrome Hairline Pricing Columns */}
      <section id="pricing" className="py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            Plans that scale with your{" "}
            <span className="font-display-serif italic font-normal">
              security posture.
            </span>
          </h2>

          <div className="mt-10 grid gap-px overflow-hidden rounded-card border border-line bg-white/[0.08] sm:grid-cols-2 lg:grid-cols-4">
            {TIERS.map((t) => (
              <div
                key={t.tier}
                className={`flex flex-col justify-between p-6 ${
                  t.featured ? "bg-surface" : "bg-canvas"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-base font-semibold text-ink">
                      {t.name}
                    </span>
                    {t.featured && (
                      <span className="rounded-full border border-lineStrong px-2.5 py-0.5 font-mono text-[10px] text-ink">
                        Recommended
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-inkMuted">{t.summary}</p>
                  <div className="mt-6 space-y-2.5 border-t border-line pt-5 text-xs text-inkMuted">
                    <div>{t.projects}</div>
                    <div>{t.dbTargets}</div>
                    <div>Up to {t.maxTtl} lease TTL</div>
                    <div>{t.seats}</div>
                    <div className="text-ink">{t.extras}</div>
                  </div>
                </div>

                <Link
                  href="/register"
                  className={`mt-8 block rounded-btn py-2 text-center text-xs font-semibold transition ${
                    t.featured
                      ? "bg-white text-black hover:bg-neutral-200"
                      : "border border-line text-ink hover:border-lineStrong"
                  }`}
                >
                  Choose {t.name}
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
