"use client";

import { useEffect, useRef } from "react";

/** A decorative, non-interactive light confined to its parent section. */
export function PointerLight() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const glow = ref.current;
    const region = glow?.parentElement;
    if (!glow || !region) return;
    const enabled = matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
    const hide = () => { glow.style.opacity = "0"; };
    const move = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return hide();
      const rect = region.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      glow.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      // Reveal a stationary pattern as the light passes over it.
      glow.style.setProperty("--grid-x", `${-x}px`);
      glow.style.setProperty("--grid-y", `${-y}px`);
      glow.style.opacity = "1";
    };
    const sync = () => {
      hide();
      if (enabled.matches) region.addEventListener("pointermove", move);
      else region.removeEventListener("pointermove", move);
    };
    sync();
    enabled.addEventListener("change", sync);
    region.addEventListener("pointerleave", hide);
    window.addEventListener("blur", hide);
    window.addEventListener("scroll", hide, { passive: true });
    return () => {
      enabled.removeEventListener("change", sync);
      region.removeEventListener("pointermove", move);
      region.removeEventListener("pointerleave", hide);
      window.removeEventListener("blur", hide);
      window.removeEventListener("scroll", hide);
    };
  }, []);
  return <div className="pointer-light" aria-hidden="true" ref={ref} />;
}
