import React from "react";
import Link from "next/link";
import { AegisLogoMark } from "@/components/aegis-logos";

export function SiteFooter() {
  return (
    <footer className="border-t border-white/8 bg-[#060d16] py-12">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid grid-cols-2 gap-x-5 gap-y-8 pb-10 sm:gap-10 lg:grid-cols-5">
          <div className="col-span-2">
            <Link href="/" className="inline-flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center">
                <AegisLogoMark className="h-8 w-8" />
              </span>
              <span className="text-base font-semibold tracking-tight text-white">
                AegisLease
              </span>
            </Link>
            <p className="mt-3 max-w-sm text-xs leading-relaxed text-neutral-400">
              Short-lived database access, encrypted secrets and scoped API tokens for your team and its agents.
            </p>
          </div>

          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#96acd0]">
              Platform
            </div>
            <ul className="mt-3 space-y-3 text-[13px] text-[#bac9db]">
              <li>
                <Link href="/#sandbox" className="transition hover:text-brand-teal">
                  Live SQL Sandbox
                </Link>
              </li>
              <li>
                <Link href="/security" className="transition hover:text-brand-teal">
                  Security &amp; Cryptography
                </Link>
              </li>
              <li>
                <Link href="/burn" className="transition hover:text-brand-teal">
                  One-Time Burn Share
                </Link>
              </li>
              <li>
                <Link href="/pricing" className="transition hover:text-brand-teal">
                  Workspace Pricing
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#96acd0]">
              Developers
            </div>
            <ul className="mt-3 space-y-3 text-[13px] text-[#bac9db]">
              <li>
                <Link href="/docs" className="transition hover:text-brand-teal">
                  CLI &amp; SDK Quickstart
                </Link>
              </li>
              <li>
                <Link href="/docs#mcp" className="transition hover:text-brand-teal">
                  MCP Agent Server
                </Link>
              </li>
              <li>
                <Link href="/login" className="transition hover:text-brand-teal">
                  Security Console
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#96acd0]">
              Legal &amp; Trust
            </div>
            <ul className="mt-3 space-y-3 text-[13px] text-[#bac9db]">
              <li>
                <Link href="/terms" className="transition hover:text-brand-teal">
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="transition hover:text-brand-teal">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link
                  href="/security#audit"
                  className="transition hover:text-brand-teal"
                >
                  SHA-256 Audit Spec
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.07] pt-6 font-mono text-[11px] text-[#96acd0]">
          <span>© {new Date().getFullYear()} AegisLease. All rights reserved.</span>
          <div className="flex items-center gap-4">
            <Link href="/docs#openapi" className="transition hover:text-neutral-300">
              OpenAPI 3.1
            </Link>
            <span>·</span>
            <Link href="/security" className="transition hover:text-neutral-300">
              AES-256-GCM Vault
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
