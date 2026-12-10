"use client";

import React, { useEffect, useState } from "react";
import { localDestination, rememberAuthDestination } from "@/lib/auth-destination";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  KeyRound,
  Building2,
  Lock,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { ApiError, apiFetch, saveStoredSession } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";
import { InteractiveHeroField } from "@/components/visual-effects";

function GoogleMonochromeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden="true">
      <path d="M21.35 11.1H12v2.92h5.35c-.24 1.4-.98 2.55-2.1 3.31v2.73h3.4c1.99-1.83 3.13-4.53 3.13-7.76 0-.55-.05-1.08-.15-1.6zM12 22c2.84 0 5.23-.94 6.97-2.55l-3.4-2.73c-.94.64-2.15 1.02-3.57 1.02-2.74 0-5.07-1.85-5.9-4.35H2.58v2.82A10.49 10.49 0 0 0 12 22zM6.1 13.39A6.32 6.32 0 0 1 5.77 12c0-.49.09-.96.33-1.39V7.79H2.58A10.49 10.49 0 0 0 1.5 12c0 1.69.4 3.29 1.08 4.21l3.52-2.82zM12 6.26c1.55 0 2.94.53 4.04 1.58l3.02-3.02C17.22 3.1 14.84 2 12 2A10.49 10.49 0 0 0 2.58 7.79l3.52 2.82c.83-2.5 3.16-4.35 5.9-4.35z" />
    </svg>
  );
}

function GitHubMonochromeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden="true">
      <path d="M12 1.75a10.25 10.25 0 0 0-3.24 19.97c.51.1.7-.22.7-.49v-1.73c-2.85.62-3.45-1.37-3.45-1.37-.46-1.18-1.14-1.49-1.14-1.49-.93-.64.07-.63.07-.63 1.03.07 1.57 1.06 1.57 1.06.92 1.57 2.41 1.12 3 .85.09-.66.36-1.12.65-1.38-2.28-.26-4.68-1.14-4.68-5.07 0-1.12.4-2.03 1.06-2.75-.11-.26-.46-1.3.1-2.71 0 0 .86-.28 2.82 1.05a9.8 9.8 0 0 1 5.14 0c1.96-1.33 2.82-1.05 2.82-1.05.56 1.41.21 2.45.1 2.71.66.72 1.06 1.63 1.06 2.75 0 3.94-2.4 4.8-4.69 5.06.37.32.7.94.7 1.9v2.82c0 .27.18.59.71.49A10.25 10.25 0 0 0 12 1.75z" />
    </svg>
  );
}

function MicrosoftMonochromeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden="true">
      <path d="M2.5 2.5h9v9h-9v-9zm10 0h9v9h-9v-9zm-10 10h9v9h-9v-9zm10 0h9v9h-9v-9z" />
    </svg>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const [nextPath, setNextPath] = useState("/dashboard");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"credentials" | "two_factor">("credentials");
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [showEnterpriseSso, setShowEnterpriseSso] = useState(false);
  const [samlSlugOrId, setSamlSlugOrId] = useState("");
  const [loading, setLoading] = useState(false);
  const [oauthBusy, setOauthBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; code?: string } | null>(
    null
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const next = params.get("next");
    setNextPath(localDestination(next));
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
      router.replace(nextPath);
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

  const handleSocialOAuth = async (
    provider: "google" | "github" | "microsoft"
  ) => {
    setOauthBusy(provider);
    setError(null);
    try {
      const res = await apiFetch<{ authorizeUrl: string }>(
        `/api/auth/oauth/${provider}?format=json`,
        { skipAuth: true }
      );
      rememberAuthDestination(nextPath);
      window.location.href = res.authorizeUrl;
    } catch (err) {
      setError({
        message: (err as Error).message,
        code: err instanceof ApiError ? err.code : undefined,
      });
      setOauthBusy(null);
    }
  };

  const handleEnterpriseOidc = async () => {
    setOauthBusy("oidc");
    setError(null);
    try {
      const res = await apiFetch<{ authorizeUrl: string }>(
        "/api/auth/oidc/authorize?format=json",
        { skipAuth: true }
      );
      rememberAuthDestination(nextPath);
      window.location.href = res.authorizeUrl;
    } catch (err) {
      setError({
        message: (err as Error).message,
        code: err instanceof ApiError ? err.code : undefined,
      });
      setOauthBusy(null);
    }
  };

  const handleSamlLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = samlSlugOrId.trim();
    if (!target) return;
    setOauthBusy("saml");
    setError(null);
    try {
      const res = await apiFetch<{ redirectUrl: string }>(
        `/api/auth/saml/${encodeURIComponent(target)}/login?format=json`,
        { skipAuth: true }
      );
      rememberAuthDestination(nextPath);
      window.location.href = res.redirectUrl;
    } catch (err) {
      setError({
        message: (err as Error).message,
        code: err instanceof ApiError ? err.code : undefined,
      });
      setOauthBusy(null);
    }
  };

  return (
    <div className="film-grain grid min-h-screen bg-canvas lg:grid-cols-12">
      {/* Left Architectural Noir Showcase */}
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-white/8 bg-[#040406] p-10 lg:col-span-5 lg:flex">
        <div className="architectural-grid pointer-events-none absolute inset-0" />
        <InteractiveHeroField />

        <div className="relative z-10">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-white/4">
              <AegisLogoMark className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-white">
              AegisLease
            </span>
          </Link>
        </div>

        <div className="relative z-10 max-w-md space-y-6">
          <div className="inline-flex items-center gap-2 rounded-md border border-white/15 bg-white/4 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-neutral-300">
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
          <p className="text-xs leading-relaxed text-neutral-400 sm:text-sm sm:leading-5">
            Sign in with Google, GitHub, Microsoft, or password + RFC 6238 TOTP.
            Refresh sessions are rotation-tracked and automatically
            family-revoked upon replay detection.
          </p>

          <div className="grid grid-cols-2 gap-3 pt-2 font-mono text-[11px]">
            <div className="rounded-xl border border-white/8 bg-white/2 p-3.5">
              <div className="text-neutral-500">SESSION INTEGRITY</div>
              <div className="mt-1 font-semibold text-white">
                Reuse Family Lock
              </div>
            </div>
            <div className="rounded-xl border border-white/8 bg-white/2 p-3.5">
              <div className="text-neutral-500">VAULT ENCRYPTION</div>
              <div className="mt-1 font-semibold text-white">
                Per-Org AES-256-GCM
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between font-mono text-[11px] text-neutral-500">
          <span>SHA-256 Audit Ledger</span>
          <span>TLS 1.3 · HSTS</span>
        </div>
      </div>

      {/* Right Authentication Surface */}
      <div className="flex flex-col items-center justify-center px-4 py-12 sm:px-8 lg:col-span-7">
        <div className="w-full max-w-md">
          <Link
            href="/"
            className="mb-8 inline-flex items-center gap-2.5 lg:hidden"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-white/4">
              <AegisLogoMark className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold text-white">AegisLease</span>
          </Link>

          <div className="specular-card rounded-2xl border border-white/11 bg-[#08080b] p-7 sm:p-8">
            {step === "credentials" ? (
              <>
                <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
                  Sign in to AegisLease
                </h1>
                <p className="mt-1 text-xs text-neutral-400">
                  Manage encrypted secrets, dynamic PostgreSQL roles, and AI
                  proxy budgets.
                </p>

                {/* Primary OAuth Providers (All Tiers) */}
                <div className="mt-6 grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={oauthBusy !== null}
                    onClick={() => handleSocialOAuth("google")}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/4 px-2.5 py-2.5 text-xs font-medium text-white transition hover:border-white/25 hover:bg-white/8 disabled:opacity-50"
                  >
                    <GoogleMonochromeIcon />
                    <span>Google</span>
                  </button>

                  <button
                    type="button"
                    disabled={oauthBusy !== null}
                    onClick={() => handleSocialOAuth("github")}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/4 px-2.5 py-2.5 text-xs font-medium text-white transition hover:border-white/25 hover:bg-white/8 disabled:opacity-50"
                  >
                    <GitHubMonochromeIcon />
                    <span>GitHub</span>
                  </button>

                  <button
                    type="button"
                    disabled={oauthBusy !== null}
                    onClick={() => handleSocialOAuth("microsoft")}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/4 px-2.5 py-2.5 text-xs font-medium text-white transition hover:border-white/25 hover:bg-white/8 disabled:opacity-50"
                  >
                    <MicrosoftMonochromeIcon />
                    <span>Microsoft</span>
                  </button>
                </div>

                <div className="my-5 flex items-center gap-3">
                  <div className="h-px flex-1 bg-white/8" />
                  <span className="font-mono text-[10px] uppercase tracking-widest text-neutral-500">
                    or continue with email
                  </span>
                  <div className="h-px flex-1 bg-white/8" />
                </div>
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

            <form
              onSubmit={handleSubmit}
              className={step === "two_factor" ? "mt-6 space-y-4" : "space-y-4"}
            >
              {step === "credentials" ? (
                <>
                  <div>
                    <label htmlFor="login-work-email" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                      Work Email
                    </label>
                    <input id="login-work-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="clara@kestrel.systems"
                      className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 text-sm"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="login-password" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                        Password
                      </label>
                      <Link
                        href="/forgot-password"
                        className="text-xs text-neutral-400 transition hover:text-white"
                      >
                        Forgot password?
                      </Link>
                    </div>
                    <input id="login-password"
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
                  <label htmlFor="login-backup-recovery-code" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                    Backup Recovery Code
                  </label>
                  <input id="login-backup-recovery-code"
                    type="text"
                    required
                    autoFocus
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    placeholder="aegl_rc_..."
                    className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 font-mono text-sm tracking-widest"
                  />
                </div>
              ) : (
                <div>
                  <label htmlFor="login-6-digit-authenticator-code" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                    6-Digit Authenticator Code
                  </label>
                  <input id="login-6-digit-authenticator-code"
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
                  {error.code === "PLAN_QUOTA_EXCEEDED" && (
                    <div className="mt-1 font-mono text-[11px] text-neutral-300">
                      SAML 2.0 &amp; SCIM 2.0 are exclusive to Citadel
                      enterprise workspaces.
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
                      : "Sign in"}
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

            {/* Subtle Collapsible Citadel Enterprise SSO Drawer */}
            {step === "credentials" && (
              <div className="mt-5 border-t border-white/[0.07] pt-4">
                <button
                  type="button"
                  onClick={() => setShowEnterpriseSso((v) => !v)}
                  className="flex w-full items-center justify-between text-left text-xs text-neutral-400 transition hover:text-white"
                >
                  <span className="inline-flex items-center gap-2">
                    <Building2 className="h-3.5 w-3.5 text-neutral-500" />
                    <span>Enterprise SSO</span>
                    <span className="rounded-sm border border-white/10 bg-white/3 px-1.5 py-0.5 font-mono text-[9px] uppercase text-neutral-400">
                      Citadel Plan
                    </span>
                  </span>
                  {showEnterpriseSso ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>

                {showEnterpriseSso && (
                  <div className="mt-3 space-y-2.5 rounded-xl border border-white/8 bg-black/50 p-3">
                    <form onSubmit={handleSamlLaunch} className="flex gap-2">
                      <input
                        type="text"
                        required
                        value={samlSlugOrId}
                        onChange={(e) => setSamlSlugOrId(e.target.value)}
                        placeholder="Workspace slug (e.g. kestrel-systems)"
                        className="noir-input flex-1 rounded-lg px-3 py-1.5 font-mono text-xs"
                      />
                      <button
                        type="submit"
                        disabled={oauthBusy !== null}
                        className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
                      >
                        SAML 2.0 →
                      </button>
                    </form>
                    <button
                      type="button"
                      onClick={handleEnterpriseOidc}
                      disabled={oauthBusy !== null}
                      className="w-full rounded-lg border border-white/10 bg-white/3 py-1.5 font-mono text-[11px] text-neutral-300 transition hover:text-white"
                    >
                      {oauthBusy === "oidc"
                        ? "Redirecting..."
                        : "Sign in via Dedicated OIDC Federation"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <p className="mt-6 text-center text-xs text-neutral-400">
            New to AegisLease?{" "}
            <Link
              href={nextPath === "/dashboard" ? "/register" : `/register?next=${encodeURIComponent(nextPath)}`}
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
