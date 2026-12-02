"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Cpu,
  CreditCard,
  Database,
  FileText,
  Flame,
  KeyRound,
  Lock,
  Menu,
  Search,
  Terminal,
  X,
} from "lucide-react";
import { getStoredSession } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";

const PLATFORM_ITEMS = [
  {
    href: "/#architecture",
    title: "Per-Tenant Envelope Vault",
    desc: "Two-layer AES-256-GCM secrets & zero-decryption KEK rotation",
    icon: KeyRound,
  },
  {
    href: "/#sandbox",
    title: "Dynamic PostgreSQL Broker",
    desc: "Short-lived SQL roles with VALID UNTIL & active PID reaper",
    icon: Database,
  },
  {
    href: "/security",
    title: "AI Spend Firewall & MCP",
    desc: "0.38ms Redis Lua micro-USD budgets & zero-secret agent tools",
    icon: Cpu,
  },
  {
    href: "/burn",
    title: "Atomic GETDEL Burn Links",
    desc: "Bot-safe one-time secret links & canary honey-burn traps",
    icon: Flame,
  },
] as const;

const DIRECT_LINKS = [
  { href: "/#sandbox", label: "SQL Engine" },
  { href: "/security", label: "Security" },
  { href: "/docs", label: "Docs" },
  { href: "/burn", label: "Burn" },
  { href: "/pricing", label: "Pricing" },
] as const;

const QUICK_JUMP_COMMANDS = [
  {
    label: "Try Live PostgreSQL Testing Engine",
    hint: "Sandbox",
    href: "/#sandbox",
    icon: Database,
  },
  {
    label: "Workspace Plans & Cost Calculator",
    hint: "$0 / $19 / $59 / $199",
    href: "/pricing",
    icon: CreditCard,
  },
  {
    label: "CLI, TypeScript SDK & MCP Docs",
    hint: "Quickstart",
    href: "/docs",
    icon: Terminal,
  },
  {
    label: "Zero-Trust Cryptographic Architecture",
    hint: "Benchmarks",
    href: "/security",
    icon: Lock,
  },
  {
    label: "Mint One-Time Burn Secret Link",
    hint: "Redis GETDEL",
    href: "/burn",
    icon: Flame,
  },
  {
    label: "Open Security Console",
    hint: "Dashboard",
    href: "/dashboard",
    icon: KeyRound,
  },
  {
    label: "Terms of Service & Privacy Policy",
    hint: "Legal",
    href: "/terms",
    icon: FileText,
  },
] as const;

/**
 * AegisLease "Vault Horizon" Header:
 * - Zero nested pill-boxes: clean breathable obsidian bar with a cursor-lit 1px
 *   titanium bottom horizon line and a gliding bottom-edge luminous indicator.
 * - Interactive `Platform` 2x2 architectural mega-popover with CLI quick-copy.
 * - Built-in `Cmd+K` / `Ctrl+K` global navigation launcher.
 */
