import React from "react";
import Link from "next/link";
import { AegisLogoMark } from "@/components/aegis-logos";

export function SiteFooter() {
  return (
    <footer className="border-t border-white/[0.08] bg-black py-14">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid gap-10 pb-10 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <Link href="/" className="inline-flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/[0.04]">
                <AegisLogoMark className="h-5 w-5" />
              </span>
              <span className="text-sm font-semibold tracking-tight text-white">
                AegisLease
              </span>
            </Link>
            <p className="mt-3 max-w-sm text-xs leading-relaxed text-neutral-400">
              Zero-trust secret vault, dynamic PostgreSQL role broker, and
              spend-capped AI API firewall engineered around ephemeral leases.
            </p>
            <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-white/[0.09] bg-white/[0.02] px-3 py-1 font-mono text-[11px] text-neutral-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>All cryptographic subsystems nominal</span>
            </div>
          </div>

          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-neutral-500">
              Platform
            </div>
            <ul className="mt-3 space-y-2 text-xs text-neutral-400">
              <li>
                <Link href="/#sandbox" className="transition hover:text-white">
                  Live SQL Sandbox
                </Link>
              </li>
              <li>
                <Link href="/security" className="transition hover:text-white">
                  Security &amp; Cryptography
                </Link>
              </li>
              <li>
                <Link href="/burn" className="transition hover:text-white">
                  One-Time Burn Share
                </Link>
              </li>
              <li>
                <Link href="/pricing" className="transition hover:text-white">
                  Workspace Pricing
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-neutral-500">
              Developers
            </div>
            <ul className="mt-3 space-y-2 text-xs text-neutral-400">
              <li>
                <Link href="/docs" className="transition hover:text-white">
                  CLI &amp; SDK Quickstart
                </Link>
              </li>
              <li>
                <Link href="/docs#mcp" className="transition hover:text-white">
                  MCP Agent Server
                </Link>
              </li>
              <li>
                <Link href="/login" className="transition hover:text-white">
                  Security Console
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-neutral-500">
              Legal &amp; Trust
            </div>
            <ul className="mt-3 space-y-2 text-xs text-neutral-400">
              <li>
                <Link href="/terms" className="transition hover:text-white">
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="transition hover:text-white">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link
                  href="/security#audit"
                  className="transition hover:text-white"
                >
                  SHA-256 Audit Spec
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.07] pt-6 font-mono text-[11px] text-neutral-500">
          <span>© {new Date().getFullYear()} AegisLease. All rights reserved.</span>
          <span>AES-256-GCM · SHA-256 Ledger · Zero Standing Privileges</span>
        </div>
      </div>
    </footer>
  );
}
