"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, Plus } from "lucide-react";

export interface NoirSelectOption {
  value: string;
  label: string;
  badge?: string;
  sublabel?: string;
}

interface NoirSelectProps {
  value: string;
  onChange: (nextValue: string) => void;
  options: NoirSelectOption[];
  placeholder?: string;
  className?: string;
  mono?: boolean;
  size?: "sm" | "md";
  ariaLabel?: string;
  footerAction?: {
    label: string;
    onClick: () => void;
  };
}

/**
 * Portal-rendered Monochrome Noir Dropdown Menu.
 * Eliminates native OS `<select>` black-on-black popup bugs on Windows/Webview
 * and never clips inside scrollable sidebars or modals.
 */
export function NoirSelect({
  value,
  onChange,
  options,
  placeholder = "Select option...",
  className = "",
  mono = false,
  size = "md",
  ariaLabel,
  footerAction,
}: NoirSelectProps) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
  }>({ top: 0, left: 0, width: 220, openUpward: false });

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  useEffect(() => {
    setMounted(true);
  }, []);

  const updatePosition = () => {
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const estimatedHeight = Math.min(280, options.length * 38 + (footerAction ? 44 : 12));
    const openUpward = spaceBelow < estimatedHeight && rect.top > estimatedHeight;
    setCoords({
      top: openUpward ? rect.top - 6 : rect.bottom + 6,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 200) - 8)),
      width: Math.max(rect.width, 190),
      openUpward,
    });
  };

  const toggleOpen = () => {
    if (!open) {
      updatePosition();
    }
    setOpen((prev) => !prev);
  };

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        btnRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };

    const handleViewportChange = () => {
      updatePosition();
    };

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);

    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [open, options.length]);

  const selected = options.find((o) => o.value === value);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={toggleOpen}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border text-left transition ${
          open
            ? "border-white/35 bg-[#0b0b0f] text-white shadow-[0_0_0_3px_rgba(255,255,255,0.05)]"
            : "border-white/[0.12] bg-[#050507] text-neutral-100 hover:border-white/25 hover:bg-[#09090d]"
        } ${size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-xs"} ${
          mono ? "font-mono" : ""
        } ${className}`}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          <span className="truncate font-medium">
            {selected ? selected.label : placeholder}
          </span>
          {selected?.badge && (
            <span className="shrink-0 rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9px] uppercase text-neutral-300">
              {selected.badge}
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-neutral-400 transition-transform duration-200 ${
            open ? "rotate-180 text-white" : ""
          }`}
        />
      </button>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={menuRef}
                id={listboxId}
                role="listbox"
                initial={{
                  opacity: 0,
                  y: coords.openUpward ? 6 : -6,
                  scale: 0.98,
                }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{
                  opacity: 0,
                  y: coords.openUpward ? 4 : -4,
                  scale: 0.98,
                }}
                transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                style={{
                  position: "fixed",
                  left: coords.left,
                  top: coords.openUpward ? undefined : coords.top,
                  bottom: coords.openUpward
                    ? window.innerHeight - coords.top
                    : undefined,
                  width: coords.width,
                  zIndex: 9999,
                }}
                className="overflow-hidden rounded-xl border border-white/[0.16] bg-[#0a0a0e]/98 shadow-[0_20px_50px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-2xl"
              >
                <div className="max-h-60 overflow-y-auto p-1">
                  {options.length === 0 ? (
                    <div className="px-3 py-2.5 font-mono text-[11px] text-neutral-500">
                      No options available
                    </div>
                  ) : (
                    options.map((opt) => {
                      const isSelected = opt.value === value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => {
                            onChange(opt.value);
                            setOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                            isSelected
                              ? "bg-white/[0.1] font-semibold text-white"
                              : "text-neutral-300 hover:bg-white/[0.06] hover:text-white"
                          } ${mono ? "font-mono" : ""}`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate">{opt.label}</span>
                              {opt.badge && (
                                <span className="shrink-0 rounded border border-white/15 bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9px] uppercase text-neutral-300">
                                  {opt.badge}
                                </span>
                              )}
                            </div>
                            {opt.sublabel && (
                              <div className="truncate font-mono text-[10px] font-normal text-neutral-500">
                                {opt.sublabel}
                              </div>
                            )}
                          </div>
                          {isSelected && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-white" />
                          )}
                        </button>
                      );
                    })
                  )}
                </div>

                {footerAction && (
                  <div className="border-t border-white/[0.08] bg-black/50 p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        footerAction.onClick();
                      }}
                      className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-neutral-200 transition hover:bg-white/[0.08] hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5 text-white" />
                      <span>{footerAction.label}</span>
                    </button>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}
