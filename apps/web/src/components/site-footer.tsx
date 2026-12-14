import React from "react";
import Link from "next/link";
import { AegisLogoMark } from "@/components/aegis-logos";
import { LEGAL } from "@/lib/legal";

export function SiteFooter() {
  return (
    <footer className="border-t border-white/8 bg-[#030304] py-12">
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
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#ababae]">
              Platform
            </div>
            <ul className="mt-3 space-y-3 text-[13px] text-[#c8c8cb]">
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
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#ababae]">
              Developers
            </div>
            <ul className="mt-3 space-y-3 text-[13px] text-[#c8c8cb]">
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
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#ababae]">
              Legal &amp; Trust
            </div>
            <ul className="mt-3 space-y-3 text-[13px] text-[#c8c8cb]">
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
                <Link href="/refund" className="transition hover:text-white">
                  Refunds &amp; Cancellation
                </Link>
              </li>
              <li>
                <Link href="/subprocessors" className="transition hover:text-white">
                  Subprocessors
                </Link>
              </li>
              <li>
                <Link href="/contact" className="transition hover:text-white">
                  Contact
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

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.07] pt-6 font-mono text-[11px] text-[#ababae]">
          <span>© {new Date().getFullYear()} {LEGAL.ownerName}, trading as AegisLease · <a href={`mailto:${LEGAL.supportEmail}`} className="transition hover:text-neutral-300">{LEGAL.supportEmail}</a></span>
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
