"use client";

import Link from "next/link";
import { MinuteKey } from "@/components/minute-key";
import { useEffect, useState, type PointerEvent } from "react";
import { AegisLogoMark } from "@/components/aegis-logos";

// Sample grants for the illustration only; nothing here talks to the API.
const DEMO = [
  { role: "lease_c2d8f1", who: "agent:support-triage", scope: "Read only", ttl: 18 },
  { role: "lease_7f3a2c", who: "ci:deploy-api", scope: "Read only", ttl: 14 },
  { role: "lease_b91e04", who: "clara@kestrel", scope: "Read & write", ttl: 16 },
];
const CONFIRM_MS = 1600;

// Move light across the illustration without rerendering the lease or observing the form.
function followLight(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType !== "mouse" || window.innerWidth < 1024) return;
  const panel = event.currentTarget;
  const bounds = panel.getBoundingClientRect();
  const x = event.clientX - bounds.left;
  panel.style.setProperty("--light-x", `${x}px`);
  panel.style.setProperty("--light-y", `${event.clientY - bounds.top}px`);
  // Sweep the clipped reflection across the key in its own SVG coordinates.
  panel.style.setProperty("--glint-x", `${(x / bounds.width) * 120 - 20}px`);
  panel.dataset.lit = "";
}

/** Keep a sample lease beside the form and a compact brand row on phones. */
export function AuthPanel() {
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
    <div
      className="auth-panel flex flex-col px-5 pt-5 sm:px-10 lg:col-span-5 lg:justify-between lg:py-10"
      onPointerMove={reduced ? undefined : followLight}
      onPointerLeave={event => { delete event.currentTarget.dataset.lit; }}
    >

      <Link href="/" className="relative inline-flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-md border border-white/15 bg-white/[0.04] backdrop-blur-sm">
          <AegisLogoMark className="h-6 w-6" />
        </span>
        <span className="text-base font-semibold text-white">AegisLease</span>
      </Link>

      <div className="mx-auto hidden w-full max-w-md lg:block">
        <div className="auth-art" aria-hidden="true"><MinuteKey /></div>
        <p className="mb-3 font-mono text-[11px] uppercase tracking-[.12em] text-[#b3b3b6]">Example lease</p>
        <div className="rounded-xl border border-[#343438] bg-[#0c0c0e] p-4" role="img"
        aria-label="Illustration: a database login that counts down, ends on its own, and is confirmed revoked">
          <div className="flex items-center gap-2 font-mono text-[11px]">
            <span className={`h-1.5 w-1.5 rounded-full ${phase === "revoked" ? "bg-[#3ddc97]" : soon ? "auth-hero-pulse bg-[#faac47]" : "bg-[#39e2d7]"}`} />
            <span className="text-white">{d.role}</span>
            <span className="truncate text-[#b0b0b3]">{d.who}</span>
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
                <span className="text-[#b0b0b3]">payments-prod-replica</span>
              </>
            )}
          </div>
        </div>
      </div>
      <p className="hidden text-[13px] text-[#bbbbbe] lg:block">Temporary credentials for people, services and agents.</p>
    </div>
  );
}
