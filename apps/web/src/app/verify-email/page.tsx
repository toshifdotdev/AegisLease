"use client";

import "@/styles/entry.css";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, AlertTriangle, ArrowRight } from "lucide-react";
import { apiFetch, getStoredSession } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";

export default function VerifyEmailPage() {
  const [status, setStatus] = useState<"verifying" | "verified" | "error">(
    "verifying"
  );
  const [message, setMessage] = useState("Verifying cryptographic email token...");
  const [hasSession, setHasSession] = useState(false);

  useEffect(() => {
    setHasSession(Boolean(getStoredSession()));
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token");
    if (!token) {
      setStatus("error");
      setMessage("Missing verification token in URL.");
      return;
    }

    apiFetch(`/api/auth/verify-email?token=${encodeURIComponent(token)}`, {
      skipAuth: true,
    })
      .then(() => {
        setStatus("verified");
        setMessage("Your email address has been verified.");
      })
      .catch((err: Error) => {
        setStatus("error");
        setMessage(err.message || "Verification link is invalid or expired.");
      });
  }, []);

  return (
    <div className="auth-page flex min-h-screen flex-col items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 inline-flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/4">
            <AegisLogoMark className="h-5 w-5" />
          </span>
          <span className="text-sm font-semibold text-white">AegisLease</span>
        </Link>

        <div className="specular-card rounded-2xl border border-white/11 bg-[#08080b] p-5 text-center sm:p-8">
          {status === "verifying" && (
            <div className="space-y-3 py-4">
              <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-white/20 border-t-white" />
              <p className="font-mono text-xs text-neutral-400">{message}</p>
            </div>
          )}

          {status === "verified" && (
            <div className="space-y-4">
              <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
              <h1 className="text-xl font-semibold text-white">
                Email verified
              </h1>
              <p className="text-xs text-neutral-400">{message}</p>
              <Link
                href={hasSession ? "/dashboard" : "/login"}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
              >
                <span>{hasSession ? "Continue to Console" : "Sign in"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}

          {status === "error" && (
            <div className="space-y-4">
              <AlertTriangle className="mx-auto h-8 w-8 text-amber-400" />
              <h1 className="text-xl font-semibold text-white">
                Verification unsuccessful
              </h1>
              <p className="text-xs text-neutral-400">{message}</p>
              <Link
                href="/login"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/4 py-2.5 text-xs font-semibold text-white transition hover:bg-white/8"
              >
                <span>Return to Sign In</span>
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
