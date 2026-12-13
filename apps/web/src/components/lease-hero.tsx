"use client";

import Link from "next/link";
import { ArrowRight, KeyRound, Terminal } from "lucide-react";
import { MinuteKey } from "./minute-key";

function LeaseDial() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 600" fill="none" aria-hidden="true" className="clock-face">
     <defs>
       <linearGradient id="ribbon-fade">
         <stop offset=".15" stopColor="#efe9da" stopOpacity=".24" />
         <stop offset=".42" stopColor="#efe9da" stopOpacity="0" />
         <stop offset=".58" stopColor="#efe9da" stopOpacity="0" />
         <stop offset=".85" stopColor="#efe9da" stopOpacity=".24" />
       </linearGradient>
       <linearGradient id="lease-rim" x2="0" y2="1">
        <stop stopColor="#fff" stopOpacity=".82"/><stop offset=".58" stopColor="#fff" stopOpacity=".22"/><stop offset="1" stopColor="#fff" stopOpacity="0"/>
       </linearGradient>
       <mask id="lease-upper"><path fill="url(#lease-rim)" d="M0 0H1200V600H0z"/></mask>
       <path id="lease-ticks" d="M0.0 -510.0l0.0 22.0 M17.8 -509.7l-0.2 7.0 M35.6 -508.8l-0.5 7.0 M53.3 -507.2l-0.7 7.0 M71.0 -505.0l-1.0 6.9 M88.6 -502.3l-2.3 12.8 M106.0 -498.9l-1.5 6.8 M123.4 -494.9l-1.7 6.8 M140.6 -490.2l-1.9 6.7 M157.6 -485.0l-2.2 6.7"/>
     </defs>
     <g stroke="url(#ribbon-fade)" strokeWidth=".8">
       {Array.from({ length: 18 }, (_, i) => (
         <path key={i} d={`M140 ${470 + i * 8} C350 ${170 - i * 7} 795 ${620 + i * 9} 1060 ${210 - i * 7}`} />
       ))}
     </g>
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

// The moving light is a separate layer. The key and its inset stay fixed.
function DialLights() {
  return (
    <svg viewBox="0 0 560 458" fill="none" className="dial-lights" aria-hidden="true">
      <defs>
        <linearGradient id="rim-light">
          <stop stopColor="#fff1d8" stopOpacity="0" />
          <stop offset="1" stopColor="#ffeed5" />
        </linearGradient>
      </defs>
      <g transform="translate(280 218)">
        <g className="outer-light">
          <path d="M-140-145A203 203 0 0 1 0-203" stroke="url(#rim-light)" strokeWidth="1.2" strokeDasharray="1.4 5.6" />
          <circle cy="-203" r="6" fill="#ffe8cd" opacity=".12" />
          <circle cy="-203" r="2.3" fill="#ffedd3" />
        </g>
        <path className="elapsed" d="M0-161A161 161 0 0 1 161 0" pathLength="1" stroke="#fff4de" strokeWidth="3" />
        <g className="dial-hand">
          <path d="M0-134V-185" stroke="#fbf4e7" strokeWidth="1.5" />
          <circle cy="-161" r="10" fill="#ffebc8" opacity=".18" />
          <circle cy="-161" r="4" fill="#fffce9" />
        </g>
        <path className="signal" d="M-256-108h45l20 20h54" />
        <path className="signal revoked" d="M-116 115h-83l-19 19h-38" />
        <path className="signal recorded" d="M130 97h59l22 22h44" />
      </g>
    </svg>
  );
}

export function LeaseHero({ loggedIn }: { loggedIn: boolean }) {
  return (
    <div className="lease-hero">
      <LeaseDial />
      <div className="lease-instrument" aria-hidden="true">
        <MinuteKey />
        <DialLights />
      </div>
      <div className="relative z-10">
        <Link href="/security" className="lease-kicker">
          <KeyRound size={15} aria-hidden /> Access security <ArrowRight size={13} aria-hidden />
        </Link>
        <h1>
          Secrets that{" "}<br /><em>evaporate</em> when{" "}<br />the clock hits zero.
        </h1>
        <p>
          Give people, CI jobs and AI agents temporary PostgreSQL credentials.
          Set a time limit, revoke access early and keep a signed receipt.
        </p>
        <div className="lease-actions flex flex-wrap items-center gap-3">
          <Link href={loggedIn ? "/dashboard" : "/register"} className="lease-start">
            {loggedIn ? "Open console" : "Start free"} <ArrowRight size={16} aria-hidden />
          </Link>
          <a href="#sandbox" className="lease-try"><Terminal size={16} aria-hidden /> Try live SQL</a>
        </div>
        <div className="lease-links mt-5 flex gap-5 text-[13px] font-medium text-[#b4b4bb]">
          <Link className="hover:text-white" href="/docs">Read the docs →</Link>
          <Link className="hover:text-white" href="/pricing">See pricing →</Link>
        </div>
      </div>
    </div>
  );
}
