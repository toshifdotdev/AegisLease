"use client";

import React, { useEffect, useState } from "react";
import {
  Flame,
  Copy,
  Check,
  ShieldCheck,
  ShieldAlert,
  Clock,
  Lock,
} from "lucide-react";
import { Navbar } from "@/components/navbar";
import { SiteFooter } from "@/components/site-footer";
import { NoirBeamCanvas } from "@/components/visual-effects";
import { apiFetch, getStoredSession } from "@/lib/api";

interface CreatedBurnLink {
  token: string;
  label: string | null;
  ttlSeconds: number;
  expiresAt: string;
}

interface OrgOption {
  id: string;
  name: string;
}

interface ProjectOption {
  id: string;
  name: string;
}

const TTL_PRESETS = [
  { label: "5m", value: 300 },
  { label: "15m", value: 900 },
  { label: "1h", value: 3600 },
  { label: "6h", value: 21600 },
  { label: "24h", value: 86400 },
] as const;

export default function CreateBurnLinkPage() {
  const [payload, setPayload] = useState("");
  const [label, setLabel] = useState("");
  const [ttlSeconds, setTtlSeconds] = useState(900);
  const [orgs, setOrgs] = useState<OrgOption[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState("");
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [honeyEnabled, setHoneyEnabled] = useState(false);
  const [honeyProjectId, setHoneyProjectId] = useState("");
  const [honeyAutoKill, setHoneyAutoKill] = useState(true);
  const [created, setCreated] = useState<CreatedBurnLink | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getStoredSession()) return;
    apiFetch<{ organizations: OrgOption[] }>("/api/auth/me")
      .then((me) => {
        setOrgs(me.organizations ?? []);
        if (me.organizations?.[0]) {
          setSelectedOrgId(me.organizations[0].id);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!selectedOrgId) return;
    apiFetch<{ projects: ProjectOption[] }>(
      `/api/orgs/${selectedOrgId}/projects`
    )
      .then((res) => {
        setProjects(res.projects ?? []);
        if (res.projects?.[0]) {
          setHoneyProjectId(res.projects[0].id);
        }
      })
      .catch(() => undefined);
  }, [selectedOrgId]);

  const shareUrl =
    created && typeof window !== "undefined"
      ? `${window.location.origin}/burn/${created.token}`
      : "";

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        payload,
        ttlSeconds,
        label: label.trim() || undefined,
      };
      if (selectedOrgId) {
        body.organizationId = selectedOrgId;
      }
      if (honeyEnabled && honeyProjectId) {
        body.honey = {
          projectId: honeyProjectId,
          autoKillSwitch: honeyAutoKill,
        };
      }

      const res = await apiFetch<CreatedBurnLink>("/api/burn", {
        method: "POST",
        body: JSON.stringify(body),
        skipAuth: !selectedOrgId,
      });
      setCreated(res);
      setPayload("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="film-grain relative flex min-h-screen flex-col justify-between overflow-hidden bg-canvas">
      <NoirBeamCanvas />
      <div>
        <Navbar />

        <main className="relative z-10 mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
          <div className="mb-8">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-1 font-mono text-[11px] text-neutral-300">
              <Flame className="h-3.5 w-3.5 text-white" />
              <span>Atomic Redis GETDEL · Unfurl-Bot Safe</span>
            </div>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
              Send a secret{" "}
              <span className="font-display-serif font-normal italic">once</span>
              —never leave it in chat logs.
            </h1>
            <p className="mt-2 max-w-2xl text-xs leading-relaxed text-neutral-400 sm:text-sm">
              Payloads are envelope-encrypted in Redis RAM with{" "}
              <code className="font-mono text-neutral-200">AES-256-GCM</code>.
              Automated link-preview crawlers hit non-destructive{" "}
              <code className="font-mono text-neutral-200">GET /meta</code>,
              while human reveal executes single-instruction{" "}
              <code className="font-mono text-white">GETDEL</code>.
            </p>
          </div>

          {!created ? (
            <form
              onSubmit={handleCreate}
              className="specular-card space-y-5 rounded-2xl border border-white/[0.11] bg-[#08080b] p-6 sm:p-8"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                    Public Reference Label (Optional)
                  </label>
                  <input
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="Staging webhook signing key"
                    className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 text-xs"
                  />
                </div>

                <div>
                  <label className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                    Unopened Self-Destruct TTL
                  </label>
                  <div className="mt-1.5 grid grid-cols-5 gap-1.5">
                    {TTL_PRESETS.map((preset) => {
                      const active = ttlSeconds === preset.value;
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => setTtlSeconds(preset.value)}
                          className={`rounded-lg py-2 font-mono text-xs font-medium transition ${
                            active
                              ? "bg-white text-neutral-950"
                              : "border border-white/10 bg-white/[0.03] text-neutral-400 hover:text-white"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                  Secret Payload (.env block, API key, SSH PEM, or SQL URL)
                </label>
                <textarea
                  required
                  rows={6}
                  value={payload}
                  onChange={(e) => setPayload(e.target.value)}
                  placeholder={
                    "WEBHOOK_SIGNING_SECRET=whsec_9a8b7c6d5e...\nLLM_GATEWAY_KEY=agl_gw_..."
                  }
                  spellCheck={false}
                  className="noir-input mt-1.5 w-full rounded-xl p-4 font-mono text-xs leading-relaxed"
                />
              </div>

              {orgs.length > 0 && projects.length > 0 && (
                <div className="rounded-xl border border-white/[0.09] bg-black/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <ShieldAlert className="h-4 w-4 text-neutral-300" />
                      <div>
                        <div className="text-xs font-semibold text-white">
                          Arm as Honey-Burn Intrusion Tripwire
                        </div>
                        <div className="text-[11px] text-neutral-400">
                          Looks identical to a normal burn link, but opening it
                          fires a CRITICAL canary alert &amp; optional Kill Switch.
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setHoneyEnabled((v) => !v)}
                      className={`rounded-full px-3.5 py-1 font-mono text-[11px] font-semibold transition ${
                        honeyEnabled
                          ? "bg-rose-500 text-white"
                          : "border border-white/15 bg-white/[0.04] text-neutral-300 hover:text-white"
                      }`}
                    >
                      {honeyEnabled ? "ARMED" : "Disabled"}
                    </button>
                  </div>

                  {honeyEnabled && (
                    <div className="mt-4 grid gap-3 border-t border-white/[0.07] pt-4 sm:grid-cols-2">
                      <div>
                        <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-400">
                          Protected Project
                        </label>
                        <select
                          value={honeyProjectId}
                          onChange={(e) => setHoneyProjectId(e.target.value)}
                          className="noir-input mt-1 w-full rounded-lg px-3 py-2 text-xs"
                        >
                          {projects.map((p) => (
                            <option
                              key={p.id}
                              value={p.id}
                              className="bg-black"
                            >
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <label className="flex cursor-pointer items-center gap-2.5 self-end rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-xs text-neutral-200">
                        <input
                          type="checkbox"
                          checked={honeyAutoKill}
                          onChange={(e) => setHoneyAutoKill(e.target.checked)}
                          className="accent-white"
                        />
                        <span>Auto-trigger Project Kill Switch on reveal</span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-300">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading || !payload.trim()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white py-3 text-xs font-semibold text-neutral-950 shadow-[0_0_24px_rgba(255,255,255,0.16)] transition hover:bg-neutral-200 disabled:opacity-45"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>
                  {loading
                    ? "Encrypting Envelope in RAM..."
                    : honeyEnabled
                      ? "Mint Armed Honey-Burn Link"
                      : "Generate One-Time Self-Destructing Link"}
                </span>
              </button>
            </form>
          ) : (
            <div className="specular-card space-y-5 rounded-2xl border border-white/25 bg-[#08080b] p-6 sm:p-8">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <ShieldCheck className="h-5 w-5 text-emerald-400" />
                  <span>One-Time Burn Link Ready</span>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 font-mono text-[11px] text-neutral-300 tabular-nums">
                  <Clock className="h-3 w-3" />
                  Expires {new Date(created.expiresAt).toLocaleTimeString()}
                </span>
              </div>

              <p className="text-xs leading-relaxed text-neutral-400">
                Share this URL over any team chat or incident channel. Automated
                link-preview bots cannot burn it; the first human click on{" "}
                <strong className="text-neutral-200">
                  Reveal &amp; Permanently Shred
                </strong>{" "}
                purges the ciphertext from Redis RAM.
              </p>

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  readOnly
                  value={shareUrl}
                  className="noir-input flex-1 rounded-xl px-4 py-2.5 font-mono text-xs text-white"
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>Copied URL</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Link</span>
                    </>
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setCreated(null);
                  setHoneyEnabled(false);
                }}
                className="font-mono text-xs text-neutral-400 underline decoration-white/25 underline-offset-4 transition hover:text-white"
              >
                Mint another burn link →
              </button>
            </div>
          )}
        </main>
      </div>

      <SiteFooter />
    </div>
  );
}
