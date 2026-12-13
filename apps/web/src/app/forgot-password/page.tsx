"use client";

import "@/styles/entry.css";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CheckCircle2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await apiFetch("/api/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email }),
        skipAuth: true,
      });
      setSubmitted(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page flex min-h-screen flex-col items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 inline-flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/4">
            <AegisLogoMark className="h-5 w-5" />
          </span>
          <span className="text-sm font-semibold text-white">AegisLease</span>
        </Link>

        <div className="specular-card rounded-2xl border border-white/11 bg-[#08080b] p-5 sm:p-8">
          {submitted ? (
            <div className="space-y-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/5">
                <CheckCircle2 className="h-5 w-5 text-white" />
              </div>
              <h1 className="text-xl font-semibold text-white">
                Check your inbox
              </h1>
              <p className="text-xs leading-relaxed text-neutral-400">
                If an account exists for{" "}
                <strong className="text-neutral-200">{email}</strong>, a
                single-use password reset link has been dispatched (in local dev
                mode, check your API server stdout log).
              </p>
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 pt-2 font-mono text-xs text-white underline decoration-white/30 underline-offset-4 hover:decoration-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Return to sign in
              </Link>
            </div>
          ) : (
            <>
              <h1 className="text-xl font-semibold tracking-tight text-white">
                Reset account password
              </h1>
              <p className="mt-1 text-xs text-neutral-400">
                We&apos;ll send a short-lived cryptographic recovery token.
                Resetting your password automatically revokes all active
                sessions.
              </p>

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label htmlFor="forgot-password-work-email" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                    Work Email
                  </label>
                  <input id="forgot-password-work-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 text-sm"
                  />
                </div>

                {error && (
                  <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-300">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200 disabled:opacity-50"
                >
                  <span>{loading ? "Dispatching..." : "Send Reset Link"}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </form>

              <div className="mt-6 text-center">
                <Link
                  href="/login"
                  className="inline-flex items-center gap-1.5 font-mono text-xs text-neutral-400 transition hover:text-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to sign in
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
