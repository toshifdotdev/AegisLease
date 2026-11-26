"use client";

import React from "react";
import Link from "next/link";
import {
  Shield,
  Terminal,
  Database,
  Lock,
  Zap,
  Flame,
  Link2,
  ArrowRight,
  Check,
} from "lucide-react";
import { PLAN_QUOTAS, type PlanTier } from "@aegislease/shared";
import { Navbar } from "@/components/navbar";
import { LiveSqlSandbox } from "@/components/live-sql-sandbox";
import { useDesign } from "@/components/design-provider";

const TIERS: Array<{
  tier: PlanTier;
  name: string;
  tagline: string;
  priceLabel: string;
  popular?: boolean;
  highlights: string[];
}> = [
  {
    tier: "SPARK",
    name: "Spark",
    tagline: "For solo builders, students & hackathons",
    priceLabel: "$0",
    highlights: [
      `${PLAN_QUOTAS.SPARK.maxProjects} projects & ${PLAN_QUOTAS.SPARK.maxSecretsPerProject} secrets/project`,
      `${PLAN_QUOTAS.SPARK.maxDbTargets} dynamic PostgreSQL target (max 1h TTL)`,
      "npx aegislease run RAM-only CLI injection",
      "Burn-after-reading one-time secret links",
    ],
  },
  {
    tier: "WARD",
    name: "Ward",
    tagline: "For indie founders & early startups",
    priceLabel: "USD Tier",
    highlights: [
      `${PLAN_QUOTAS.WARD.maxProjects} projects & ${PLAN_QUOTAS.WARD.maxSecretsPerProject} secrets/project`,
      `${PLAN_QUOTAS.WARD.maxDbTargets} dynamic Postgres targets (up to 4h TTL)`,
      "Scoped API Secret Proxy (Redis Lua quotas)",
      `${PLAN_QUOTAS.WARD.maxSeats} organization seats with RBAC`,
    ],
  },
  {
    tier: "SHIELD",
    name: "Shield",
    tagline: "For production engineering teams",
    priceLabel: "Most Popular",
    popular: true,
    highlights: [
      `${PLAN_QUOTAS.SHIELD.maxProjects} projects & ${PLAN_QUOTAS.SHIELD.maxSecretsPerProject} secrets/project`,
      `${PLAN_QUOTAS.SHIELD.maxDbTargets} dynamic Postgres targets (up to 24h TTL)`,
      "Zero-re-encryption Master KEK rotation",
      `${PLAN_QUOTAS.SHIELD.maxSeats} team members + Live SSE Audit Verifier`,
    ],
  },
  {
    tier: "CITADEL",
    name: "Citadel",
    tagline: "For high-compliance scale & self-hosted orgs",
    priceLabel: "Scale",
    highlights: [
      "Unlimited projects, secrets & DB targets",
      "Up to 7-day policy-controlled leases",
      "Full KEK keyring rotation & compliance audit chain",
      "Dedicated self-hosted Docker deployment",
    ],
  },
];

