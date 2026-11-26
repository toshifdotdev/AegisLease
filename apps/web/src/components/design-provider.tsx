"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { Palette, Check, Minimize2 } from "lucide-react";

export type DesignVariant = "obsidian" | "swiss" | "bastion";

interface DesignContextValue {
  design: DesignVariant;
  setDesign: (variant: DesignVariant) => void;
}

const DesignContext = createContext<DesignContextValue>({
  design: "obsidian",
  setDesign: () => undefined,
});

export function useDesign() {
  return useContext(DesignContext);
}

const DESIGN_OPTIONS: Array<{
  id: DesignVariant;
  title: string;
  subtitle: string;
  swatch: string;
}> = [
  {
    id: "obsidian",
    title: "1. Obsidian Terminal",
    subtitle: "Carbon matte, sharp hairlines & emerald status",
    swatch: "#10b981",
  },
  {
    id: "swiss",
    title: "2. Swiss Paper & Ink",
    subtitle: "Crisp daylight alabaster & stark ink typography",
    swatch: "#111318",
  },
  {
    id: "bastion",
    title: "3. Cobalt Bastion",
    subtitle: "Deep cyber-slate command deck & sky accents",
    swatch: "#38bdf8",
  },
];

export function DesignProvider({ children }: { children: React.ReactNode }) {
  const [design, setDesignState] = useState<DesignVariant>("obsidian");
  const [minimized, setMinimized] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem(
      "aegis_design_variant"
    ) as DesignVariant | null;
    if (saved && ["obsidian", "swiss", "bastion"].includes(saved)) {
      setDesignState(saved);
      document.documentElement.setAttribute("data-design", saved);
    } else {
      document.documentElement.setAttribute("data-design", "obsidian");
    }
  }, []);

  const setDesign = (variant: DesignVariant) => {
    setDesignState(variant);
    document.documentElement.setAttribute("data-design", variant);
    window.localStorage.setItem("aegis_design_variant", variant);
  };

  return (
    <DesignContext.Provider value={{ design, setDesign }}>
      {children}

      {/* Floating Design Studio Switcher so you can review all 3 designs live */}
      <div className="fixed bottom-4 right-4 z-50">
        {minimized ? (
          <button
            onClick={() => setMinimized(false)}
            className="flex items-center gap-2 rounded-full border border-lineStrong bg-surface px-3.5 py-2 text-xs font-medium text-ink shadow-xl transition hover:border-accent"
            title="Switch UI Design Theme"
          >
            <Palette className="h-3.5 w-3.5 text-accent" />
            <span>Design: {design.toUpperCase()}</span>
          </button>
        ) : (
          <div className="w-72 rounded-card border border-lineStrong bg-surface p-3 shadow-2xl">
            <div className="mb-2 flex items-center justify-between border-b border-line pb-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-ink">
                <Palette className="h-3.5 w-3.5 text-accent" />
                <span>UI DESIGN REVIEW SWITCHER</span>
              </div>
              <button
                onClick={() => setMinimized(true)}
                className="rounded p-1 text-inkMuted hover:bg-elevated hover:text-ink"
                title="Minimize"
              >
                <Minimize2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-1.5">
              {DESIGN_OPTIONS.map((opt) => {
                const active = design === opt.id;
                return (
                  <button
                    key={opt.id}
                    onClick={() => setDesign(opt.id)}
                    className={`flex w-full items-start gap-2.5 rounded-btn border p-2 text-left transition ${
                      active
                        ? "border-accent bg-accentSoft"
                        : "border-transparent hover:border-line hover:bg-elevated"
                    }`}
                  >
                    <span
                      className="mt-1 h-3 w-3 shrink-0 rounded-full border border-white/20"
                      style={{ backgroundColor: opt.swatch }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between text-xs font-semibold text-ink">
                        <span>{opt.title}</span>
                        {active && <Check className="h-3.5 w-3.5 text-accent" />}
                      </div>
                      <p className="mt-0.5 text-[11px] leading-tight text-inkMuted">
                        {opt.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </DesignContext.Provider>
  );
}
