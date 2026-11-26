"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Shield, Flame, Terminal, ArrowRight } from "lucide-react";
import { getStoredSession } from "@/lib/api";

export function Navbar() {
  const [loggedIn, setLoggedIn] = useState(false);

  useEffect(() => {
    setLoggedIn(Boolean(getStoredSession()));
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-canvas/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-btn border border-lineStrong bg-surface">
            <Shield className="h-4 w-4 text-accent" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-base font-bold tracking-tight text-ink">
              AegisLease
            </span>
            <span className="hidden rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[10px] font-medium text-inkMuted sm:inline-block">
              ZERO-ENV VAULT
            </span>
          </div>
        </Link>

        <nav className="hidden items-center gap-6 text-sm text-inkMuted md:flex">
          <a href="/#sandbox" className="transition hover:text-ink">
            Live SQL Sandbox
          </a>
          <a href="/#architecture" className="transition hover:text-ink">
            Architecture
          </a>
          <Link
            href="/burn"
            className="flex items-center gap-1.5 transition hover:text-ink"
          >
            <Flame className="h-3.5 w-3.5 text-amber-500" />
            Burn Links
          </Link>
          <a href="/#pricing" className="transition hover:text-ink">
            Pricing
          </a>
        </nav>

        <div className="flex items-center gap-2.5">
          {loggedIn ? (
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-btn bg-accent px-3.5 py-2 text-xs font-semibold text-accentFg transition hover:bg-accentHover"
            >
              <Terminal className="h-3.5 w-3.5" />
              Open Console
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-btn border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition hover:border-lineStrong hover:bg-elevated"
              >
                Sign In
              </Link>
              <Link
                href="/register"
                className="inline-flex items-center gap-1.5 rounded-btn bg-accent px-3.5 py-1.5 text-xs font-semibold text-accentFg transition hover:bg-accentHover"
              >
                Start Free
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
