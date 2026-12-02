"use client";

import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

/**
 * Slot-reel vertical spring animation for plan prices ($0, $19, $59, $199).
 * Each character rolls smoothly when toggling Annual <-> Monthly.
 */
export function AnimatedPrice({
  value,
  prefix = "$",
  className = "",
}: {
  value: number;
  prefix?: string;
  className?: string;
}) {
  const formatted = `${prefix}${value.toLocaleString()}`;
  const chars = formatted.split("");

  return (
    <span
      className={`inline-flex items-baseline overflow-hidden tabular-nums ${className}`}
      aria-label={formatted}
    >
      {chars.map((ch, idx) => (
        <span
          key={`slot-${idx}`}
          className="relative inline-block overflow-hidden"
        >
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={`${idx}-${ch}-${value}`}
              initial={{ y: "75%", opacity: 0, filter: "blur(3px)" }}
              animate={{ y: "0%", opacity: 1, filter: "blur(0px)" }}
              exit={{ y: "-75%", opacity: 0, filter: "blur(3px)" }}
              transition={{
                type: "spring",
                stiffness: 420,
                damping: 32,
                mass: 0.7,
              }}
              className="inline-block"
            >
              {ch}
            </motion.span>
          </AnimatePresence>
        </span>
      ))}
    </span>
  );
}

/**
 * Smoothly interpolated integer counter for interactive sliders & TCO savings.
 */
export function SmoothCounter({
  value,
  prefix = "$",
  suffix = "",
  className = "",
}: {
  value: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}) {
  const [display, setDisplay] = useState(value);
  const currentRef = useRef(value);

  useEffect(() => {
    let raf = 0;
    const startVal = currentRef.current;
    const targetVal = value;
    if (startVal === targetVal) return;

    const duration = 280;
    const startTime = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(startVal + (targetVal - startVal) * eased);
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        raf = requestAnimationFrame(step);
      }
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return (
    <span className={`tabular-nums ${className}`}>
      {prefix}
      {display.toLocaleString()}
      {suffix}
    </span>
  );
}
