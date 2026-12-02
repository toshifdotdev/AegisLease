"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { getStoredSession } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";

const NAV_LINKS = [
  { href: "/#sandbox", label: "Sandbox" },
  { href: "/security", label: "Security" },
  { href: "/docs", label: "Docs" },
  { href: "/burn", label: "Burn Share" },
  { href: "/pricing", label: "Pricing" },
] as const;

/**
 * Full-bleed architectural 1px hairline header (zero floating capsule tube)
 * with responsive navigation visible across split-pane & mobile viewports.
 */
export function Navbar() {
  const pathname = usePathname();
  const [loggedIn, setLoggedIn] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setLoggedIn(Boolean(getStoredSession()));
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-black/80 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="group flex items-center gap-2.5 focus:outline-none"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-white/[0.04] transition group-hover:border-white/30 group-hover:bg-white/[0.08]">
              <AegisLogoMark className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-white">
              AegisLease
            </span>
          </Link>

          <nav className="hidden items-center gap-0.5 text-xs sm:flex">
            {NAV_LINKS.map((item) => {
              const active =
                item.href !== "/#sandbox" && pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-md px-3 py-1.5 transition ${
                    active
                      ? "bg-white/[0.08] font-medium text-white"
                      : "text-neutral-400 hover:bg-white/[0.04] hover:text-white"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {loggedIn ? (
            <Link
              href="/dashboard"
              className="rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
            >
              Console →
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-neutral-300 transition hover:bg-white/[0.05] hover:text-white"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
              >
                Get started
              </Link>
            </>
          )}

          <button
            type="button"
            aria-label="Toggle navigation menu"
            onClick={() => setMenuOpen((v) => !v)}
            className="rounded-lg border border-white/10 p-1.5 text-neutral-300 transition hover:text-white sm:hidden"
          >
            {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div className="border-t border-white/[0.07] bg-[#050507] px-4 py-3 sm:hidden">
          <nav className="flex flex-col space-y-1 text-xs">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMenuOpen(false)}
                className="rounded-lg px-3 py-2 text-neutral-300 transition hover:bg-white/[0.06] hover:text-white"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
}
