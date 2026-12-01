"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  KeyRound,
  Building2,
  Globe,
  Lock,
} from "lucide-react";
import { API_BASE_URL, ApiError, apiFetch, saveStoredSession } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";
import { NoirBeamCanvas } from "@/components/visual-effects";

export default function LoginPage() {
  const router = useRouter();
  const [nextPath, setNextPath] = useState("/dashboard");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"credentials" | "two_factor">("credentials");
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [showSamlInput, setShowSamlInput] = useState(false);
  const [samlOrgId, setSamlOrgId] = useState("");
  const [loading, setLoading] = useState(false);
  const [ssoLoading, setSsoLoading] = useState(false);
  const [error, setError] = useState<{ message: string; code?: string } | null>(
    null
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const next = params.get("next");
    if (next && next.startsWith("/")) {
      setNextPath(next);
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const payload: Record<string, string> = { email, password };
      if (step === "two_factor") {
        if (useRecoveryCode) {
          payload.recoveryCode = recoveryCode.trim();
        } else {
          payload.totpCode = totpCode.trim();
        }
      }

      const res = await apiFetch<{
        accessToken: string;
        refreshToken: string;
      }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify(payload),
        skipAuth: true,
      });

      saveStoredSession({
        accessToken: res.accessToken,
        refreshToken: res.refreshToken,
      });
      router.push(nextPath);
    } catch (err) {
      if (err instanceof ApiError && err.code === "TWO_FACTOR_REQUIRED") {
        setStep("two_factor");
        setError(null);
      } else if (err instanceof ApiError) {
        setError({ message: err.message, code: err.code });
      } else {
        setError({ message: (err as Error).message });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleOidcLogin = async () => {
    setSsoLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ authorizeUrl: string }>(
        "/api/auth/oidc/authorize?format=json",
        { skipAuth: true }
      );
      window.location.href = res.authorizeUrl;
    } catch (err) {
      setError({
        message: (err as Error).message,
        code: err instanceof ApiError ? err.code : undefined,
      });
      setSsoLoading(false);
    }
  };

  const handleSamlRedirect = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = samlOrgId.trim();
    if (!trimmed) return;
    window.location.href = `${API_BASE_URL}/api/auth/saml/${encodeURIComponent(
      trimmed
    )}/login`;
  };

  return (
    <div className="film-grain grid min-h-screen bg-canvas lg:grid-cols-12">
      {/* Left Architectural Noir Showcase (Desktop) */}
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-white/[0.08] bg-[#040406] p-10 lg:col-span-5 lg:flex">
        <div className="architectural-grid pointer-events-none absolute inset-0" />
        <NoirBeamCanvas />

        <div className="relative z-10">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/[0.04]">
              <AegisLogoMark className="h-5 w-5" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-white">
              AegisLease
            </span>
          </Link>
        </div>

        <div className="relative z-10 max-w-md space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-neutral-300">
            <Lock className="h-3 w-3 text-white" />
            Zero Standing Privileges
          </div>
          <h2 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Every credential has a{" "}
            <span className="font-display-serif font-normal italic">
              heartbeat
            </span>{" "}
            and an expiration date.
          </h2>
          <p className="text-xs leading-relaxed text-neutral-400 sm:text-sm">
            Authenticate via RFC 6238 TOTP, OIDC PKCE, or W3C SAML 2.0. Refresh
            tokens are rotation-tracked and automatically family-revoked on
            replay.
          </p>

          <div className="grid grid-cols-2 gap-3 pt-2 font-mono text-[11px]">
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
              <div className="text-neutral-500">SESSION INTEGRITY</div>
              <div className="mt-1 font-semibold text-white">
                Reuse Family Lock
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
              <div className="text-neutral-500">VAULT ENCRYPTION</div>
              <div className="mt-1 font-semibold text-white">
                Per-Org AES-256-GCM
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between font-mono text-[11px] text-neutral-500">
          <span>SHA-256 Audit Ledger Active</span>
          <span>TLS 1.3 · HSTS</span>
        </div>
      </div>

      {/* Right Authentication Form */}
      <div className="flex flex-col items-center justify-center px-4 py-12 sm:px-8 lg:col-span-7">
        <div className="w-full max-w-md">
          <Link
            href="/"
            className="mb-8 inline-flex items-center gap-2.5 lg:hidden"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/[0.04]">
              <AegisLogoMark className="h-5 w-5" />
            </span>
            <span className="text-sm font-semibold text-white">AegisLease</span>
          </Link>

          <div className="specular-card rounded-2xl border border-white/[0.11] bg-[#08080b] p-7 sm:p-8">
            {step === "credentials" ? (
              <>
                <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
                  Sign in to your console
                </h1>
                <p className="mt-1 text-xs text-neutral-400">
                  Manage encrypted secrets, dynamic PostgreSQL leases, and AI
                  proxy policies.
                </p>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setStep("credentials");
                    setTotpCode("");
                    setRecoveryCode("");
                    setError(null);
                  }}
                  className="mb-4 inline-flex items-center gap-1.5 font-mono text-xs text-neutral-400 transition hover:text-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to credentials
                </button>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-white" />
                  <h1 className="text-xl font-semibold tracking-tight text-white">
                    Two-factor verification
                  </h1>
                </div>
                <p className="mt-1 text-xs text-neutral-400">
                  {useRecoveryCode
                    ? "Enter one of your single-use backup recovery codes."
                    : "Enter the 6-digit code from your authenticator app."}
                </p>
              </>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {step === "credentials" ? (
                <>
                  <div>
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                      Work Email
                    </label>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@company.com"
                      className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 text-sm"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                        Password
                      </label>
                      <Link
                        href="/forgot-password"
                        className="text-xs text-neutral-400 transition hover:text-white"
                      >
                        Forgot password?
                      </Link>
                    </div>
                    <input
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </>
              ) : useRecoveryCode ? (
                <div>
                  <label className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                    Backup Recovery Code
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    placeholder="xxxx-xxxx"
                    className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 font-mono text-sm tracking-widest"
                  />
                </div>
              ) : (
                <div>
                  <label className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                    6-Digit Authenticator Code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    required
                    autoFocus
                    value={totpCode}
                    onChange={(e) =>
                      setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    placeholder="000000"
                    className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-3 text-center font-mono text-lg tracking-[0.45em] tabular-nums"
                  />
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-300">
                  <div className="font-medium">{error.message}</div>
                  {error.code === "ACCOUNT_LOCKED" && (
                    <div className="mt-1 font-mono text-[11px] text-rose-400/80">
                      Brute-force shield active · reset your password or wait
                      for cooldown.
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-xs font-semibold text-neutral-950 shadow-[0_0_24px_rgba(255,255,255,0.16)] transition hover:bg-neutral-200 disabled:opacity-50"
              >
                <span>
                  {loading
                    ? "Verifying..."
                    : step === "two_factor"
                      ? "Verify & Enter Console"
                      : "Continue"}
                </span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>

              {step === "two_factor" && (
                <button
                  type="button"
                  onClick={() => {
                    setUseRecoveryCode((v) => !v);
                    setError(null);
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 pt-1 font-mono text-xs text-neutral-400 transition hover:text-white"
                >
                  <KeyRound className="h-3 w-3" />
                  {useRecoveryCode
                    ? "Use 6-digit authenticator code instead"
                    : "Lost device? Use a backup recovery code"}
                </button>
              )}
            </form>

            {step === "credentials" && (
              <>
                <div className="my-6 flex items-center gap-3">
                  <div className="h-px flex-1 bg-white/[0.08]" />
                  <span className="font-mono text-[10px] uppercase tracking-widest text-neutral-500">
                    Enterprise SSO
                  </span>
                  <div className="h-px flex-1 bg-white/[0.08]" />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleOidcLogin}
                    disabled={ssoLoading}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.03] px-3 py-2.5 text-xs font-medium text-neutral-200 transition hover:border-white/25 hover:bg-white/[0.07]"
                  >
                    <Globe className="h-3.5 w-3.5 text-neutral-300" />
                    <span>{ssoLoading ? "Redirecting..." : "OIDC SSO"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowSamlInput((v) => !v)}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.03] px-3 py-2.5 text-xs font-medium text-neutral-200 transition hover:border-white/25 hover:bg-white/[0.07]"
                  >
                    <Building2 className="h-3.5 w-3.5 text-neutral-300" />
                    <span>SAML 2.0</span>
                  </button>
                </div>

                {showSamlInput && (
                  <form
                    onSubmit={handleSamlRedirect}
                    className="mt-3 flex gap-2 rounded-xl border border-white/10 bg-black/50 p-2.5"
                  >
                    <input
                      type="text"
                      required
                      value={samlOrgId}
                      onChange={(e) => setSamlOrgId(e.target.value)}
                      placeholder="Organization UUID (from admin)"
                      className="noir-input flex-1 rounded-lg px-3 py-1.5 font-mono text-xs"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
                    >
                      Launch IdP →
                    </button>
                  </form>
                )}
              </>
            )}
          </div>

          <p className="mt-6 text-center text-xs text-neutral-400">
            New to AegisLease?{" "}
            <Link
              href="/register"
              className="font-semibold text-white underline decoration-white/30 underline-offset-4 hover:decoration-white"
            >
              Create a free Spark workspace
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
