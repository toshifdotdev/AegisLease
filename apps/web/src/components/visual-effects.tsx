"use client";

import React, { useEffect, useRef, useState } from "react";

/**
 * Volumetric diagonal light-cone & drifting dust-mote canvas shader
 * used in Direction 1 (Monochrome Noir — Resend/Raycast aesthetic).
 */
export function NoirBeamCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId = 0;
    let width = (canvas.width = canvas.offsetWidth);
    let height = (canvas.height = canvas.offsetHeight);

    const particles = Array.from({ length: 42 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: Math.random() * 1.4 + 0.3,
      vx: (Math.random() - 0.5) * 0.18,
      vy: -Math.random() * 0.25 - 0.05,
      alpha: Math.random() * 0.45 + 0.1,
    }));

    const onResize = () => {
      if (!canvas) return;
      width = canvas.width = canvas.offsetWidth;
      height = canvas.height = canvas.offsetHeight;
    };
    window.addEventListener("resize", onResize);

    let tick = 0;
    const render = () => {
      tick += 0.008;
      ctx.clearRect(0, 0, width, height);

      // Subtle breathing top-center volumetric cone
      const cx = width * 0.5 + Math.sin(tick) * 40;
      const grad = ctx.createRadialGradient(
        cx,
        -height * 0.15,
        10,
        cx,
        height * 0.35,
        Math.max(width * 0.65, 520)
      );
      grad.addColorStop(0, "rgba(255, 255, 255, 0.13)");
      grad.addColorStop(0.38, "rgba(220, 225, 235, 0.045)");
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");

      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Drifting silver dust motes
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        if (p.y < 0) {
          p.y = height;
          p.x = Math.random() * width;
        }
        if (p.x < 0) p.x = width;
        if (p.x > width) p.x = 0;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${p.alpha})`;
        ctx.fill();
      }

      animId = requestAnimationFrame(render);
    };

    render();
    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}

/**
 * Interactive cursor-tracking spotlight card (Clerk / Linear / HeroUI v3 craft)
 */
export function SpotlightCard({
  children,
  className = "",
  glowColor = "rgba(245, 158, 11, 0.16)",
}: {
  children: React.ReactNode;
  className?: string;
  glowColor?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ x: 0, y: 0, opacity: 0 });

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    setPos({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      opacity: 1,
    });
  };

  return (
    <div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={() => setPos((p) => ({ ...p, opacity: 0 }))}
      className={`relative overflow-hidden ${className}`}
    >
      <div
        className="pointer-events-none absolute -inset-px transition-opacity duration-300"
        style={{
          opacity: pos.opacity,
          background: `radial-gradient(420px circle at ${pos.x}px ${pos.y}px, ${glowColor}, transparent 45%)`,
        }}
      />
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}

/**
 * Live cryptographic DEK/KEK envelope hex schematic widget
 */
export function EnvelopeCipherSchematic({ compact = false }: { compact?: boolean }) {
  const [frame, setFrame] = useState(0);

  const SAMPLES = [
    {
      dek: "9f4c82a1e07b3d19...6c21",
      iv: "7a09c4118b2e903d4f1102aa",
      tag: "e391b04c8f2219a0d47e1155cc0981fd",
      cipher: "U2FsdGVkX1+9kPqR7xL0mZ8vW2nQ4jH...",
      role: "lease_9f2a81c04b12",
      ttl: "29m 58s",
    },
    {
      dek: "3e18d054b92a7f61...0a88",
      iv: "19f402e7c83a5510b29e74cc",
      tag: "88c24f190ae731b56d0294fa77e120bc",
      cipher: "K9mVtR2xP8nL4qW1zY7cB5vN3mQ9xT2...",
      role: "lease_4c10e77a93d1",
      ttl: "14m 22s",
    },
    {
      dek: "c710a94f28e36b55...91df",
      iv: "5d82b109a47c3e66f01829de",
      tag: "41a9e07c3b5288d1f60492cb18a73e90",
      cipher: "X7pL2mQ9vR4kT8wZ1nC6bY3jF5hG0sD...",
      role: "lease_7b31d90f52e8",
      ttl: "44s",
    },
  ];

  useEffect(() => {
    const id = setInterval(() => {
      setFrame((f) => (f + 1) % SAMPLES.length);
    }, 2600);
    return () => clearInterval(id);
  }, [SAMPLES.length]);

  const cur = SAMPLES[frame]!;

  return (
    <div className="font-mono text-[11px] leading-relaxed">
      <div className="flex items-center justify-between border-b border-line pb-2 text-[10px] uppercase tracking-widest text-inkMuted">
        <span>ENVELOPE // AES-256-GCM</span>
        <span>KEK_VER: 02</span>
      </div>
      <div className={`space-y-2 ${compact ? "pt-2.5" : "pt-3.5"}`}>
        <div className="flex items-center justify-between gap-4">
          <span className="text-inkMuted">EPHEMERAL_DEK</span>
          <span className="truncate text-ink">{cur.dek}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-inkMuted">NONCE_IV_96B</span>
          <span className="truncate text-inkMuted">{cur.iv}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-inkMuted">GCM_AUTH_TAG</span>
          <span className="truncate text-accent">{cur.tag.slice(0, 22)}...</span>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-line pt-2">
          <span className="text-inkMuted">PG_ROLE_LEASE</span>
          <span className="font-semibold text-ink">
            {cur.role} ({cur.ttl})
          </span>
        </div>
      </div>
    </div>
  );
}
