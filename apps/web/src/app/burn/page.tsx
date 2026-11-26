"use client";

import React, { useState } from "react";
import { Flame, Copy, Check, ShieldCheck } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { apiFetch } from "@/lib/api";

interface CreatedBurnLink {
  token: string;
  label: string | null;
  ttlSeconds: number;
  expiresAt: string;
}

export default function CreateBurnLinkPage() {
  const [payload, setPayload] = useState("");
  const [label, setLabel] = useState("");
  const [ttlSeconds, setTtlSeconds] = useState(900);
  const [created, setCreated] = useState<CreatedBurnLink | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shareUrl =
    created && typeof window !== "undefined"
      ? `${window.location.origin}/burn/${created.token}`
      : "";

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<CreatedBurnLink>("/api/burn", {
        method: "POST",
        body: JSON.stringify({
          payload,
          ttlSeconds,
          label: label.trim() || undefined,
        }),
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
    <div className="min-h-screen bg-canvas">
      <Navbar />
      <main className="mx-auto max-w-2xl px-4 py-14 sm:px-6">
        <div className="mb-6">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-amber-500">
            <Flame className="h-3.5 w-3.5" />
            Burn-After-Reading Secret Share
          </div>
          <h1 className="mt-3 text-2xl font-bold text-ink sm:text-3xl">
            Send a secret once—never leave it in chat history.
          </h1>
          <p className="mt-2 text-sm text-inkMuted">
            Encrypted in Redis RAM with <code className="font-mono">AES-256-GCM</code>,
            protected against WhatsApp/Slack link-preview bots, and permanently
            destroyed via atomic Redis <code className="font-mono">GETDEL</code>{" "}
            the millisecond it is revealed once.
          </p>
        </div>

        {!created ? (
          <form
            onSubmit={handleCreate}
            className="space-y-4 rounded-card border border-lineStrong bg-surface p-6 shadow-xl"
          >
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-inkMuted">
                Label (Optional — no sensitive info here)
              </label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Staging API key for Aman"
                className="mt-1.5 w-full rounded-btn border border-line bg-elevated px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-inkMuted">
                Secret Payload (.env snippet, API key, password)
              </label>
              <textarea
                required
                rows={5}
                value={payload}
                onChange={(e) => setPayload(e.target.value)}
                placeholder="STRIPE_SECRET_KEY=sk_test_..."
                className="mt-1.5 w-full rounded-btn border border-line bg-codebg p-3 font-mono text-xs text-emerald-300 focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-inkMuted">
                Auto-Destruct Timer (if unopened)
              </label>
              <select
                value={ttlSeconds}
                onChange={(e) => setTtlSeconds(Number(e.target.value))}
                className="mt-1.5 w-full rounded-btn border border-line bg-elevated px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              >
                <option value={300}>5 Minutes</option>
                <option value={900}>15 Minutes</option>
                <option value={3600}>1 Hour</option>
                <option value={86400}>24 Hours</option>
              </select>
            </div>

            {error && (
              <div className="rounded-btn border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-400">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading || !payload.trim()}
              className="w-full rounded-btn bg-accent py-2.5 text-sm font-semibold text-accentFg transition hover:bg-accentHover disabled:opacity-50"
            >
              {loading
                ? "Encrypting in RAM..."
                : "Generate One-Time Self-Destructing Link"}
            </button>
          </form>
        ) : (
          <div className="space-y-4 rounded-card border border-accent bg-surface p-6 shadow-xl">
            <div className="flex items-center gap-2 text-sm font-semibold text-accent">
              <ShieldCheck className="h-5 w-5" />
              One-Time Burn Link Ready
            </div>
            <p className="text-xs text-inkMuted">
              Share this URL over WhatsApp, Slack, or Discord. Once the recipient
              clicks &quot;Reveal Secret&quot;, the ciphertext is atomically deleted
              from Redis forever.
            </p>

            <div className="flex items-center gap-2">
              <input
                readOnly
                value={shareUrl}
                className="w-full rounded-btn border border-line bg-codebg px-3 py-2 font-mono text-xs text-emerald-300"
              />
              <button
                onClick={handleCopy}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-btn bg-accent px-3.5 py-2 text-xs font-semibold text-accentFg"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy URL
                  </>
                )}
              </button>
            </div>

            <button
              onClick={() => setCreated(null)}
              className="text-xs font-medium text-inkMuted underline hover:text-ink"
            >
              Create another burn link
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
