"use client";

import React, { useEffect, useMemo, useState } from "react";
import { localDestination, rememberAuthDestination } from "@/lib/auth-destination";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Mail, Sparkles } from "lucide-react";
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

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(true);
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [nextPath, setNextPath] = useState("/dashboard");
  const [selectedPlan, setSelectedPlan] = useState<string | null>(null);
  const [selectedInterval, setSelectedInterval] = useState<string>("annual");
  const [loading, setLoading] = useState(false);
  const [oauthBusy, setOauthBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setNextPath(localDestination(params.get("next")));
    const inv = params.get("invite") || params.get("token");
    const plan = params.get("plan");
    const interval = params.get("interval");
    if (inv) setInviteToken(inv);
    if (plan) setSelectedPlan(plan.toUpperCase());
    if (interval === "monthly" || interval === "annual") {
      setSelectedInterval(interval);
    }
  }, []);

  const strength = useMemo(() => {
    let score = 0;
    if (password.length >= 8) score += 1;
    if (password.length >= 12) score += 1;
    if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
    if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;
    return score;
  }, [password]);

  const destination = selectedPlan && ["WARD", "SHIELD", "CITADEL"].includes(selectedPlan)
    ? `/dashboard?tab=billing&upgrade=${selectedPlan}&interval=${selectedInterval}`
    : nextPath;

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
      rememberAuthDestination(destination);
      window.location.href = res.authorizeUrl;
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : (err as Error).message
      );
      setOauthBusy(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acceptedTerms) {
      setError("Please accept the Terms of Service and Privacy Policy.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        accessToken: string;
        refreshToken: string;
      }>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          name,
          email,
          password,
          organizationName: organizationName.trim() || undefined,
          inviteToken: inviteToken || undefined,
        }),
        skipAuth: true,
      });

      saveStoredSession({
        accessToken: res.accessToken,
        refreshToken: res.refreshToken,
      });

      router.replace(destination);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="film-grain grid min-h-screen bg-canvas lg:grid-cols-12">
      {/* Left Noir Specification Panel */}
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
          <h2 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Provision an isolated{" "}
            <span className="font-display-serif font-normal italic">
              zero-trust
            </span>{" "}
            vault in seconds.
          </h2>

          <ul className="space-y-3 text-xs text-neutral-300 sm:text-sm">
            {[
              "Dedicated per-organization 256-bit Tenant KEK",
              "Dynamic PostgreSQL roles with active PID revocation",
              "RAM-only CLI runner with [REDACTED:AEGIS] log scrubbing",
              "k-anonymity breach screening on every password",
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-white" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative z-10 font-mono text-[11px] text-neutral-500">
          Free forever on Spark · No credit card required
        </div>
      </div>

      {/* Right Registration Surface */}
      <div className="flex flex-col items-center justify-center px-4 py-10 sm:px-8 lg:col-span-7">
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
            {inviteToken && (
              <div className="mb-5 flex items-center gap-2 rounded-xl border border-white/20 bg-white/5 px-3.5 py-2.5 text-xs text-neutral-200">
                <Mail className="h-4 w-4 shrink-0 text-white" />
                <span>
                  Workspace invitation detected. You will join automatically
                  upon registration.
                </span>
              </div>
            )}

            {selectedPlan && !inviteToken && (
              <div className="mb-5 flex items-center gap-2 rounded-xl border border-white/20 bg-white/5 px-3.5 py-2.5 text-xs text-neutral-200">
                <Sparkles className="h-4 w-4 shrink-0 text-white" />
                <span>
                  Creating workspace for <strong>{selectedPlan}</strong> (
                  {selectedInterval}). Checkout opens right after signup.
                </span>
              </div>
            )}

            <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
              Create your workspace
            </h1>
            <p className="mt-1 text-xs text-neutral-400">
              Start on the free <strong className="text-white">Spark</strong>{" "}
              tier and upgrade anytime.
            </p>

            {/* Quick OAuth Signup */}
            <div className="mt-5 grid grid-cols-3 gap-2">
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
                or register with email
              </span>
              <div className="h-px flex-1 bg-white/8" />
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="register-full-name" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                    Full Name
                  </label>
                  <input id="register-full-name"
                    type="text"
                    required
                    minLength={2}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Clara Lindqvist"
                    className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2 text-sm"
                  />
                </div>

                <div>
                  <label htmlFor="register-workspace-name" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                    Workspace Name
                  </label>
                  <input id="register-workspace-name"
                    type="text"
                    value={organizationName}
                    onChange={(e) => setOrganizationName(e.target.value)}
                    placeholder="Kestrel Systems"
                    className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="register-work-email" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                  Work Email
                </label>
                <input id="register-work-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="clara@kestrel.systems"
                  className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="register-master-account-password" className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                  Master Account Password
                </label>
                <input id="register-master-account-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters (breach-screened)"
                  className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2 text-sm"
                />
                <div className="mt-2 grid grid-cols-4 gap-1.5">
                  {[1, 2, 3, 4].map((bar) => (
                    <div
                      key={bar}
                      className={`h-1 rounded-full transition-colors ${
                        password.length === 0
                          ? "bg-white/[0.07]"
                          : strength >= bar
                            ? "bg-white"
                            : "bg-white/12"
                      }`}
                    />
                  ))}
                </div>
              </div>

              <label className="flex items-start gap-2.5 pt-1 text-xs text-neutral-400">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="mt-0.5 accent-white"
                />
                <span>
                  I agree to the{" "}
                  <Link
                    href="/terms"
                    className="text-neutral-200 underline decoration-white/30 underline-offset-2 hover:text-white"
                  >
                    Terms of Service
                  </Link>{" "}
                  and{" "}
                  <Link
                    href="/privacy"
                    className="text-neutral-200 underline decoration-white/30 underline-offset-2 hover:text-white"
                  >
                    Privacy Policy
                  </Link>
                  .
                </span>
              </label>

              {error && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-300">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-xs font-semibold text-neutral-950 shadow-[0_0_24px_rgba(255,255,255,0.16)] transition hover:bg-neutral-200 disabled:opacity-50"
              >
                <span>
                  {loading
                    ? "Provisioning Tenant KEK..."
                    : "Create Free Workspace"}
                </span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>

          <p className="mt-6 text-center text-xs text-neutral-400">
            Already have a workspace?{" "}
            <Link
              href={destination === "/dashboard" ? "/login" : `/login?next=${encodeURIComponent(destination)}`}
              className="font-semibold text-white underline decoration-white/30 underline-offset-4 hover:decoration-white"
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
