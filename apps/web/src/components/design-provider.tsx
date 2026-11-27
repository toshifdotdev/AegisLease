"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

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

const VALID_DESIGNS: DesignVariant[] = [
  "monochrome",
  "blueprint",
  "editorial",
  "bento",
];

const KEY_TO_DESIGN: Record<string, DesignVariant> = {
  "1": "monochrome",
  "2": "blueprint",
  "3": "editorial",
  "4": "bento",
};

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

function resolveRequestedDesign(): DesignVariant | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get("theme")?.toLowerCase() ?? null;
  if (fromQuery) {
    if (KEY_TO_DESIGN[fromQuery]) return KEY_TO_DESIGN[fromQuery]!;
    if (VALID_DESIGNS.includes(fromQuery as DesignVariant)) {
      return fromQuery as DesignVariant;
    }
  }
  try {
    const saved = window.localStorage.getItem("aegis_design_v2");
    if (saved && VALID_DESIGNS.includes(saved as DesignVariant)) {
      return saved as DesignVariant;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function DesignProvider({ children }: { children: React.ReactNode }) {
  const [design, setDesignState] = useState<DesignVariant>("monochrome");
  const [collapsed, setCollapsed] = useState(false);

  const applyDesign = useCallback((variant: DesignVariant) => {
    setDesignState(variant);
    document.documentElement.setAttribute("data-design", variant);
    try {
      window.localStorage.setItem("aegis_design_v2", variant);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    const initial = resolveRequestedDesign() ?? "monochrome";
    setDesignState(initial);
    document.documentElement.setAttribute("data-design", initial);
  }, []);

  // Keyboard shortcuts 1 / 2 / 3 / 4 when not typing inside inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      const mapped = KEY_TO_DESIGN[e.key];
      if (mapped) applyDesign(mapped);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applyDesign]);

  return (
    <DesignContext.Provider value={{ design, setDesign: applyDesign }}>
      {children}

      {/* Sleek Bottom Dock Switcher (Press 1, 2, 3, 4 or click) */}
      <div className="pointer-events-auto fixed bottom-4 left-1/2 z-[9999] max-w-[96vw] -translate-x-1/2">
        {collapsed ? (
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="flex items-center gap-2 rounded-full border border-neutral-700 bg-neutral-950/90 px-4 py-1.5 font-mono text-[11px] text-neutral-200 shadow-2xl backdrop-blur-md transition hover:border-neutral-400"
          >
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            <span>STUDIO DIRECTION: {design.toUpperCase()}</span>
            <span className="text-neutral-500">[expand]</span>
          </button>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-1 rounded-2xl border border-neutral-800 bg-neutral-950/95 p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.65)] backdrop-blur-xl sm:flex-nowrap sm:rounded-full">
            {DIRECTIONS.map((dir) => {
              const active = design === dir.id;
              return (
                <button
                  key={dir.id}
                  type="button"
                  data-theme-btn={dir.key}
                  onClick={() => applyDesign(dir.id)}
                  className={`group flex cursor-pointer items-center gap-2 rounded-full px-3.5 py-1.5 text-left transition ${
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
                    <div className="flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold leading-none">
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
                      className={`mt-0.5 hidden whitespace-nowrap text-[10px] leading-none md:block ${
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
              type="button"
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