export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const headerRef = useRef<HTMLElement | null>(null);

  const [loggedIn, setLoggedIn] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [platformOpen, setPlatformOpen] = useState(false);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [horizonX, setHorizonX] = useState<number | null>(null);
  const [copiedCli, setCopiedCli] = useState(false);

  const [launcherOpen, setLauncherOpen] = useState(false);
  const [query, setQuery] = useState("");
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setMounted(true);
    setLoggedIn(Boolean(getStoredSession()));
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 10);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setLauncherOpen((v) => !v);
      } else if (e.key === "Escape") {
        setLauncherOpen(false);
        setPlatformOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const openPlatform = () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    setPlatformOpen(true);
    setHoveredKey("platform");
  };

  const scheduleClosePlatform = () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setPlatformOpen(false);
      setHoveredKey((prev) => (prev === "platform" ? null : prev));
    }, 130);
  };

  const activeKey =
    pathname === "/"
      ? "platform"
      : DIRECT_LINKS.find((l) => l.href === pathname)?.href ?? null;

  const indicatorKey = hoveredKey ?? activeKey;

  const filteredCommands = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return QUICK_JUMP_COMMANDS;
    return QUICK_JUMP_COMMANDS.filter(
      (c) =>
        c.label.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q)
    );
  }, [query]);

  const copyCliSnippet = () => {
    navigator.clipboard.writeText(
      "npx aegislease run --project core --env dev --db -- npm run dev"
    );
    setCopiedCli(true);
    setTimeout(() => setCopiedCli(false), 1600);
  };

  return (
    <>
      <header
        ref={headerRef}
        onMouseMove={(e) => {
          const rect = headerRef.current?.getBoundingClientRect();
          if (rect) setHorizonX(e.clientX - rect.left);
        }}
        onMouseLeave={() => {
          setHorizonX(null);
          setHoveredKey(null);
        }}
        className={`sticky top-0 z-50 transition-colors duration-300 ${
          scrolled
            ? "bg-[#030305]/90 backdrop-blur-2xl"
            : "bg-[#020204]/75 backdrop-blur-xl"
        }`}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          {/* Left: Sculpted Brand Mark */}
          <Link
            href="/"
            className="group flex shrink-0 items-center gap-2.5 focus:outline-none"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.16] bg-gradient-to-b from-white/[0.11] to-white/[0.02] shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] transition duration-200 group-hover:border-white/35 group-hover:from-white/[0.18]">
              <AegisLogoMark className="h-4 w-4" />
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.02em] text-white">
              AegisLease
            </span>
          </Link>

          {/* Center: Clean Airy Horizon Links (Zero Outer Pill Box!) */}
          <nav
            aria-label="Main navigation"
            className="hidden h-full items-center gap-1 sm:flex md:gap-2"
          >
            {/* Platform Mega-Popover Trigger */}
            <div
              className="relative flex h-full items-center"
              onMouseEnter={openPlatform}
              onMouseLeave={scheduleClosePlatform}
            >
              <button
                type="button"
                aria-expanded={platformOpen}
                onClick={() => setPlatformOpen((v) => !v)}
                className={`relative flex h-full items-center gap-1 px-3 text-xs font-medium transition-colors duration-200 ${
                  indicatorKey === "platform"
                    ? "text-white"
                    : "text-neutral-400 hover:text-white"
                }`}
              >
                <span>Platform</span>
                <ChevronDown
                  className={`h-3 w-3 text-neutral-500 transition-transform duration-200 ${
                    platformOpen ? "rotate-180 text-white" : ""
                  }`}
                />
                {indicatorKey === "platform" && (
                  <motion.span
                    layoutId="aegis-horizon-beam"
                    transition={{ type: "spring", stiffness: 420, damping: 34 }}
                    className="pointer-events-none absolute inset-x-2 bottom-0 h-[2px] bg-white shadow-[0_-4px_16px_rgba(255,255,255,0.65)]"
                  />
                )}
              </button>

              <AnimatePresence>
                {platformOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.985 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.985 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    onMouseEnter={openPlatform}
                    onMouseLeave={scheduleClosePlatform}
                    className="absolute left-1/2 top-full z-50 w-[520px] -translate-x-1/2 pt-2.5"
                  >
                    <div className="overflow-hidden rounded-2xl border border-white/[0.14] bg-[#08080c] shadow-[0_28px_70px_rgba(0,0,0,0.95),inset_0_1px_0_rgba(255,255,255,0.14)]">
                      <div className="grid grid-cols-2 gap-1.5 p-2.5">
                        {PLATFORM_ITEMS.map((item) => (
                          <Link
                            key={item.title}
                            href={item.href}
                            onClick={() => setPlatformOpen(false)}
                            className="group flex items-start gap-3 rounded-xl border border-transparent p-3 transition hover:border-white/[0.09] hover:bg-white/[0.04]"
                          >
                            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.12] bg-white/[0.03] text-neutral-300 transition group-hover:border-white/25 group-hover:bg-white group-hover:text-neutral-950">
                              <item.icon className="h-4 w-4" />
                            </span>
                            <div>
                              <div className="text-xs font-semibold text-white">
                                {item.title}
                              </div>
                              <p className="mt-0.5 text-[11px] leading-snug text-neutral-400">
                                {item.desc}
                              </p>
                            </div>
                          </Link>
                        ))}
                      </div>

                      <div className="flex items-center justify-between border-t border-white/[0.08] bg-black/60 px-4 py-2.5 font-mono text-[11px]">
                        <span className="truncate text-neutral-400">
                          $ npx aegislease run --project core --db -- npm run dev
                        </span>
                        <button
                          type="button"
                          onClick={copyCliSnippet}
                          className="ml-3 inline-flex shrink-0 items-center gap-1 rounded-md border border-white/15 bg-white/[0.05] px-2 py-1 text-[10px] text-neutral-200 transition hover:bg-white hover:text-neutral-950"
                        >
                          {copiedCli ? (
                            <>
                              <Check className="h-3 w-3" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {DIRECT_LINKS.map((item) => {
              const isHighlighted = indicatorKey === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onMouseEnter={() => setHoveredKey(item.href)}
                  className={`relative flex h-full items-center px-3 text-xs font-medium transition-colors duration-200 ${
                    isHighlighted
                      ? "text-white"
                      : "text-neutral-400 hover:text-white"
                  }`}
                >
                  <span>{item.label}</span>
                  {isHighlighted && (
                    <motion.span
                      layoutId="aegis-horizon-beam"
                      transition={{
                        type: "spring",
                        stiffness: 420,
                        damping: 34,
                      }}
                      className="pointer-events-none absolute inset-x-2 bottom-0 h-[2px] bg-white shadow-[0_-4px_16px_rgba(255,255,255,0.65)]"
                    />
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Right: Cmd+K Quick Search + Auth CTA */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setLauncherOpen(true)}
              aria-label="Quick navigation"
              className="hidden items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-xs text-neutral-400 transition hover:border-white/25 hover:bg-white/[0.06] hover:text-white md:inline-flex"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Jump</span>
              <span className="noir-kbd">⌘K</span>
            </button>

            {loggedIn ? (
              <Link
                href="/dashboard"
                className="group inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_1px_16px_rgba(255,255,255,0.18)] transition hover:bg-neutral-200"
              >
                <span>Console</span>
                <ArrowRight className="h-3 w-3 transition-transform duration-200 group-hover:translate-x-0.5" />
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  className="hidden rounded-lg px-2.5 py-1.5 text-xs font-medium text-neutral-300 transition hover:text-white sm:inline-block"
                >
                  Sign in
                </Link>
                <Link
                  href="/register"
                  className="group inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_1px_16px_rgba(255,255,255,0.18)] transition hover:bg-neutral-200"
                >
                  <span>Start Free</span>
                  <ArrowRight className="h-3 w-3 transition-transform duration-200 group-hover:translate-x-0.5" />
                </Link>
              </>
            )}

            <button
              type="button"
              aria-label="Toggle navigation menu"
                aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="rounded-lg border border-white/[0.12] bg-white/[0.03] p-1.5 text-neutral-300 transition hover:border-white/25 hover:text-white sm:hidden"
            >
              {menuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Cursor-Lit 1px Titanium Bottom Horizon Line */}
        <div className="relative h-px w-full bg-white/[0.08]">
          <div className="mx-auto h-px w-2/3 bg-gradient-to-r from-transparent via-white/[0.2] to-transparent" />
          {horizonX !== null && (
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background: `radial-gradient(200px circle at ${horizonX}px 50%, rgba(255,255,255,0.55), transparent 100%)`,
              }}
            />
          )}
        </div>

        {/* Mobile Drawer (< 640px) */}
        <AnimatePresence initial={false}>
          {menuOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="overflow-hidden border-b border-white/[0.08] bg-[#060609] sm:hidden"
            >
              <nav className="flex flex-col gap-1 px-4 py-3 text-xs">
                <Link
                  href="/"
                  onClick={() => setMenuOpen(false)}
                  className="rounded-lg px-3 py-2 text-neutral-200 hover:bg-white/[0.06]"
                >
                  Platform Overview
                </Link>
                {DIRECT_LINKS.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMenuOpen(false)}
                    className="rounded-lg px-3 py-2 text-neutral-300 hover:bg-white/[0.06] hover:text-white"
                  >
                    {item.label}
                  </Link>
                ))}
                {!loggedIn && (
                  <Link
                    href="/login"
                    onClick={() => setMenuOpen(false)}
                    className="mt-1 rounded-lg border border-white/[0.12] py-2 text-center font-medium text-white hover:bg-white/[0.06]"
                  >
                    Sign in
                  </Link>
                )}
              </nav>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Global Cmd+K / Ctrl+K Quick-Jump Launcher Modal */}
      {mounted &&
        createPortal(
          <AnimatePresence>
            {launcherOpen && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
                onClick={() => setLauncherOpen(false)}
                className="fixed inset-0 z-[9998] flex items-start justify-center bg-black/75 px-4 pt-24 backdrop-blur-md"
              >
                <motion.div
                  initial={{ opacity: 0, y: -10, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.98 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/[0.16] bg-[#09090d] shadow-[0_28px_80px_rgba(0,0,0,0.95),inset_0_1px_0_rgba(255,255,255,0.14)]"
                >
                  <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-3">
                    <Search className="h-4 w-4 text-neutral-400" />
                    <input
                      autoFocus
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Jump to sandbox, pricing, docs, burn link, console..."
                      className="w-full bg-transparent text-xs text-white placeholder:text-neutral-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setLauncherOpen(false)}
                      className="noir-kbd"
                    >
                      ESC
                    </button>
                  </div>

                  <div className="max-h-72 overflow-y-auto p-2">
                    {filteredCommands.length === 0 ? (
                      <div className="py-8 text-center font-mono text-xs text-neutral-500">
                        No matching destination
                      </div>
                    ) : (
                      filteredCommands.map((cmd) => (
                        <button
                          key={cmd.href + cmd.label}
                          type="button"
                          onClick={() => {
                            setLauncherOpen(false);
                            setQuery("");
                            router.push(cmd.href);
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-xs text-neutral-200 transition hover:bg-white/[0.07] hover:text-white"
                        >
                          <span className="flex items-center gap-2.5">
                            <cmd.icon className="h-3.5 w-3.5 text-neutral-400" />
                            <span className="font-medium">{cmd.label}</span>
                          </span>
                          <span className="font-mono text-[10px] text-neutral-500">
                            {cmd.hint}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}
