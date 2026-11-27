"use client";

import React, { createContext, useContext, useEffect, useState } from "react";

export type DesignVariant = "monochrome" | "blueprint" | "editorial" | "bento";

interface DesignContextValue {
  design: DesignVariant;
  setDesign: (variant: DesignVariant) => void;
}

const DesignContext = createContext<DesignContextValue>({
  design: "monochrome",
  setDesign: () => undefined,
});

export function useDesign() {
  return useContext(DesignContext);
}

const DIRECTIONS: Array<{
  id: DesignVariant;
  key: string;
  label: string;
  refStudio: string;
  dot: string;
}> = [
  {
    id: "monochrome",
    key: "1",
    label: "Monochrome Noir",
    refStudio: "Resend / Cursor",
    dot: "#ffffff",
  },
  {
    id: "blueprint",
    key: "2",
    label: "Industrial Blueprint",
    refStudio: "Oxide / Teenage Eng",
    dot: "#ff3b00",
  },
  {
    id: "editorial",
    key: "3",
    label: "Editorial Press",
    refStudio: "Anthropic / Ramp",
    dot: "#1b4332",
  },
  {
    id: "bento",
    key: "4",
    label: "Kinetic Bento",
    refStudio: "Clerk / Fey",
    dot: "#f59e0b",
  },
];

export function DesignProvider({ children }: { children: React.ReactNode }) {
  const [design, setDesignState] = useState<DesignVariant>("monochrome");
  const [collapsed, setCollapsed] = useState(false);

  const applyDesign = (variant: DesignVariant) => {
    setDesignState(variant);
    document.documentElement.setAttribute("data-design", variant);
    window.localStorage.setItem("aegis_design_v2", variant);
  };

  useEffect(() => {
    const saved = window.localStorage.getItem(
      "aegis_design_v2"
    ) as DesignVariant | null;
    if (
      saved &&
      ["monochrome", "blueprint", "editorial", "bento"].includes(saved)
    ) {
      setDesignState(saved);
      document.documentElement.setAttribute("data-design", saved);
    } else {
      document.documentElement.setAttribute("data-design", "monochrome");
    }
  }, []);

  // Keyboard shortcuts 1 / 2 / 3 / 4 when not typing inside inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const found = DIRECTIONS.find((d) => d.key === e.key);
      if (found) applyDesign(found.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <DesignContext.Provider value={{ design, setDesign: applyDesign }}>
      {children}

      {/* Sleek Bottom Dock Switcher (Press 1, 2, 3, 4 or click) */}
      <div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2">
        {collapsed ? (
          <button
            onClick={() => setCollapsed(false)}
            className="flex items-center gap-2 rounded-full border border-neutral-700 bg-neutral-950/90 px-4 py-1.5 font-mono text-[11px] text-neutral-200 shadow-2xl backdrop-blur-md transition hover:border-neutral-400"
          >
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            <span>STUDIO DIRECTION: {design.toUpperCase()}</span>
            <span className="text-neutral-500">[expand]</span>
          </button>
        ) : (
          <div className="flex items-center gap-1 rounded-full border border-neutral-800 bg-neutral-950/95 p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.65)] backdrop-blur-xl">
            {DIRECTIONS.map((dir) => {
              const active = design === dir.id;
              return (
                <button
                  key={dir.id}
                  onClick={() => applyDesign(dir.id)}
                  className={`group flex items-center gap-2 rounded-full px-3.5 py-1.5 text-left transition ${
                    active
                      ? "bg-white text-neutral-950 shadow-sm"
                      : "text-neutral-400 hover:bg-neutral-900 hover:text-neutral-100"
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full border border-black/20"
                    style={{ backgroundColor: dir.dot }}
                  />
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold leading-none">
                      <span>{dir.label}</span>
                      <kbd
                        className={`rounded px-1 py-0.5 font-mono text-[9px] ${
                          active
                            ? "bg-neutral-200 text-neutral-700"
                            : "bg-neutral-800 text-neutral-400"
                        }`}
                      >
                        {dir.key}
                      </kbd>
                    </div>
                    <div
                      className={`mt-0.5 hidden text-[10px] leading-none sm:block ${
                        active ? "text-neutral-600" : "text-neutral-500"
                      }`}
                    >
                      {dir.refStudio}
                    </div>
                  </div>
                </button>
              );
            })}
            <button
              onClick={() => setCollapsed(true)}
              className="ml-1 rounded-full px-2.5 py-1.5 font-mono text-[10px] text-neutral-500 hover:bg-neutral-900 hover:text-neutral-300"
              title="Minimize dock"
            >
              hide
            </button>
          </div>
        )}
      </div>
    </DesignContext.Provider>
  );
}
