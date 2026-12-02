"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Menu, X } from "lucide-react";
import { getStoredSession } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";

const NAV_LINKS = [
  { href: "/", label: "Overview" },
  { href: "/#sandbox", label: "SQL Engine" },
  { href: "/security", label: "Security" },
  { href: "/docs", label: "Docs" },
  { href: "/burn", label: "Burn" },
  { href: "/pricing", label: "Pricing" },
] as const;

/**
 * Signature AegisLease 3-Zone Architectural Split-Dock Header:
 * - Left: Machined A-Evaporate emblem + wordmark + live 45s ephemeral TTL tick
 * - Center: Centered obsidian command rail with spring-gliding hover plate & active top-laser
 * - Right: Auth actions + scroll-reactive frosted glass & 1px scroll-progress filament
 */
export function Navbar() {
  const pathname = usePathname();
  const [loggedIn, setLoggedIn] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hoveredHref, setHoveredHref] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [scrollRatio, setScrollRatio] = useState(0);
  const [leaseTick, setLeaseTick] = useState(45);

  useEffect(() => {
    setLoggedIn(Boolean(getStoredSession()));
  }, []);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 14);
      const docHeight =
        document.documentElement.scrollHeight - window.innerHeight;
      setScrollRatio(docHeight > 0 ? Math.min(1, Math.max(0, y / docHeight)) : 0);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setLeaseTick((s) => (s <= 1 ? 45 : s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const activeHref =
    NAV_LINKS.find((l) => l.href !== "/#sandbox" && l.href === pathname)?.href ??
    null;

  const highlightedHref = hoveredHref ?? activeHref;

  return (
    <header
      className={`sticky top-0 z-40 transition-colors duration-300 ${
        scrolled
          ? "bg-black/80 backdrop-blur-2xl"
          : "bg-gradient-to-b from-black/85 via-black/45 to-transparent backdrop-blur-md"
      }`}
    >
      <div className="mx-auto grid h-16 max-w-6xl grid-cols-[1fr_auto] items-center gap-3 px-4 sm:px-6 md:grid-cols-[1fr_auto_1fr]">
        {/* Zone 1: Brand Emblem + Live Ephemeral Lease Micro-Clock */}
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="group inline-flex items-center gap-2.5 focus:outline-none"
          >
            <span className="relative flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.16] bg-gradient-to-b from-white/[0.1] to-white/[0.02] shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] transition duration-200 group-hover:border-white/35 group-hover:from-white/[0.16]">
              <AegisLogoMark className="h-4 w-4 transition-transform duration-200 group-hover:scale-105" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-white">
              AegisLease
            </span>
          </Link>

          <div
            className="hidden items-center gap-2 border-l border-white/[0.1] pl-3 font-mono text-[10px] tracking-wider text-neutral-500 lg:flex"
            title="Ephemeral lease window cycle"
          >
            <span className="inline-flex items-end gap-[2px]">
              <span className="h-2.5 w-[2px] rounded-full bg-white/75" />
              <span
                className="w-[2px] rounded-full bg-white/50 transition-all duration-500"
                style={{
                  height: `${Math.max(4, Math.round((leaseTick / 45) * 10))}px`,
                }}
              />
              <span className="h-1.5 w-[2px] rounded-full bg-white/25" />
            </span>
            <span className="tabular-nums text-neutral-400">
              TTL 00:{String(leaseTick).padStart(2, "0")}
            </span>
          </div>
        </div>

        {/* Zone 2: Centered Machined Command Rail (Gliding Spring Plate + Top Laser) */}
        <nav
          onMouseLeave={() => setHoveredHref(null)}
          aria-label="Primary"
          className="hidden items-center rounded-xl border border-white/[0.1] bg-[#07070a]/90 p-1 shadow-[0_10px_30px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)] md:flex"
        >
          {NAV_LINKS.map((item) => {
            const isActive = activeHref === item.href;
            const isHighlighted = highlightedHref === item.href;

            return (
              <Link
                key={item.href}
                href={item.href}
                onMouseEnter={() => setHoveredHref(item.href)}
                className={`relative rounded-lg px-3 py-1.5 text-xs transition-colors duration-200 ${
                  isActive
                    ? "font-medium text-white"
                    : isHighlighted
                      ? "text-white"
                      : "text-neutral-400"
                }`}
              >
                {isHighlighted && (
                  <motion.span
                    layoutId="aegis-nav-glide-plate"
                    transition={{
                      type: "spring",
                      stiffness: 430,
                      damping: 34,
                      mass: 0.7,
                    }}
                    className="pointer-events-none absolute inset-0 rounded-lg border border-white/[0.1] bg-white/[0.07]"
                  />
                )}
                {isActive && (
                  <motion.span
                    layoutId="aegis-nav-active-laser"
                    transition={{
                      type: "spring",
                      stiffness: 430,
                      damping: 34,
                    }}
                    className="pointer-events-none absolute inset-x-2.5 -top-[1px] h-[1.5px] bg-gradient-to-r from-transparent via-white to-transparent"
                  />
                )}
                <span className="relative z-10">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Zone 3: Right Auth & Console Controls */}
        <div className="flex items-center justify-end gap-2">
          {loggedIn ? (
            <Link
              href="/dashboard"
              className="group inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950 shadow-[0_0_20px_rgba(255,255,255,0.16)] transition hover:bg-neutral-200"
            >
              <span>Console</span>
              <ArrowRight className="h-3 w-3 transition-transform duration-200 group-hover:translate-x-0.5" />
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="hidden rounded-lg px-3 py-1.5 text-xs font-medium text-neutral-300 transition hover:bg-white/[0.05] hover:text-white sm:inline-block"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="group inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950 shadow-[0_0_20px_rgba(255,255,255,0.15)] transition hover:bg-neutral-200"
              >
                <span>Start Free</span>
                <ArrowRight className="h-3 w-3 transition-transform duration-200 group-hover:translate-x-0.5" />
              </Link>
            </>
          )}

          <button
            type="button"
            aria-label="Toggle navigation menu"
            onClick={() => setMenuOpen((v) => !v)}
            className="rounded-lg border border-white/[0.12] bg-white/[0.03] p-1.5 text-neutral-300 transition hover:border-white/25 hover:text-white md:hidden"
          >
            {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Precision Specular Bottom Hairline + Scroll Lease Progress Filament */}
      <div className="relative h-px w-full">
        <div
          className={`h-px w-full transition-opacity duration-300 ${
            scrolled ? "opacity-100" : "opacity-45"
          } bg-gradient-to-r from-transparent via-white/[0.16] to-transparent`}
        />
        {scrollRatio > 0.01 && (
          <div
            className="absolute left-0 top-0 h-px origin-left bg-gradient-to-r from-white/30 via-white/80 to-white transition-transform duration-75"
            style={{
              width: "100%",
              transform: `scaleX(${scrollRatio})`,
            }}
          />
        )}
      </div>

      {/* Animated Mobile / Narrow Split-Pane Navigation Drawer */}
      <AnimatePresence initial={false}>
        {menuOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden border-b border-white/[0.08] bg-[#060608]/95 backdrop-blur-2xl md:hidden"
          >
            <nav className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-3 text-xs">
              {NAV_LINKS.map((item) => {
                const isActive = activeHref === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMenuOpen(false)}
                    className={`flex items-center justify-between rounded-lg px-3 py-2.5 transition ${
                      isActive
                        ? "border border-white/[0.12] bg-white/[0.08] font-semibold text-white"
                        : "text-neutral-300 hover:bg-white/[0.05] hover:text-white"
                    }`}
                  >
                    <span>{item.label}</span>
                    {isActive && (
                      <span className="h-1.5 w-1.5 rounded-full bg-white" />
                    )}
                  </Link>
                );
              })}
              {!loggedIn && (
                <Link
                  href="/login"
                  onClick={() => setMenuOpen(false)}
                  className="mt-1 rounded-lg border border-white/[0.1] px-3 py-2 text-center font-medium text-neutral-200 hover:bg-white/[0.06] sm:hidden"
                >
                  Sign in
                </Link>
              )}
            </nav>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
