"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Mail, Sparkles } from "lucide-react";
import { apiFetch, saveStoredSession } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";
import { NoirBeamCanvas } from "@/components/visual-effects";

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<string | null>(null);
  const [selectedInterval, setSelectedInterval] = useState<string>("annual");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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

      if (
        selectedPlan &&
        ["WARD", "SHIELD", "CITADEL"].includes(selectedPlan)
      ) {
        router.push(
          `/dashboard?tab=billing&upgrade=${selectedPlan}&interval=${selectedInterval}`
        );
      } else {
        router.push("/dashboard");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="film-grain grid min-h-screen bg-canvas lg:grid-cols-12">
      {/* Left Noir Specification Panel */}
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
          <h2 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Provision an isolated{" "}
            <span className="font-display-serif font-normal italic">
              zero-trust
            </span>{" "}
            vault in 10 seconds.
          </h2>

          <ul className="space-y-3 text-xs text-neutral-300 sm:text-sm">
            {[
              "Dedicated per-organization 256-bit Tenant KEK",
              "Dynamic PostgreSQL roles with active PID revocation",
              "RAM-only CLI runner with [REDACTED:AEGIS] log scrubbing",
              "HIBP k-anonymity breach screening on every password",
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
            {inviteToken && (
              <div className="mb-5 flex items-center gap-2 rounded-xl border border-white/20 bg-white/[0.05] px-3.5 py-2.5 text-xs text-neutral-200">
                <Mail className="h-4 w-4 shrink-0 text-white" />
                <span>
                  Workspace invitation detected — you&apos;ll join automatically
                  upon registration.
                </span>
              </div>
            )}

            {selectedPlan && !inviteToken && (
              <div className="mb-5 flex items-center gap-2 rounded-xl border border-white/20 bg-white/[0.05] px-3.5 py-2.5 text-xs text-neutral-200">
                <Sparkles className="h-4 w-4 shrink-0 text-white" />
                <span>
                  Creating workspace for <strong>{selectedPlan}</strong> (
                  {selectedInterval}) — checkout opens right after signup.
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

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Mohd Toshif"
                  className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                  Workspace Name
                </label>
                <input
                  type="text"
                  value={organizationName}
                  onChange={(e) => setOrganizationName(e.target.value)}
                  placeholder="Acme Infrastructure"
                  className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 text-sm"
                />
              </div>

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
                <label className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                  Master Account Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters (HIBP screened)"
                  className="noir-input mt-1.5 w-full rounded-lg px-3.5 py-2.5 text-sm"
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
                            : "bg-white/[0.12]"
                      }`}
                    />
                  ))}
                </div>
              </div>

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
              href="/login"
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
