"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { ArrowRight, Terminal } from "lucide-react";
import { MinuteKey } from "./minute-key";
import { paintVapor } from "./vapor";

function LeaseDial() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 600" fill="none" aria-hidden="true" className="clock-face">
     <defs>
       <linearGradient id="lease-rim" x2="0" y2="1">
        <stop stopColor="#fff" stopOpacity=".82"/><stop offset=".58" stopColor="#fff" stopOpacity=".22"/><stop offset="1" stopColor="#fff" stopOpacity="0"/>
       </linearGradient>
       <mask id="lease-upper"><path fill="url(#lease-rim)" d="M0 0H1200V600H0z"/></mask>
       <path id="lease-ticks" d="M0.0 -510.0l0.0 22.0 M17.8 -509.7l-0.2 7.0 M35.6 -508.8l-0.5 7.0 M53.3 -507.2l-0.7 7.0 M71.0 -505.0l-1.0 6.9 M88.6 -502.3l-2.3 12.8 M106.0 -498.9l-1.5 6.8 M123.4 -494.9l-1.7 6.8 M140.6 -490.2l-1.9 6.7 M157.6 -485.0l-2.2 6.7"/>
     </defs>
     <g mask="url(#lease-upper)">
      <g transform="translate(600 560)" stroke="#f7f5ee">
       <circle r="526" opacity=".24"/><circle r="478" opacity=".22"/><circle r="550" strokeDasharray="1 9" opacity=".45"/>
       <g opacity=".63">
           {Array.from({ length: 10 }, (_, i) => (
             <use key={i} href="#lease-ticks" transform={`rotate(${i * 20 - 100})`} />
           ))}
         </g>
       <path d="M0-538v22" strokeWidth="1.4"/><circle r="4" cy="-526" fill="#111"/>
       <path d="M-455.54-263A526 526 0 0 1-263-455.54" strokeWidth="1.5" opacity=".65" className="elapsed" pathLength="1"/>
       <circle cx="-455.54" cy="-263" r="4" fill="#161616"/><circle cx="-263" cy="-455.54" r="3" fill="#eee6d3"/>
       <g className="moving-light" opacity="0"><circle cy="-526" r="12" fill="#ffe4b7" opacity=".16" stroke="none"/><circle cy="-526" r="4" fill="#fff5e2"/></g>
      </g>
     </g>
    </svg>
  );
}

export function LeaseHero({ loggedIn }: { loggedIn: boolean }) {
  const hero = useRef<HTMLDivElement>(null);
  const ribbons = useRef<HTMLCanvasElement>(null);
  const word = useRef<HTMLElement>(null);
  const dust = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (hero.current && ribbons.current && word.current && dust.current) {
      return paintVapor(hero.current, ribbons.current, word.current, dust.current);
    }
  }, []);

  return (
    <div className="lease-hero" ref={hero}>
      <canvas className="ribbons" aria-hidden="true" ref={ribbons} />
      <LeaseDial />
      <div className="lease-instrument" aria-hidden="true">
        <MinuteKey translucent />
      </div>
      <div className="relative z-10">
        <Link href="/security" className="lease-kicker">Access security</Link>
        <h1>
          Secrets that{" "}<em ref={word}>evaporate<canvas aria-hidden="true" ref={dust} /></em>{" "}
          <br className="desktop-break" />when{" "}
          <span className="clock-line">the clock hits zero.</span>
        </h1>
        <p>
          Give people, CI jobs and AI agents temporary PostgreSQL credentials.
          Set a time limit, revoke access early and keep a signed receipt.
        </p>
        <div className="lease-actions flex flex-wrap items-center justify-center gap-3">
          <Link href={loggedIn ? "/dashboard" : "/register"} className="lease-start">
            {loggedIn ? "Open console" : "Start free"} <ArrowRight size={16} aria-hidden />
          </Link>
          <a href="#sandbox" className="lease-try"><Terminal size={16} aria-hidden /> Try live SQL</a>
        </div>
        <div className="mt-5 flex justify-center gap-5 text-xs font-medium text-[#b4b4bb]">
          <Link className="hover:text-white" href="/docs">Read the docs →</Link>
          <Link className="hover:text-white" href="/pricing">See pricing →</Link>
        </div>
      </div>
    </div>
  );
}
