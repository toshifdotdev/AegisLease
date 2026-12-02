"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  Flame,
  Eye,
  EyeOff,
  Copy,
  Check,
  AlertTriangle,
  Clock,
  Download,
} from "lucide-react";
import { Navbar } from "@/components/navbar";
import { NoirBeamCanvas } from "@/components/visual-effects";
import { apiFetch } from "@/lib/api";

interface BurnMeta {
  active: boolean;
  label: string | null;
  ttlRemainingSeconds: number;
  expiresAt: string;
}

interface BurnConsumed {
  payload: string;
  label: string | null;
  burnedAt: string;
}

function formatCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m ${s}s`;
  }
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export default function ConsumeBurnLinkPage() {
  const params = useParams<{ token: string }>();
  const token = params.token;

  const [meta, setMeta] = useState<BurnMeta | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [consumed, setConsumed] = useState<BurnConsumed | null>(null);
  const [masked, setMasked] = useState(false);
  const [goneError, setGoneError] = useState<string | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [burning, setBurning] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!token) return;
    apiFetch<BurnMeta>(`/api/burn/${token}/meta`, { skipAuth: true })
      .then((res) => {
        setMeta(res);
        setSecondsLeft(res.ttlRemainingSeconds);
      })
      .catch((err: Error) => setGoneError(err.message))
      .finally(() => setLoadingMeta(false));
  }, [token]);

  useEffect(() => {
    if (!meta || consumed) return;
    const id = setInterval(() => {
      const rem = Math.max(
        0,
        Math.ceil((new Date(meta.expiresAt).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(rem);
      if (rem === 0) {
        setGoneError("This burn link expired before it was opened.");
      }
    }, 1000);
    return () => clearInterval(id);
  }, [meta, consumed]);

  const handleRevealAndBurn = async () => {
    setBurning(true);
    try {
      const res = await apiFetch<BurnConsumed>(`/api/burn/${token}/consume`, {
        method: "POST",
        skipAuth: true,
      });
      setConsumed(res);
    } catch (err) {
      setGoneError((err as Error).message);
    } finally {
      setBurning(false);
    }
  };

  const handleCopy = async () => {
    if (!consumed) return;
    await navigator.clipboard.writeText(consumed.payload);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    if (!consumed) return;
    const blob = new Blob([consumed.payload], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aegis-burned-secret-${token.slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="film-grain relative min-h-screen overflow-hidden bg-canvas">
      <NoirBeamCanvas />
      <Navbar />

      <main className="relative z-10 mx-auto max-w-2xl px-4 py-16 sm:px-6 sm:py-24">
        <div className="specular-card rounded-2xl border border-white/[0.12] bg-[#08080b] p-6 sm:p-8">
          {loadingMeta ? (
            <div className="space-y-3 py-8 text-center">
              <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-white/20 border-t-white" />
              <p className="font-mono text-xs text-neutral-400">
                Inspecting non-destructive metadata envelope...
              </p>
            </div>
          ) : consumed ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/10 px-3 py-1 font-mono text-[11px] font-semibold text-rose-300">
                  <Flame className="h-3.5 w-3.5" />
                  SHREDDED FROM REDIS RAM
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMasked((m) => !m)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs text-neutral-200 transition hover:bg-white/[0.08]"
                  >
                    {masked ? (
                      <Eye className="h-3.5 w-3.5" />
                    ) : (
                      <EyeOff className="h-3.5 w-3.5" />
                    )}
                    <span>{masked ? "Show" : "Mask"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs text-neutral-200 transition hover:bg-white/[0.08]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Save</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy Secret</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {consumed.label && (
                <div className="text-xs text-neutral-400">
                  Reference:{" "}
                  <strong className="text-white">{consumed.label}</strong>
                </div>
              )}

              <pre className="max-h-96 overflow-auto rounded-xl border border-white/10 bg-[#040407] p-4 font-mono text-xs leading-relaxed text-neutral-100">
                {masked
                  ? consumed.payload.replace(/[^\s]/g, "•")
                  : consumed.payload}
              </pre>

              <p className="font-mono text-[11px] text-neutral-500">
                Save this payload before closing the tab. Reloading this URL
                returns HTTP 410 Gone, and zero copies remain on server storage.
              </p>
            </div>
          ) : goneError ? (
            <div className="space-y-4 py-4 text-center">
              <AlertTriangle className="mx-auto h-8 w-8 text-neutral-300" />
              <h2 className="text-xl font-semibold text-white">
                410 Gone · Ciphertext Shredded
              </h2>
              <p className="mx-auto max-w-md text-xs leading-relaxed text-neutral-400">
                {goneError}
              </p>
              <div className="pt-2">
                <Link
                  href="/burn"
                  className="inline-block rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
                >
                  Mint a New Burn Link →
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Flame className="h-4 w-4 text-white" />
                  <span>Encrypted One-Time Secret Ready</span>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 font-mono text-xs text-neutral-200 tabular-nums">
                  <Clock className="h-3.5 w-3.5 text-neutral-400" />
                  {formatCountdown(secondsLeft)} left
                </span>
              </div>

              {meta?.label && (
                <div className="rounded-xl border border-white/[0.08] bg-black/50 px-4 py-3 text-xs text-neutral-400">
                  Reference:{" "}
                  <strong className="font-medium text-white">
                    {meta.label}
                  </strong>
                </div>
              )}

              <p className="text-xs leading-relaxed text-neutral-400">
                This envelope can only be decrypted{" "}
                <strong className="text-white">one single time</strong>. Clicking
                below executes an atomic Redis{" "}
                <code className="font-mono text-neutral-200">GETDEL</code>{" "}
                instruction that returns the plaintext and destroys the
                ciphertext in one CPU step.
              </p>

              <button
                type="button"
                onClick={handleRevealAndBurn}
                disabled={burning}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white py-3 text-xs font-semibold text-neutral-950 shadow-[0_0_24px_rgba(255,255,255,0.18)] transition hover:bg-neutral-200 disabled:opacity-50"
              >
                <Eye className="h-4 w-4" />
                <span>
                  {burning
                    ? "Executing Atomic GETDEL..."
                    : "Reveal & Permanently Shred Secret"}
                </span>
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
