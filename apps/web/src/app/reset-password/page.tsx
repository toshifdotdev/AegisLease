"use client";

import "@/styles/entry.css";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";

export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get("token");
    if (t) setToken(t);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await apiFetch("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token: token.trim(), password }),
        skipAuth: true,
      });
      setDone(true);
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
          {done ? (
            <div className="space-y-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/5">
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              </div>
              <h1 className="text-xl font-semibold text-white">
                Password updated
              </h1>
              <p className="text-xs leading-relaxed text-neutral-400">
                Your password has been rotated and all prior device sessions
                have been invalidated.
              </p>
              <Link
                href="/login"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
              >
                <span>Sign in with new password</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : (
            <>
              <h1 className="text-xl font-semibold tracking-tight text-white">
                Choose a new password
              </h1>
              <p className="mt-1 text-xs text-neutral-400">
                Screened against known breach corpora via k-anonymity SHA-1
                prefix checks.
              </p>

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                {!token && (
                  <div>
                    <label htmlFor="reset-password-reset-token" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                      Reset Token
                    </label>
                    <input id="reset-password-reset-token"
                      type="text"
                      required
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                      placeholder="agl_pr_..."
                      className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 font-mono text-xs"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="reset-password-new-password" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                    New Password
                  </label>
                  <input id="reset-password-new-password"
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 text-sm"
                  />
                </div>

                <div>
                  <label htmlFor="reset-password-confirm-new-password" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                    Confirm New Password
                  </label>
                  <input id="reset-password-confirm-new-password"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat password"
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
                  <span>
                    {loading ? "Rotating Password..." : "Reset Password"}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
