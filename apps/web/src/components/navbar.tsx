"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { getStoredSession } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";

export function Navbar() {
  const [loggedIn, setLoggedIn] = useState(false);

  useEffect(() => {
    setLoggedIn(Boolean(getStoredSession()));
  }, []);

  return (
    <div className="sticky top-4 z-40 px-4 sm:px-6">
      <header className="mx-auto flex h-14 max-w-6xl items-center justify-between rounded-full border border-white/[0.11] bg-[#050507]/80 px-4 shadow-[0_16px_40px_rgba(0,0,0,0.82),inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur-xl sm:px-5">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="group flex items-center gap-2.5 focus:outline-none"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/[0.04] shadow-inner transition group-hover:border-white/30 group-hover:bg-white/[0.08]">
              <AegisLogoMark className="h-5 w-5" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-white">
              AegisLease
            </span>
          </Link>

          <nav className="hidden items-center gap-1 text-xs text-neutral-400 md:flex">
            <a
              href="/#sandbox"
              className="rounded-full px-3 py-1.5 transition hover:bg-white/[0.06] hover:text-white"
            >
              Live SQL Sandbox
            </a>
            <a
              href="/#architecture"
              className="rounded-full px-3 py-1.5 transition hover:bg-white/[0.06] hover:text-white"
            >
              Architecture
            </a>
            <a
              href="/#compare"
              className="rounded-full px-3 py-1.5 transition hover:bg-white/[0.06] hover:text-white"
            >
              Compare
            </a>
            <Link
              href="/burn"
              className="rounded-full px-3 py-1.5 transition hover:bg-white/[0.06] hover:text-white"
            >
              Burn Share
            </Link>
            <a
              href="/#pricing"
              className="rounded-full px-3 py-1.5 transition hover:bg-white/[0.06] hover:text-white"
            >
              Pricing
            </a>
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {loggedIn ? (
            <Link
              href="/dashboard"
              className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-neutral-950 shadow-[0_0_20px_rgba(255,255,255,0.16)] transition hover:bg-neutral-200"
            >
              Open Console →
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-full px-3.5 py-1.5 text-xs font-medium text-neutral-300 transition hover:bg-white/[0.06] hover:text-white"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-neutral-950 shadow-[0_0_24px_rgba(255,255,255,0.18)] transition hover:bg-neutral-200"
              >
                Get started →
              </Link>
            </>
          )}
        </div>
      </header>
    </div>
  );
}
