"use client";

import "@/styles/entry.css";

import React, { useEffect, useRef, useState } from "react";
import { takeAuthDestination } from "@/lib/auth-destination";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { apiFetch, saveStoredSession } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";

/**
 * Completes Google, GitHub, Microsoft, OIDC and SAML sign-in.
 * Tokens arrive only in the `#access_token=...&refresh_token=...` fragment, so they
 * never reach a server log or a Referer header. An account with two-factor
 * authentication gets `#two_factor=<ticket>` instead, and finishes here with a code.
 */
export default function OidcCompletePage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<string | null>(null);
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);

  const handled = useRef(false);
  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    const rawHash = window.location.hash.replace(/^#/, "");
    const params = new URLSearchParams(rawHash);
    const err = params.get("error");
    const accessToken = params.get("access_token");
    const refreshToken = params.get("refresh_token");
    const twoFactor = params.get("two_factor");

    // Scrub tokens from browser address bar immediately
    window.history.replaceState(null, "", window.location.pathname);

    if (err) {
      setError(err);
      return;
    }

    if (twoFactor) {
      setTicket(twoFactor);
    } else if (accessToken && refreshToken) {
      saveStoredSession({ accessToken, refreshToken });
      router.replace(takeAuthDestination());
    } else {
      setError("This sign-in link is incomplete. Sign in again to continue.");
    }
  }, [router]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ticket || !code.trim() || busy) return;
    setBusy(true);
    setCodeError(null);
    try {
      const session = await apiFetch<{ accessToken: string; refreshToken: string }>("/api/auth/2fa/sso", {
        method: "POST",
        skipAuth: true,
        body: JSON.stringify({ ticket, ...(useRecovery ? { recoveryCode: code.trim() } : { totpCode: code.trim() }) }),
      });
      saveStoredSession(session);
      router.replace(takeAuthDestination());
    } catch (err) {
      const message = (err as Error).message;
      if (/sign in again/i.test(message)) setError(message);
      else setCodeError(message);
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page flex min-h-screen flex-col items-center justify-center bg-canvas px-4">
      <div className="specular-card w-full max-w-md rounded-2xl border border-white/11 bg-[#08080b] p-8 text-center">
        <div className="mx-auto mb-5 flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/4">
          <AegisLogoMark className="h-5 w-5" />
        </div>

        {error ? (
          <div className="space-y-4">
            <AlertTriangle className="mx-auto h-7 w-7 text-rose-400" />
            <h1 className="text-xl font-semibold tracking-tight text-white">
              Single Sign-On failed
            </h1>
            <p className="font-mono text-xs text-rose-300">{error}</p>
            <Link
              href="/login"
              className="inline-block rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
            >
              Return to Sign In
            </Link>
          </div>
        ) : ticket ? (
          <form onSubmit={submit} className="space-y-4 text-left">
            <div className="text-center">
              <h1 className="text-xl font-semibold tracking-tight text-white">Two-factor authentication</h1>
              <p className="mt-1 text-xs text-neutral-400">
                {useRecovery ? "Enter one of your recovery codes." : "Enter the 6-digit code from your authenticator app."}
              </p>
            </div>
            <label className="block text-xs text-neutral-300">
              {useRecovery ? "Recovery code" : "Authenticator code"}
              <input
                autoFocus
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                inputMode={useRecovery ? "text" : "numeric"}
                autoComplete="one-time-code"
                maxLength={useRecovery ? 64 : 6}
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-white/4 px-3 py-2.5 font-mono text-sm text-white outline-none focus:border-white/40"
              />
            </label>
            {codeError && <p role="alert" className="text-xs text-rose-300">{codeError}</p>}
            <button
              type="submit"
              disabled={busy || !code.trim()}
              className="w-full rounded-xl bg-white py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200 disabled:opacity-50"
            >
              {busy ? "Checking…" : "Continue"}
            </button>
            <button
              type="button"
              onClick={() => { setUseRecovery(!useRecovery); setCode(""); setCodeError(null); }}
              className="w-full text-center text-xs text-neutral-400 underline hover:text-white"
            >
              {useRecovery ? "Use your authenticator app" : "Use a recovery code"}
            </button>
          </form>
        ) : (
          <div className="space-y-3 py-2">
            <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-white/20 border-t-white" />
            <p className="font-mono text-xs text-neutral-300">
              Finalizing federated SSO session...
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
