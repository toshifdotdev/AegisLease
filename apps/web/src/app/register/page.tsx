"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { apiFetch, saveStoredSession } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        }),
        skipAuth: true,
      });
      saveStoredSession({
        accessToken: res.accessToken,
        refreshToken: res.refreshToken,
      });
      router.push("/dashboard");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md rounded-card border border-lineStrong bg-surface p-7 shadow-2xl">
        <Link href="/" className="mb-6 inline-flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/[0.04]">
            <AegisLogoMark className="h-5 w-5" />
          </div>
          <span className="text-base font-bold text-ink">AegisLease</span>
        </Link>

        <h1 className="text-xl font-bold text-ink">Create Your Vault</h1>
        <p className="mt-1 text-xs text-inkMuted">
          Provisions an isolated multi-tenant workspace on the free{" "}
          <strong className="text-ink">Spark</strong> tier.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-inkMuted">
              Your Name
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Mohd Toshif"
              className="mt-1.5 w-full rounded-btn border border-line bg-elevated px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-inkMuted">
              Organization Name
            </label>
            <input
              type="text"
              value={organizationName}
              onChange={(e) => setOrganizationName(e.target.value)}
              placeholder="Acme Security Inc"
              className="mt-1.5 w-full rounded-btn border border-line bg-elevated px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-inkMuted">
              Email Address
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="mt-1.5 w-full rounded-btn border border-line bg-elevated px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-inkMuted">
              Password (min 8 chars)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="mt-1.5 w-full rounded-btn border border-line bg-elevated px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-btn border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-400">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex w-full items-center justify-center gap-2 rounded-btn bg-accent py-2.5 text-sm font-semibold text-accentFg transition hover:bg-accentHover disabled:opacity-50"
          >
            {loading ? "Provisioning Workspace..." : "Create Free Workspace"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-inkMuted">
          Already have an account?{" "}
          <Link href="/login" className="font-semibold text-accent underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
