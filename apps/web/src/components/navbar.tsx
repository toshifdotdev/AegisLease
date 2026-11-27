"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { getStoredSession } from "@/lib/api";
import { useDesign } from "@/components/design-provider";

function AegisMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className="h-5 w-5 text-ink"
      aria-hidden="true"
    >
      <path
        d="M12 2.5L4 6.2V11.8C4 16.9 7.4 20.9 12 22C16.6 20.9 20 16.9 20 11.8V6.2L12 2.5Z"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <path
        d="M12 7.5V16.5M8.5 11.5H15.5"
        stroke="var(--accent-primary)"
        strokeWidth="1.75"
      />
    </svg>
  );
}

export function Navbar() {
  const [loggedIn, setLoggedIn] = useState(false);
  const { design } = useDesign();

  useEffect(() => {
    setLoggedIn(Boolean(getStoredSession()));
  }, []);

  return (
    <header
      className={`sticky top-0 z-40 border-b backdrop-blur-md ${
        design === "blueprint"
          ? "border-lineStrong bg-canvas/95"
          : "border-line bg-canvas/80"
      }`}
    >
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-7">
          <Link href="/" className="flex items-center gap-2.5">
            <AegisMark />
            <span
              className={`text-sm tracking-tight text-ink ${
                design === "editorial"
                  ? "font-display-serif text-lg font-medium"
                  : design === "blueprint"
                  ? "font-mono font-semibold uppercase tracking-wider"
                  : "font-semibold"
              }`}
            >
              AegisLease
            </span>
          </Link>

          <nav className="hidden items-center gap-5 text-xs text-inkMuted md:flex">
            <a href="/#sandbox" className="transition hover:text-ink">
              {design === "blueprint" ? "01 // SANDBOX" : "Sandbox"}
            </a>
            <a href="/#architecture" className="transition hover:text-ink">
              {design === "blueprint" ? "02 // ARCHITECTURE" : "Architecture"}
            </a>
            <Link href="/burn" className="transition hover:text-ink">
              {design === "blueprint" ? "03 // BURN_SHARE" : "One-Time Share"}
            </Link>
            <a href="/#pricing" className="transition hover:text-ink">
              {design === "blueprint" ? "04 // PLANS" : "Pricing"}
            </a>
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          {loggedIn ? (
            <Link
              href="/dashboard"
              className="rounded-btn bg-accent px-3.5 py-1.5 text-xs font-semibold text-accentFg transition hover:bg-accentHover"
            >
              {design === "blueprint" ? "CONSOLE ->" : "Console"}
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="px-2.5 py-1.5 text-xs font-medium text-inkMuted transition hover:text-ink"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-btn bg-accent px-3.5 py-1.5 text-xs font-semibold text-accentFg transition hover:bg-accentHover"
              >
                {design === "blueprint" ? "GET_ACCESS" : "Get started"}
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
