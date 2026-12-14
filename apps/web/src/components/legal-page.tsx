import React from "react";
import Link from "next/link";
import { Navbar } from "@/components/navbar";
import { SiteFooter } from "@/components/site-footer";
import { LEGAL } from "@/lib/legal";

export interface LegalSection {
  heading: string;
  body: React.ReactNode;
}

/** The shared layout of the terms, privacy, refund, subprocessor and contact pages. */
export function LegalPage({ title, intro, sections }: { title: string; intro?: React.ReactNode; sections: LegalSection[] }) {
  return (
    <div className="public-site policies min-h-screen bg-canvas">
      <Navbar />
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-16">
        <div className="font-mono text-[11px] uppercase tracking-wider text-neutral-400">
          Last updated {LEGAL.effectiveDate}
        </div>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-5xl">{title}</h1>
        {intro && <div className="mt-5 text-[15px] leading-7 text-neutral-300">{intro}</div>}
        <div className="mt-9 border-t border-line">
          {sections.map((s, i) => (
            <section key={s.heading} className="legal-section space-y-3 border-b border-line py-7 text-[15px] leading-7 text-neutral-400">
              <h2 className="text-lg font-semibold tracking-tight text-white">{i + 1}. {s.heading}</h2>
              {s.body}
            </section>
          ))}
        </div>
        <p className="mt-8 text-xs text-neutral-500">
          Related: <Link href="/terms" className="underline hover:text-white">Terms</Link> ·{" "}
          <Link href="/privacy" className="underline hover:text-white">Privacy</Link> ·{" "}
          <Link href="/refund" className="underline hover:text-white">Refunds</Link> ·{" "}
          <Link href="/subprocessors" className="underline hover:text-white">Subprocessors</Link> ·{" "}
          <Link href="/contact" className="underline hover:text-white">Contact</Link>
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}

/** An email address as a link. */
export function Mail({ to }: { to: string }) {
  return <a href={`mailto:${to}`} className="text-neutral-200 underline hover:text-white">{to}</a>;
}

export function List({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5">
      {items.map((item, i) => <li key={i}>{item}</li>)}
    </ul>
  );
}
