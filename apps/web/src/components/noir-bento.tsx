"use client";

import React, { useEffect, useState } from "react";
import {
  KeyRound,
  Database,
  Gauge,
  Terminal,
  Flame,
  Link2,
  RotateCw,
  Zap,
} from "lucide-react";
import { SpotlightCard } from "@/components/visual-effects";

/**
 * Studio Monochrome Noir Architecture Bento — Resend / Linear / Cursor Craft.
 * Uses brushed platinum, titanium silver, and warm champagne highlights
 * instead of AI-cliché neon mint/cyan headings.
 */
export function NoirArchitectureBento() {
  const [kekVersion, setKekVersion] = useState(2);
  const [rotating, setRotating] = useState(false);
  const [pgTick, setPgTick] = useState(0);
  const [remainingQuota, setRemainingQuota] = useState(98);
  const [lastEvalMs, setLastEvalMs] = useState("0.36");
  const [subTab, setSubTab] = useState<"cli" | "burn" | "audit">("cli");

  useEffect(() => {
    const id = setInterval(() => {
      setPgTick((t) => (t + 1) % 3);
    }, 2400);
    return () => clearInterval(id);
  }, []);

  const triggerKekRotate = () => {
    setRotating(true);
    setTimeout(() => {
      setKekVersion((v) => (v >= 9 ? 1 : v + 1));
      setRotating(false);
    }, 380);
  };

  const simulateLuaCall = () => {
    setRemainingQuota((q) => (q <= 0 ? 100 : q - 1));
    setLastEvalMs((0.31 + Math.random() * 0.14).toFixed(2));
  };

  return (
    <div className="mt-12 grid gap-5 lg:grid-cols-12">
      {/* BENTO 1 (7 Cols): Two-Layer AES-256-GCM Envelope & KEK Keyring */}
      <SpotlightCard
        glowColor="rgba(255, 255, 255, 0.08)"
        className="specular-card rounded-2xl border border-white/[0.1] p-6 sm:p-8 lg:col-span-7"
      >
        <div className="flex h-full flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 font-mono text-[11px] text-neutral-300">
                <KeyRound className="h-3 w-3 text-white" />
                Envelope Cryptography
              </span>
              <span className="font-mono text-[11px] text-neutral-500">
                0 Ciphertext Decryptions
              </span>
            </div>

            <h3 className="mt-4 text-xl font-semibold tracking-tight text-white sm:text-2xl">
              Rotate master keys across 500k secrets in milliseconds.
            </h3>
            <p className="mt-2 max-w-xl text-xs leading-relaxed text-neutral-400 sm:text-sm">
              Every secret version generates a unique 256-bit{" "}
              <strong className="text-neutral-200">DEK</strong> wrapped by your
              org&apos;s <strong className="text-neutral-200">Master KEK</strong>.
              Rotating the KEK re-wraps only the tiny DEKs—your actual secret
              ciphertexts never touch RAM.
            </p>
          </div>

          <div className="mt-7 rounded-xl border border-white/[0.09] bg-[#040406] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3.5">
              <div className="flex items-center gap-2.5 font-mono text-xs">
                <span className="h-1.5 w-1.5 rounded-full bg-white" />
                <span className="text-neutral-400">Active Keyring:</span>
                <span className="rounded border border-white/15 bg-white/10 px-2 py-0.5 font-semibold text-white">
                  KEK_v0{kekVersion}
                </span>
              </div>

              <button
                type="button"
                onClick={triggerKekRotate}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 font-mono text-[11px] font-semibold text-neutral-950 transition hover:bg-neutral-200"
              >
                <RotateCw
                  className={`h-3 w-3 ${rotating ? "animate-spin" : ""}`}
                />
                Rotate Master KEK
              </button>
            </div>

            <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
              {[
                { name: "STRIPE_LIVE_KEY", dek: "dek_9f2a..81" },
                { name: "PROD_PG_ROOT", dek: "dek_4c10..e7" },
                { name: "OPENAI_ORG_KEY", dek: "dek_7b31..d9" },
              ].map((item) => (
                <div
                  key={item.name}
                  className={`rounded-lg border p-3 font-mono text-[11px] transition-all duration-300 ${
                    rotating
                      ? "border-white/50 bg-white/[0.09]"
                      : "border-white/[0.07] bg-white/[0.02]"
                  }`}
                >
                  <div className="truncate font-semibold text-neutral-200">
                    {item.name}
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[10px]">
                    <span className="text-neutral-400">{item.dek}</span>
                    <span className="font-semibold text-white">
                      → v0{kekVersion}
                    </span>
                  </div>
                  <div className="mt-1.5 rounded bg-black/70 px-2 py-1 text-[9px] text-neutral-500">
                    Ciphertext untouched
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </SpotlightCard>

      {/* BENTO 2 (5 Cols): Dynamic PostgreSQL Role Broker */}
      <SpotlightCard
        glowColor="rgba(255, 255, 255, 0.08)"
        className="specular-card rounded-2xl border border-white/[0.1] p-6 sm:p-8 lg:col-span-5"
      >
        <div className="flex h-full flex-col justify-between">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 font-mono text-[11px] text-neutral-300">
              <Database className="h-3 w-3 text-white" />
              Dynamic PostgreSQL Broker
            </span>

            <h3 className="mt-4 text-xl font-semibold tracking-tight text-white">
              Self-destructing SQL users with active PID kill.
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-neutral-400 sm:text-sm">
              Serialized with{" "}
              <code className="font-mono text-neutral-200">pg_advisory_lock</code>{" "}
              and reaped by BullMQ workers that sever open connections via{" "}
              <code className="font-mono text-neutral-200">
                pg_terminate_backend
              </code>
              .
            </p>
          </div>

          <div className="mt-6 space-y-2 rounded-xl border border-white/[0.09] bg-[#040406] p-4 font-mono text-[11px]">
            {[
              { step: "1. CREATE ROLE lease_8f2a", badge: "CONN LIMIT 3" },
              { step: "2. GRANT SELECT • timeout=5s", badge: "VALID +30m" },
              { step: "3. pg_terminate_backend(pid)", badge: "DROP 11ms" },
            ].map((row, idx) => (
              <div
                key={row.step}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 transition ${
                  pgTick === idx
                    ? "border-white/35 bg-white/[0.08] text-white"
                    : "border-white/[0.05] bg-white/[0.02] text-neutral-500"
                }`}
              >
                <span>{row.step}</span>
                <span className="text-[10px] text-neutral-300">{row.badge}</span>
              </div>
            ))}
          </div>
        </div>
      </SpotlightCard>

      {/* BENTO 3 (5 Cols): Scoped API Secret Proxy with Redis Lua */}
      <SpotlightCard
        glowColor="rgba(255, 255, 255, 0.08)"
        className="specular-card rounded-2xl border border-white/[0.1] p-6 sm:p-8 lg:col-span-5"
      >
        <div className="flex h-full flex-col justify-between">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 font-mono text-[11px] text-neutral-300">
              <Gauge className="h-3 w-3 text-white" />
              Redis Lua API Proxy
            </span>

            <h3 className="mt-4 text-xl font-semibold tracking-tight text-white">
              Meter OpenAI & Stripe keys without exposing them.
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-neutral-400 sm:text-sm">
              Hand contractors or AI agents an{" "}
              <code className="font-mono text-neutral-200">lse_pxy_</code> token.
              Single-threaded Redis Lua enforces exact call caps with zero race
              conditions while real{" "}
              <code className="font-mono text-neutral-200">sk_live</code> keys
              stay in server RAM.
            </p>
          </div>

          <div className="mt-6 rounded-xl border border-white/[0.09] bg-[#040406] p-4 font-mono text-xs">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-neutral-200">lse_pxy_9k2m → OpenAI</span>
              <span className="text-neutral-400">{lastEvalMs}ms Lua EVAL</span>
            </div>

            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-neutral-900">
              <div
                className="h-full rounded-full bg-gradient-to-r from-neutral-400 to-white transition-all duration-300"
                style={{ width: `${remainingQuota}%` }}
              />
            </div>

            <div className="mt-3 flex items-center justify-between">
              <span className="text-[11px] text-neutral-400">
                Quota:{" "}
                <strong className="text-white">{remainingQuota}/100</strong>{" "}
                calls left
              </span>
              <button
                type="button"
                onClick={simulateLuaCall}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-white hover:text-black"
              >
                <Zap className="h-3 w-3" />
                Simulate Call
              </button>
            </div>
          </div>
        </div>
      </SpotlightCard>

      {/* BENTO 4 (7 Cols): Zero-Disk CLI + Burn + Audit */}
      <SpotlightCard
        glowColor="rgba(255, 255, 255, 0.08)"
        className="specular-card rounded-2xl border border-white/[0.1] p-6 sm:p-8 lg:col-span-7"
      >
        <div className="flex h-full flex-col justify-between">
          <div>
            <div className="flex flex-wrap gap-2">
              {[
                { id: "cli", label: "RAM-Only CLI", icon: Terminal },
                { id: "burn", label: "Bot-Safe Burn Links", icon: Flame },
                { id: "audit", label: "SHA-256 Audit SSE", icon: Link2 },
              ].map((t) => {
                const active = subTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSubTab(t.id as "cli" | "burn" | "audit")}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono text-[11px] font-semibold transition ${
                      active
                        ? "bg-white text-neutral-950"
                        : "border border-white/10 bg-white/[0.03] text-neutral-400 hover:text-white"
                    }`}
                  >
                    <t.icon className="h-3 w-3" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {subTab === "cli" && (
              <div className="mt-5">
                <h3 className="text-xl font-semibold tracking-tight text-white">
                  Zero <code className="font-mono text-white">.env</code> files
                  ever written to developer laptops.
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-neutral-400 sm:text-sm">
                  <code className="font-mono text-neutral-200">
                    npx aegislease run
                  </code>{" "}
                  injects decrypted secrets and fresh PostgreSQL URLs directly
                  into child-process memory—trapping{" "}
                  <code className="font-mono">SIGINT</code> (
                  <code className="font-mono">Ctrl+C</code>) to revoke database
                  roles automatically on exit.
                </p>
              </div>
            )}

            {subTab === "burn" && (
              <div className="mt-5">
                <h3 className="text-xl font-semibold tracking-tight text-white">
                  One-time links immune to Slack & WhatsApp preview bots.
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-neutral-400 sm:text-sm">
                  Chat link-unfurl crawlers hit non-destructive{" "}
                  <code className="font-mono text-neutral-200">GET /meta</code>,
                  while human reveal triggers atomic Redis{" "}
                  <code className="font-mono text-white">GETDEL</code>—destroying
                  ciphertext in a single CPU operation.
                </p>
              </div>
            )}

            {subTab === "audit" && (
              <div className="mt-5">
                <h3 className="text-xl font-semibold tracking-tight text-white">
                  Cryptographic hash-chained ledger streamed live via SSE.
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-neutral-400 sm:text-sm">
                  Every tenant&apos;s events are serialized with{" "}
                  <code className="font-mono text-neutral-200">
                    pg_advisory_xact_lock
                  </code>{" "}
                  and chained with canonical{" "}
                  <code className="font-mono text-white">SHA-256</code>{" "}
                  hashes—detecting even a 1-byte direct database tamper.
                </p>
              </div>
            )}
          </div>

          <div className="mt-6 rounded-xl border border-white/[0.09] bg-[#040406] p-4 font-mono text-xs">
            {subTab === "cli" && (
              <div className="space-y-2 text-[11px]">
                <div className="text-neutral-300">
                  $ npx aegislease run --project api --env staging --db -- npm
                  run dev
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="rounded border border-white/15 bg-white/[0.06] px-2.5 py-1 text-white">
                    ✓ 12 secrets → child RAM
                  </span>
                  <span className="rounded border border-white/15 bg-white/[0.06] px-2.5 py-1 text-neutral-200">
                    ✓ DATABASE_URL=lease_4c10
                  </span>
                  <span className="rounded border border-white/10 bg-white/[0.02] px-2.5 py-1 text-neutral-400">
                    0 bytes on SSD
                  </span>
                </div>
              </div>
            )}

            {subTab === "burn" && (
              <div className="grid gap-2.5 text-[11px] sm:grid-cols-2">
                <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
                  <div className="text-neutral-500">1. WhatsApp / Slack Bot</div>
                  <div className="mt-1 font-semibold text-neutral-200">
                    GET /meta → Safe Preview (Secret Kept)
                  </div>
                </div>
                <div className="rounded-lg border border-white/25 bg-white/[0.07] p-3">
                  <div className="text-neutral-400">2. Recipient Clicks Reveal</div>
                  <div className="mt-1 font-semibold text-white">
                    POST /consume → Redis GETDEL (Shredded)
                  </div>
                </div>
              </div>
            )}

            {subTab === "audit" && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
                  <div className="text-neutral-500">#104 LEASE_MINT</div>
                  <div className="text-neutral-300">9f2a8c10…</div>
                </div>
                <span className="text-neutral-600">──▶</span>
                <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
                  <div className="text-neutral-500">#105 KEK_ROTATE</div>
                  <div className="text-neutral-300">3d81e44b…</div>
                </div>
                <span className="text-neutral-600">──▶</span>
                <div className="rounded-lg border border-white/35 bg-white/[0.09] px-3 py-2">
                  <div className="text-white">#106 KILL_SWITCH</div>
                  <div className="text-neutral-200">7c09b12f… [HEAD]</div>
                </div>
              </div>
            )}
          </div>
        </div>
      </SpotlightCard>
    </div>
  );
}
