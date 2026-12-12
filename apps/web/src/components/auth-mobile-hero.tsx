"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AegisLogoMark } from "@/components/aegis-logos";

// Sample grants for the illustration only; nothing here talks to the API.
const DEMO = [
  { role: "lease_c2d8f1", who: "agent:support-triage", scope: "Read only", ttl: 18 },
  { role: "lease_7f3a2c", who: "ci:deploy-api", scope: "Read only", ttl: 14 },
  { role: "lease_b91e04", who: "clara@kestrel", scope: "Read & write", ttl: 16 },
];
const CONFIRM_MS = 1600;

/**
 * Phone-sized stand-in for the desktop sign-in panel: a brand glow taken from
 * the Minute Key colors and one live-looking lease that counts down, ends and
 * is confirmed revoked. It's what the product does, shown in five seconds.
 * CSS and a 1 s timer only (no WebGL), and still when motion is reduced.
 */
export function AuthMobileHero({ title, emphasis, rest }: { title: string; emphasis: string; rest: string }) {
  const [i, setI] = useState(0);
  const [left, setLeft] = useState(DEMO[0].ttl);
  const [phase, setPhase] = useState<"live" | "revoked">("live");
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    if (reduced) return;
    if (phase === "revoked") {
      const t = setTimeout(() => {
        const next = (i + 1) % DEMO.length;
        setI(next); setLeft(DEMO[next].ttl); setPhase("live");
      }, CONFIRM_MS);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => (left <= 1 ? setPhase("revoked") : setLeft(left - 1)), 1000);
    return () => clearTimeout(t);
  }, [left, phase, i, reduced]);

  const d = DEMO[i];
  const pct = phase === "revoked" ? 0 : (left / d.ttl) * 100;
  const soon = left <= 5;

  return (
    <div className="auth-hero relative -mx-4 mb-6 overflow-hidden px-4 pb-6 pt-2 sm:-mx-8 sm:px-8 lg:hidden">
      <div className="auth-hero-glow pointer-events-none absolute inset-0" aria-hidden />
      <div className="architectural-grid pointer-events-none absolute inset-0 opacity-70" aria-hidden />

      <Link href="/" className="relative inline-flex items-center gap-2.5">
        <span className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-white/[0.04] backdrop-blur-sm">
          <AegisLogoMark className="h-4 w-4" />
        </span>
        <span className="text-sm font-semibold text-white">AegisLease</span>
      </Link>

      <h2 className="relative mt-6 text-[26px] font-semibold leading-[1.15] tracking-tight text-white">
        {title} <span className="font-display-serif font-normal italic">{emphasis}</span> {rest}
      </h2>

      <div className="relative mt-5 rounded-xl border border-white/10 bg-black/40 p-3 backdrop-blur-md" role="img"
        aria-label="Illustration: a database login that counts down, ends on its own, and is confirmed revoked">
        <div className="flex items-center gap-2 font-mono text-[11px]">
          <span className={`h-1.5 w-1.5 rounded-full ${phase === "revoked" ? "bg-[#3ddc97]" : soon ? "auth-hero-pulse bg-[#faac47]" : "bg-[#39e2d7]"}`} />
          <span className="text-white">{d.role}</span>
          <span className="truncate text-neutral-500">{d.who}</span>
          <span className="ml-auto shrink-0 rounded border border-white/10 px-1.5 text-neutral-400">{d.scope}</span>
        </div>
        <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/[0.07]">
          <div className={`h-full rounded-full transition-[width] duration-1000 ease-linear ${soon || phase === "revoked" ? "bg-[#faac47]" : "auth-hero-bar"}`} style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-2 flex items-center justify-between font-mono text-[11px] tabular-nums">
          {phase === "revoked" ? (
            <span className="truncate text-[#3ddc97]">Ended · the database confirmed it's gone</span>
          ) : (
            <>
              <span className={soon ? "text-[#faac47]" : "text-neutral-400"}>0:{String(left).padStart(2, "0")} left</span>
              <span className="text-neutral-600">payments-prod-replica</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