export default function LandingPage() {
  const { design } = useDesign();

  return (
    <div className="min-h-screen bg-canvas">
      <Navbar />

      {/* HERO SECTION (Adapts visual character to active design) */}
      <section className="relative overflow-hidden border-b border-line">
        <div className="aegis-grid-bg pointer-events-none absolute inset-0 opacity-35" />
        <div className="relative mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <div
            className={
              design === "swiss"
                ? "mx-auto max-w-3xl text-center"
                : "grid items-center gap-10 lg:grid-cols-12"
            }
          >
            <div className={design === "swiss" ? "" : "lg:col-span-7"}>
              <div
                className={`inline-flex items-center gap-2 rounded-full border border-lineStrong bg-surface px-3 py-1 text-xs font-medium text-inkMuted ${
                  design === "swiss" ? "mx-auto" : ""
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-accent" />
                Zero-Trust Secret Vault & Ephemeral Lease Broker
              </div>

              <h1 className="mt-5 text-3xl font-extrabold tracking-tight text-ink sm:text-5xl sm:leading-[1.1]">
                Stop sharing static <code className="font-mono text-accent">.env</code>{" "}
                files and master DB passwords.
              </h1>

              <p className="mt-5 text-base leading-relaxed text-inkMuted sm:text-lg">
                AegisLease encrypts secrets with two-layer{" "}
                <strong className="font-semibold text-ink">
                  AES-256-GCM envelope encryption
                </strong>
                , provisions temporary least-privilege PostgreSQL roles on demand,
                and injects credentials strictly into process RAM—revoking
                automatically when the timer expires or when you hit the Kill
                Switch.
              </p>

              <div
                className={`mt-7 flex flex-wrap items-center gap-3 ${
                  design === "swiss" ? "justify-center" : ""
                }`}
              >
                <Link
                  href="/register"
                  className="inline-flex items-center gap-2 rounded-btn bg-accent px-5 py-2.5 text-sm font-semibold text-accentFg transition hover:bg-accentHover"
                >
                  Create Free Vault
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <a
                  href="#sandbox"
                  className="inline-flex items-center gap-2 rounded-btn border border-lineStrong bg-surface px-5 py-2.5 text-sm font-semibold text-ink transition hover:bg-elevated"
                >
                  <Database className="h-4 w-4 text-accent" />
                  Try 45s Live SQL Sandbox
                </a>
              </div>
            </div>

            {/* Terminal Architecture Card */}
            <div
              className={
                design === "swiss"
                  ? "mx-auto mt-10 max-w-2xl text-left"
                  : "lg:col-span-5"
              }
            >
              <div className="rounded-card border border-lineStrong bg-codebg p-4 font-mono text-xs text-slate-200 shadow-2xl">
                <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-red-500/80" />
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-500/80" />
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
                  </div>
                  <span className="text-[11px] text-slate-400">
                    zero-disk-secrets — bash
                  </span>
                </div>
                <div className="space-y-2 leading-relaxed">
                  <p className="text-slate-400">
                    # No .env file on laptop. Injects into RAM + auto-revokes:
                  </p>
                  <p className="text-emerald-400">
                    $ npx aegislease run --project billing --env dev --db -- npm
                    run dev
                  </p>
                  <p className="text-slate-300">
                    ✓ Unwrapped 6 secrets in RAM (KEK v2 → AES-256-GCM)
                  </p>
                  <p className="text-sky-300">
                    ✓ Provisioned Postgres role{" "}
                    <span className="underline">lease_8f2a91c04b12</span> (TTL:
                    30m, READ_ONLY)
                  </p>
                  <p className="text-slate-300">
                    ✓ Server listening on http://localhost:3000
                  </p>
                  <p className="text-amber-300">
                    ^C Caught SIGINT → pg_terminate_backend + DROP ROLE
                    completed in 19ms.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* LIVE ZERO-LOGIN SQL SANDBOX */}
      <section id="sandbox" className="border-b border-line py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mb-8 max-w-2xl">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-accent">
              Interactive Proof • Zero Signup Required
            </span>
            <h2 className="mt-1.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              Test Dynamic PostgreSQL Role Leasing & Emergency Kill Switch Live
            </h2>
            <p className="mt-2 text-sm text-inkMuted">
              Issue a real 45-second PostgreSQL user on our sandbox container,
              verify <code className="font-mono">SELECT</code> works while{" "}
              <code className="font-mono">DELETE</code>/<code className="font-mono">DROP</code>{" "}
              are blocked at the wire level, then hit the Kill Switch to sever the
              session immediately.
            </p>
          </div>

          <LiveSqlSandbox />
        </div>
      </section>

      {/* 4 CORE ARCHITECTURAL PILLARS */}
      <section id="architecture" className="border-b border-line py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mb-10 max-w-2xl">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-accent">
              Defense-in-Depth Architecture
            </span>
            <h2 className="mt-1.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              HashiCorp Vault&apos;s dynamic security with 2-minute DX
            </h2>
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                icon: Lock,
                title: "Two-Layer AES-256-GCM Envelope Encryption",
                desc: "Every secret version gets a unique 256-bit DEK wrapped by a Master KEK. Rotate Master KEKs across thousands of secrets without decrypting ciphertexts.",
              },
              {
                icon: Database,
                title: "Dynamic PostgreSQL Role Broker",
                desc: "Creates short-lived READ_ONLY or READ_WRITE database roles with connection caps, statement timeouts, BullMQ delayed reapers, and pg_advisory_lock DDL safety.",
              },
              {
                icon: Zap,
                title: "Scoped API Proxy (Redis Lua Quotas)",
                desc: "Let interns or agents call OpenAI & Stripe via temporary lse_pxy_ tokens with atomic Redis Lua request caps—without ever exposing your real sk_live key.",
              },
              {
                icon: Terminal,
                title: "RAM-Only Developer CLI",
                desc: "npx aegislease run spawns your app with secrets injected strictly into child-process memory and revokes active leases automatically on Ctrl+C.",
              },
              {
                icon: Flame,
                title: "Bot-Safe Burn-After-Reading Links",
                desc: "Share one-time credentials over WhatsApp or Slack safely. Protected against link-preview bots and wiped atomically via Redis GETDEL on first reveal.",
              },
              {
                icon: Link2,
                title: "Tamper-Evident SHA-256 Audit Chain",
                desc: "Every event is cryptographically chained to the previous entry hash and streamed live over SSE—mathematically detecting any SQL row edit or deletion.",
              },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-card border border-line bg-surface p-5 transition hover:border-lineStrong"
              >
                <div className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-btn border border-line bg-elevated">
                  <item.icon className="h-4 w-4 text-accent" />
                </div>
                <h3 className="text-sm font-bold text-ink">{item.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-inkMuted">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 4-TIER SAAS PRICING */}
      <section id="pricing" className="py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mb-10 text-center">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-accent">
              Multi-Tenant SaaS Plans
            </span>
            <h2 className="mt-1.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              Built to scale from solo hackathons to production orgs
            </h2>
            <p className="mt-2 text-sm text-inkMuted">
              All plan quotas are enforced directly in the AegisLease control
              plane.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
            {TIERS.map((plan) => (
              <div
                key={plan.tier}
                className={`flex flex-col justify-between rounded-card border p-5 ${
                  plan.popular
                    ? "border-accent bg-surface shadow-lg"
                    : "border-line bg-surface"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-ink">{plan.name}</h3>
                    {plan.popular && (
                      <span className="rounded bg-accent px-2 py-0.5 text-[10px] font-bold uppercase text-accentFg">
                        Popular
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-inkMuted">{plan.tagline}</p>
                  <div className="mt-4 border-b border-line pb-4">
                    <span className="text-2xl font-extrabold text-ink">
                      {plan.priceLabel}
                    </span>
                  </div>

                  <ul className="mt-4 space-y-2.5 text-xs text-inkMuted">
                    {plan.highlights.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Link
                  href="/register"
                  className={`mt-6 block w-full rounded-btn py-2 text-center text-xs font-semibold transition ${
                    plan.popular
                      ? "bg-accent text-accentFg hover:bg-accentHover"
                      : "border border-lineStrong bg-elevated text-ink hover:border-accent"
                  }`}
                >
                  Start with {plan.name}
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-line py-8 text-center text-xs text-inkMuted">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-accent" />
            <span className="font-semibold text-ink">AegisLease</span>
            <span>— Zero-Trust Secret Vault & Ephemeral Lease Broker</span>
          </div>
          <div className="flex items-center gap-4">
            <Link href="/burn" className="hover:text-ink">
              Burn-After-Reading Share
            </Link>
            <Link href="/dashboard" className="hover:text-ink">
              Vault Console
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
