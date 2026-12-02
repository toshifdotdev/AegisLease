"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  KeyRound,
  Database,
  Gauge,
  Terminal,
  ShieldAlert,
  Cpu,
  Lock,
  RotateCw,
  Zap,
} from "lucide-react";
import { SpotlightCard } from "@/components/visual-effects";

/**
 * Studio Monochrome Noir Architecture Bento · Pure First-Party Brand Copy.
 */
export function NoirArchitectureBento() {
  const [kekVersion, setKekVersion] = useState(3);
  const [rotating, setRotating] = useState(false);
  const [pgTick, setPgTick] = useState(0);
  const [spentCents, setSpentCents] = useState(142);
  const [remainingQuota, setRemainingQuota] = useState(94);
  const [lastEvalMs, setLastEvalMs] = useState("0.34");
  const [subTab, setSubTab] = useState<"mcp" | "cli" | "canary" | "sso">("mcp");

  useEffect(() => {
    const id = setInterval(() => {
      setPgTick((t) => (t + 1) % 4);
    }, 2200);
    return () => clearInterval(id);
  }, []);

  const triggerKekRotate = () => {
    setRotating(true);
    setTimeout(() => {
      setKekVersion((v) => (v >= 9 ? 1 : v + 1));
      setRotating(false);
    }, 360);
  };

  const simulateLuaCall = () => {
    setRemainingQuota((q) => (q <= 1 ? 100 : q - 1));
    setSpentCents((c) => (c >= 485 ? 25 : c + 15));
    setLastEvalMs((0.29 + Math.random() * 0.12).toFixed(2));
  };

  const spendPct = Math.min(100, (spentCents / 500) * 100);

  return (
    <div className="mt-12 grid gap-5 lg:grid-cols-12">
      {/* BENTO 1 (7 Cols): Per-Tenant Two-Layer AES-256-GCM Envelope */}
      <SpotlightCard
        glowColor="rgba(255, 255, 255, 0.08)"
        className="specular-card rounded-2xl border border-white/[0.1] p-6 sm:p-8 lg:col-span-7"
      >
        <div className="flex h-full flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 rounded-md border border-white/[0.14] bg-white/[0.03] px-2.5 py-1 font-mono text-[11px] text-neutral-300">
                <KeyRound className="h-3 w-3 text-white" />
                Per-Tenant Envelope Vault
              </span>
              <span className="font-mono text-[11px] text-neutral-500">
                19,700 DEK re-wraps/sec · 0 plaintext reads
              </span>
            </div>

            <h3 className="mt-4 text-xl font-semibold tracking-tight text-white sm:text-2xl">
              Isolated tenant KEKs with zero-decryption key rotation.
            </h3>
            <p className="mt-2 max-w-xl text-xs leading-relaxed text-neutral-400 sm:text-sm">
              Every secret mints a random 256-bit{" "}
              <strong className="text-neutral-200">DEK</strong> wrapped by that
              organization&apos;s own isolated{" "}
              <strong className="text-neutral-200">Tenant KEK</strong> (with
              optional cloud KMS auto-unseal). Rotating keys re-wraps only the
              32-byte DEKs, so secret ciphertexts never enter RAM.
            </p>
          </div>

          <div className="mt-7 rounded-xl border border-white/[0.09] bg-[#040406] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3.5">
              <div className="flex items-center gap-2.5 font-mono text-xs tabular-nums">
                <span className="h-1.5 w-1.5 rounded-full bg-white" />
                <span className="text-neutral-400">Tenant Keyring:</span>
                <span className="rounded border border-white/15 bg-white/10 px-2 py-0.5 font-semibold text-white">
                  ORG_KEK_v0{kekVersion}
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
                Rotate Tenant KEK
              </button>
            </div>

            <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
              {[
                { name: "PAYMENT_LIVE_KEY", dek: "dek_9f2a..81" },
                { name: "PRIMARY_PG_ADMIN", dek: "dek_4c10..e7" },
                { name: "LLM_GATEWAY_ROOT", dek: "dek_7b31..d9" },
              ].map((item) => (
                <div
                  key={item.name}
                  className={`rounded-lg border p-3 font-mono text-[11px] tabular-nums transition-all duration-300 ${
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
                    keyType: &quot;org&quot; · untouched
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </SpotlightCard>

      {/* BENTO 2 (5 Cols): Dynamic PostgreSQL Role Broker + Verified Rotation */}
      <SpotlightCard
        glowColor="rgba(255, 255, 255, 0.08)"
        className="specular-card rounded-2xl border border-white/[0.1] p-6 sm:p-8 lg:col-span-5"
      >
        <div className="flex h-full flex-col justify-between">
          <div>
            <span className="inline-flex items-center gap-2 rounded-md border border-white/[0.14] bg-white/[0.03] px-2.5 py-1 font-mono text-[11px] text-neutral-300">
              <Database className="h-3 w-3 text-white" />
              Dynamic PostgreSQL Broker
            </span>

            <h3 className="mt-4 text-xl font-semibold tracking-tight text-white">
              Ephemeral SQL roles &amp; verified admin rotation.
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-neutral-400 sm:text-sm">
              Serialized via{" "}
              <code className="font-mono text-neutral-200">pg_advisory_lock</code>,
              backed by verified root rotation with automatic rollback on probe
              failure, and reaped via{" "}
              <code className="font-mono text-neutral-200">
                pg_terminate_backend
              </code>
              .
            </p>
          </div>

          <div className="mt-6 space-y-2 rounded-xl border border-white/[0.09] bg-[#040406] p-4 font-mono text-[11px] tabular-nums">
            {[
              { step: "1. CREATE ROLE lease_8f2a", badge: "CONN LIMIT 3" },
              { step: "2. GRANT SELECT · timeout=5s", badge: "VALID +30m" },
              { step: "3. ALTER ROLE root + Probe SELECT 1", badge: "VERIFIED" },
              { step: "4. pg_terminate_backend(pid)", badge: "DROP 11ms" },
            ].map((row, idx) => (
              <div
                key={row.step}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 transition ${
                  pgTick === idx
                    ? "border-white/35 bg-white/[0.08] text-white"
                    : "border-white/[0.05] bg-white/[0.02] text-neutral-500"
                }`}
              >
                <span className="truncate pr-2">{row.step}</span>
                <span className="shrink-0 text-[10px] text-neutral-300">
                  {row.badge}
                </span>
              </div>
            ))}
          </div>
        </div>
      </SpotlightCard>

      {/* BENTO 3 (5 Cols): AI-Agent Firewall Proxy with Micro-USD Spend Caps */}
      <SpotlightCard
        glowColor="rgba(255, 255, 255, 0.08)"
        className="specular-card rounded-2xl border border-white/[0.1] p-6 sm:p-8 lg:col-span-5"
      >
        <div className="flex h-full flex-col justify-between">
          <div>
            <span className="inline-flex items-center gap-2 rounded-md border border-white/[0.14] bg-white/[0.03] px-2.5 py-1 font-mono text-[11px] text-neutral-300">
              <Gauge className="h-3 w-3 text-white" />
              AI-Agent Proxy Firewall
            </span>

            <h3 className="mt-4 text-xl font-semibold tracking-tight text-white">
              Micro-USD spend caps &amp; SSE streaming without raw keys.
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-neutral-400 sm:text-sm">
              Issue autonomous agents an{" "}
              <code className="font-mono text-neutral-200">lse_pxy_</code> handle
              locked by HTTP verb, URL prefix, RPM, and dollar budget in atomic
              Redis Lua while real upstream API keys remain sealed in vault RAM.
            </p>
          </div>

          <div className="mt-6 rounded-xl border border-white/[0.09] bg-[#040406] p-4 font-mono text-xs tabular-nums">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-neutral-200">
                agent:autonomous-worker → LLM Gateway
              </span>
              <span className="text-neutral-400">{lastEvalMs}ms Lua EVAL</span>
            </div>

            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-neutral-900">
              <div
                className="h-full rounded-full bg-gradient-to-r from-neutral-500 to-white transition-all duration-300"
                style={{ width: `${spendPct}%` }}
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-neutral-400">
                Budget:{" "}
                <strong className="text-white">
                  ${(spentCents / 100).toFixed(2)} / $5.00
                </strong>{" "}
                ·{" "}
                <span className="text-neutral-500">{remainingQuota} req left</span>
              </div>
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

      {/* BENTO 4 (7 Cols): MCP Server + RAM CLI + Canary Honey-Traps + Enterprise SSO */}
      <SpotlightCard
        glowColor="rgba(255, 255, 255, 0.08)"
        className="specular-card rounded-2xl border border-white/[0.1] p-6 sm:p-8 lg:col-span-7"
      >
        <div className="flex h-full flex-col justify-between">
          <div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: "mcp", label: "Model Context Protocol", icon: Cpu },
                { id: "cli", label: "RAM CLI + Scrubbing", icon: Terminal },
                { id: "canary", label: "Canary Honey-Traps", icon: ShieldAlert },
                { id: "sso", label: "SAML 2.0 & SCIM 2.0", icon: Lock },
              ].map((t) => {
                const active = subTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      setSubTab(t.id as "mcp" | "cli" | "canary" | "sso")
                    }
                    className={`relative z-10 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono text-[11px] font-semibold transition-colors duration-200 ${
                      active
                        ? "text-neutral-950"
                        : "border border-white/10 bg-white/[0.03] text-neutral-400 hover:text-white"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="bento-subtab-pill"
                        transition={{
                          type: "spring",
                          stiffness: 440,
                          damping: 32,
                        }}
                        className="absolute inset-0 -z-10 rounded-lg bg-white"
                      />
                    )}
                    <t.icon className="h-3 w-3" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={`bento-copy-${subTab}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              >
                {subTab === "mcp" && (
                  <div className="mt-5">
                    <h3 className="text-xl font-semibold tracking-tight text-white">
                      Zero-secret tool execution over Model Context Protocol.
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-neutral-400 sm:text-sm">
                      Both local stdio{" "}
                      <code className="font-mono text-neutral-200">
                        @aegislease/mcp-server
                      </code>{" "}
                      and hosted{" "}
                      <code className="font-mono text-neutral-200">
                        POST /api/mcp
                      </code>{" "}
                      expose{" "}
                      <code className="font-mono text-white">
                        aegis_proxy_call
                      </code>
                      , so AI agents invoke authenticated APIs and ephemeral SQL
                      roles without secret values ever entering model context
                      windows.
                    </p>
                  </div>
                )}

                {subTab === "cli" && (
                  <div className="mt-5">
                    <h3 className="text-xl font-semibold tracking-tight text-white">
                      Zero <code className="font-mono text-white">.env</code>{" "}
                      files on disk, plus live stdout secret redaction.
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-neutral-400 sm:text-sm">
                      <code className="font-mono text-neutral-200">
                        npx aegislease run
                      </code>{" "}
                      injects decrypted bundles and dynamic PostgreSQL
                      credentials into child RAM, scrubs accidental{" "}
                      <code className="font-mono text-white">
                        [REDACTED:AEGIS]
                      </code>{" "}
                      leaks from stdout/stderr, and drops SQL roles on{" "}
                      <code className="font-mono">Ctrl+C</code>.
                    </p>
                  </div>
                )}

                {subTab === "canary" && (
                  <div className="mt-5">
                    <h3 className="text-xl font-semibold tracking-tight text-white">
                      Decoy credentials &amp; honey-burn links that sever
                      attackers in 15ms.
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-neutral-400 sm:text-sm">
                      Plant <code className="font-mono text-neutral-200">cny_</code>{" "}
                      honey-URLs in prod or share Honey-Burn links. If
                      exfiltrated and probed, AegisLease returns a realistic IAM{" "}
                      <code className="font-mono text-neutral-200">
                        403 AccessDenied
                      </code>{" "}
                      decoy while firing CRITICAL alerts and triggering the
                      Project Kill Switch automatically.
                    </p>
                  </div>
                )}

                {subTab === "sso" && (
                  <div className="mt-5">
                    <h3 className="text-xl font-semibold tracking-tight text-white">
                      Citadel Enterprise W3C SAML 2.0, OIDC PKCE &amp; SCIM 2.0.
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-neutral-400 sm:text-sm">
                      Connect any corporate SAML 2.0 or OIDC identity provider
                      with replay-guarded assertions and RFC 7644{" "}
                      <code className="font-mono text-neutral-200">
                        /scim/v2/Users
                      </code>{" "}
                      provisioning. Suspending a user in your directory revokes
                      every active session and CLI PAT in O(1) Redis time.
                    </p>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="mt-6 overflow-hidden rounded-xl border border-white/[0.09] bg-[#040406] p-4 font-mono text-xs">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={`bento-code-${subTab}`}
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                transition={{ duration: 0.16 }}
              >
                {subTab === "mcp" && (
                  <div className="space-y-2 text-[11px]">
                    <div className="text-neutral-400">
                      {`// mcp.json: AI agent never sees raw API key or root DB password`}
                    </div>
                    <div className="text-neutral-200">
                      {`tool: "aegis_proxy_call" -> lease: "lse_pxy_8k2a" -> 200 OK (0 secrets in prompt)`}
                    </div>
                  </div>
                )}

                {subTab === "cli" && (
                  <div className="space-y-2 text-[11px]">
                    <div className="text-neutral-300">
                      $ npx aegislease run --project api --env staging --db -- node server.js
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="rounded border border-white/15 bg-white/[0.06] px-2.5 py-1 text-white">
                        ✓ 14 secrets → child RAM
                      </span>
                      <span className="rounded border border-white/15 bg-white/[0.06] px-2.5 py-1 text-neutral-200">
                        ✓ stdout [REDACTED:AEGIS]
                      </span>
                      <span className="rounded border border-white/10 bg-white/[0.02] px-2.5 py-1 text-neutral-400">
                        0 bytes on SSD
                      </span>
                    </div>
                  </div>
                )}

                {subTab === "canary" && (
                  <div className="grid gap-2.5 text-[11px] sm:grid-cols-2">
                    <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
                      <div className="text-neutral-500">
                        1. Attacker Probes Leaked Key
                      </div>
                      <div className="mt-1 font-semibold text-neutral-200">
                        GET /api/canary/cny_4f9a → 403 IAM Decoy
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/25 bg-white/[0.07] p-3">
                      <div className="text-neutral-400">
                        2. Autonomous Defense
                      </div>
                      <div className="mt-1 font-semibold text-white">
                        All Project DB Roles &amp; Proxies Severed
                      </div>
                    </div>
                  </div>
                )}

                {subTab === "sso" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
                      <div className="text-neutral-500">
                        Directory Offboarding
                      </div>
                      <div className="text-neutral-200">
                        PATCH /scim/v2/Users active=false
                      </div>
                    </div>
                    <span className="text-neutral-600">──▶</span>
                    <div className="rounded-lg border border-white/30 bg-white/[0.08] px-3 py-2">
                      <div className="text-white">Instant Lockout</div>
                      <div className="text-neutral-300">
                        JWT + Refresh + PATs Purged
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </SpotlightCard>
    </div>
  );
}
