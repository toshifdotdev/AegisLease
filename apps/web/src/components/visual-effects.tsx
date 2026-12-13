"use client";

import React, { useRef } from "react";

/** A local highlight follows the pointer without rerendering the card. */
export function SpotlightCard({
  children,
  className = "",
  glowColor = "rgba(255, 255, 255, .06)",
}: {
  children: React.ReactNode;
  className?: string;
  glowColor?: string;
}) {
  const light = useRef<HTMLDivElement>(null);

  const handleMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!light.current) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    light.current.style.setProperty("--spot-x", `${event.clientX - bounds.left}px`);
    light.current.style.setProperty("--spot-y", `${event.clientY - bounds.top}px`);
  };

  return (
    <div onMouseMove={handleMove} className={`group/spotlight relative overflow-hidden ${className}`}>
      <div
        ref={light}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 motion-safe:transition-opacity motion-safe:group-hover/spotlight:opacity-100"
        style={{ background: `radial-gradient(240px circle at var(--spot-x, 50%) var(--spot-y, 0), ${glowColor}, transparent)` }}
      />
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}
