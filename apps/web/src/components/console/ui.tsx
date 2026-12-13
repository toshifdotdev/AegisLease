"use client";

import { useId } from "react";
import { motion } from "framer-motion";
import { Bot, Check, ChevronDown, Search, Workflow } from "lucide-react";
import {
  Button as AriaButton,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  Select,
  SelectValue,
  type Key,
} from "react-aria-components";
import type { EnvironmentName } from "@aegislease/shared";
import { identity, initials } from "./leases/lease-model";

/** Text inputs inside console dialogs. */
export const fieldClass =
  "h-9 w-full rounded-lg border border-console-line-strong bg-console-field px-3 text-console-ink outline-none transition-[border-color,box-shadow] placeholder:text-console-ink-3 hover:border-[#363a44] focus:border-[var(--al-accent)] focus:shadow-[0_0_0_3px_rgba(74,163,247,0.14)] disabled:opacity-50";

/** An environment's colour as a small dot with a soft halo, so it reads at 6 px. */
export function EnvDot({ env, className = "" }: { env: EnvironmentName | null | undefined; className?: string }) {
  const color = env ? `var(--al-env-${env})` : "var(--al-ink-3)";
  return (
    <i
      aria-hidden
      className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${className}`}
      style={{ background: color, boxShadow: `0 0 0 2px color-mix(in srgb, ${color} 18%, transparent)` }}
    />
  );
}

/** Who holds a lease: initials for people, an icon for agents, CI and queries. */
export function Holder({ issuedTo, sub, avatar }: { issuedTo: string; sub?: React.ReactNode; avatar?: React.ReactNode }) {
  const who = identity(issuedTo);
  const Icon = who.kind === "agent" ? Bot : who.kind === "ci" ? Workflow : who.kind === "query" ? Search : null;
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {avatar ?? <span
        aria-hidden
        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[10px] font-semibold ${
          who.kind === "agent" ? "bg-[var(--al-indigo)]/15 text-[#a7abff]"
            : who.kind === "ci" ? "bg-[var(--al-teal)]/10 text-[var(--al-teal)]"
              : "bg-white/[0.07] text-console-ink-2 ring-1 ring-inset ring-white/[0.06]"
        }`}
      >
        {Icon ? <Icon className="h-3.5 w-3.5" /> : initials(who.name)}
      </span>}
      <span className="min-w-0">
        <span className="block truncate text-console-ink">
          {who.kind === "agent" || who.kind === "ci" ? <><span className="text-console-ink-3">{who.kind}:</span>{who.name}</> : who.name}
        </span>
        {sub && <span className="block truncate text-xs text-console-ink-3">{sub}</span>}
      </span>
    </div>
  );
}

export interface SelectOption { id: string; label: React.ReactNode; textValue: string; hint?: React.ReactNode; disabled?: boolean }

export function ConsoleSelect({ label, value, onChange, options, placeholder = "Select…", className = "", hideLabel }: {
  label: string; value: string; onChange: (v: string) => void; options: SelectOption[];
  placeholder?: string; className?: string; hideLabel?: boolean;
}) {
  return (
    <Select
      selectedKey={value || null}
      onSelectionChange={(k: Key | null) => k !== null && onChange(String(k))}
      placeholder={placeholder}
      disabledKeys={options.filter((o) => o.disabled).map((o) => o.id)}
      className={`flex flex-col gap-1.5 ${className}`}
    >
      <Label className={hideLabel ? "sr-only" : "text-[13px] text-console-ink-2"}>{label}</Label>
      <AriaButton className="flex h-9 w-full items-center gap-2 rounded-lg border border-console-line-strong bg-console-field px-3 text-left text-console-ink outline-none transition-[border-color,box-shadow] hover:border-[#363a44] data-[focus-visible]:border-[var(--al-accent)] data-[focus-visible]:shadow-[0_0_0_3px_rgba(74,163,247,0.14)] data-[pressed]:bg-white/[0.03]">
        {/* The closed control shows the label only; hints are for the open list. */}
        <SelectValue className="min-w-0 flex-1 truncate data-[placeholder]:text-console-ink-3">
          {({ isPlaceholder, defaultChildren }) => (isPlaceholder ? defaultChildren : options.find((o) => o.id === value)?.label ?? defaultChildren)}
        </SelectValue>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-console-ink-3" aria-hidden />
      </AriaButton>
      <Popover offset={4} className="min-w-[var(--trigger-width)] rounded-lg border border-console-line-strong bg-[#14161b] p-1 font-console text-[13px] text-console-ink shadow-[var(--al-pop-shadow)] outline-none data-[entering]:animate-[console-pop_140ms_ease-out] data-[exiting]:animate-[console-fade_100ms_ease-in_reverse]">
        <ListBox className="max-h-72 overflow-auto outline-none">
          {options.map((o) => (
            <ListBoxItem
              key={o.id}
              id={o.id}
              textValue={o.textValue}
              className="group flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[disabled]:opacity-40 data-[focused]:bg-white/[0.06]"
            >
              {({ isSelected }) => (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{o.label}</span>
                    {o.hint && <span className="block truncate text-xs text-console-ink-3">{o.hint}</span>}
                  </span>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--al-accent)]" aria-hidden />}
                </>
              )}
            </ListBoxItem>
          ))}
        </ListBox>
      </Popover>
    </Select>
  );
}

