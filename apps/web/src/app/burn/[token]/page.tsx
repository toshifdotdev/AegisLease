"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Flame, Eye, Copy, Check, AlertTriangle } from "lucide-react";
import { Navbar } from "@/components/navbar";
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

export default function ConsumeBurnLinkPage() {
  const params = useParams<{ token: string }>();
  const token = params.token;

  const [meta, setMeta] = useState<BurnMeta | null>(null);
  const [consumed, setConsumed] = useState<BurnConsumed | null>(null);
  const [goneError, setGoneError] = useState<string | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [burning, setBurning] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!token) return;
    apiFetch<BurnMeta>(`/api/burn/${token}/meta`, { skipAuth: true })
      .then((res) => setMeta(res))
      .catch((err: Error) => setGoneError(err.message))
      .finally(() => setLoadingMeta(false));
  }, [token]);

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

  return (
    <div className="min-h-screen bg-canvas">
      <Navbar />
      <main className="mx-auto max-w-xl px-4 py-16 sm:px-6">
        <div className="rounded-card border border-lineStrong bg-surface p-6 shadow-xl">
          {loadingMeta ? (
            <p className="text-center text-sm text-inkMuted">
              Checking secret link status...
            </p>
          ) : consumed ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 rounded bg-red-500/15 px-2.5 py-1 font-mono text-xs font-semibold text-red-400">
                  <Flame className="h-3.5 w-3.5" />
                  BURNED FROM SERVER RAM
                </span>
                <button
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 rounded-btn bg-accent px-3 py-1.5 text-xs font-semibold text-accentFg"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Secret
                    </>
                  )}
                </button>
              </div>

              {consumed.label && (
                <p className="text-xs font-medium text-inkMuted">
                  Label: <span className="text-ink">{consumed.label}</span>
                </p>
              )}

              <pre className="overflow-x-auto rounded-btn border border-line bg-codebg p-4 font-mono text-xs text-emerald-300">
                {consumed.payload}
              </pre>

              <p className="text-xs text-inkMuted">
                Copy this secret now. Refreshing this page will return{" "}
                <code className="font-mono">410 Gone</code> because Redis{" "}
                <code className="font-mono">GETDEL</code> has permanently
                destroyed the ciphertext.
              </p>
            </div>
          ) : goneError ? (
            <div className="space-y-4 text-center">
              <AlertTriangle className="mx-auto h-8 w-8 text-amber-500" />
              <h2 className="text-lg font-bold text-ink">
                Secret Already Burned or Expired
              </h2>
              <p className="text-xs text-inkMuted">{goneError}</p>
              <Link
                href="/burn"
                className="inline-block rounded-btn border border-lineStrong bg-elevated px-4 py-2 text-xs font-semibold text-ink hover:border-accent"
              >
                Create a New Burn Link
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-bold text-ink">
                <Flame className="h-4 w-4 text-amber-500" />
                One-Time Encrypted Secret Ready
              </div>
              {meta?.label && (
                <p className="text-xs text-inkMuted">
                  Label:{" "}
                  <strong className="font-semibold text-ink">
                    {meta.label}
                  </strong>
                </p>
              )}
              <p className="text-xs leading-relaxed text-inkMuted">
                This secret can only be viewed{" "}
                <strong className="text-ink">one single time</strong>. Clicking
                the button below executes an atomic Redis{" "}
                <code className="font-mono">GETDEL</code> read-and-destroy.
              </p>
              <button
                onClick={handleRevealAndBurn}
                disabled={burning}
                className="inline-flex w-full items-center justify-center gap-2 rounded-btn bg-accent py-2.5 text-sm font-semibold text-accentFg transition hover:bg-accentHover"
              >
                <Eye className="h-4 w-4" />
                {burning
                  ? "Decrypting & Destroying..."
                  : "Reveal & Permanently Burn Secret"}
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