/** A row of mutually exclusive choices. The highlight slides to the chosen one. */
export function Segmented<T extends string>({ label, value, onChange, options, size = "md" }: {
  label: string; value: T; onChange: (v: T) => void;
  options: Array<{ id: T; label: React.ReactNode; count?: number; disabled?: boolean }>; size?: "sm" | "md";
}) {
  const pill = useId();
  return (
    <div role="radiogroup" aria-label={label} className={SEGMENT_TRACK}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={o.disabled}
            onClick={() => onChange(o.id)}
            className={`${SEGMENT_ITEM} ${size === "sm" ? "h-6 px-2.5 text-xs" : "h-7 px-3 text-[13px]"} ${on ? "text-console-ink" : "text-console-ink-3 hover:bg-white/[0.03] hover:text-console-ink-2"}`}
          >
            {on && <motion.span layoutId={pill} transition={SEGMENT_SPRING} aria-hidden className={SEGMENT_PILL} />}
            {/* One flex row, so a leading dot or icon lines up with the text. */}
            <span className="relative inline-flex items-center gap-1.5 whitespace-nowrap">{o.label}</span>
            {o.count !== undefined && (
              <span className={`relative rounded-[5px] px-1 text-[11px] leading-4 tabular-nums transition-colors ${on ? "bg-white/[0.08] text-console-ink-2" : "bg-white/[0.04] text-console-ink-3"}`}>{o.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Shared by Segmented and the top bar's environment switch. */
/** Without a display class, so callers can hide or stretch it. */
export const SEGMENT_TRACK_BASE = "items-center gap-0.5 rounded-[10px] border border-console-line bg-console-field p-[3px] shadow-[inset_0_1px_2px_rgba(0,0,0,0.5)]";
export const SEGMENT_TRACK = `inline-flex max-w-full flex-wrap ${SEGMENT_TRACK_BASE}`;
export const SEGMENT_ITEM = "relative flex items-center justify-center gap-1.5 rounded-[7px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--al-accent)] disabled:opacity-40";
export const SEGMENT_PILL = "absolute inset-0 rounded-[7px] bg-[linear-gradient(180deg,#2a2c32,#202127)] shadow-[0_1px_2px_rgba(0,0,0,0.55),inset_0_0_0_1px_rgba(255,255,255,0.08),inset_0_1px_0_rgba(255,255,255,0.07)]";
export const SEGMENT_SPRING = { type: "spring", stiffness: 520, damping: 40, mass: 0.8 } as const;

export type TagTone = "neutral" | "ok" | "warn" | "danger" | "accent";
const TAG_TONE: Record<TagTone, string> = {
  neutral: "bg-white/[0.05] text-console-ink-2 ring-white/[0.08]",
  ok: "bg-[var(--al-green)]/10 text-[var(--al-green)] ring-[var(--al-green)]/20",
  warn: "bg-brand-amber/10 text-brand-amber ring-brand-amber/20",
  danger: "bg-[var(--al-red)]/10 text-[var(--al-red)] ring-[var(--al-red)]/25",
  accent: "bg-[var(--al-accent)]/10 text-[var(--al-accent)] ring-[var(--al-accent)]/25",
};

/** A small status label. Fixed height, so it never stretches to the line it sits in. */
export function Tag({ tone = "neutral", dot, children, className = "" }: { tone?: TagTone; dot?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <span className={`inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 align-middle text-[11px] font-medium leading-none ring-1 ring-inset ${TAG_TONE[tone]} ${className}`}>
      {dot && <i aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}
