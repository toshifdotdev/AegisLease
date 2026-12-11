"use client";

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
  "h-9 w-full rounded-lg border border-console-line-strong bg-[#0c0e12] px-3 text-console-ink outline-none transition-colors placeholder:text-console-ink-3 focus:border-[var(--al-accent)] disabled:opacity-50";

export function EnvDot({ env, className = "" }: { env: EnvironmentName | null | undefined; className?: string }) {
  return (
    <i
      aria-hidden
      className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${className}`}
      style={{ background: env ? `var(--al-env-${env})` : "var(--al-ink-3)" }}
    />
  );
}

/** Who holds a lease: initials for people, an icon for agents, CI and queries. */
export function Holder({ issuedTo, sub }: { issuedTo: string; sub?: React.ReactNode }) {
  const who = identity(issuedTo);
  const Icon = who.kind === "agent" ? Bot : who.kind === "ci" ? Workflow : who.kind === "query" ? Search : null;
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span
        aria-hidden
        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[10px] font-semibold ${
          who.kind === "agent" ? "bg-[var(--al-indigo)]/15 text-[#a7abff]"
            : who.kind === "ci" ? "bg-[var(--al-teal)]/10 text-[var(--al-teal)]"
              : "bg-[#232836] text-console-ink-2"
        }`}
      >
        {Icon ? <Icon className="h-3.5 w-3.5" /> : initials(who.name)}
      </span>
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
      <AriaButton className="flex h-9 w-full items-center gap-2 rounded-lg border border-console-line-strong bg-[#0c0e12] px-3 text-left text-console-ink outline-none transition-colors data-[focus-visible]:border-[var(--al-accent)] data-[pressed]:bg-white/[0.03]">
        {/* The closed control shows the label only; hints are for the open list. */}
        <SelectValue className="min-w-0 flex-1 truncate data-[placeholder]:text-console-ink-3">
          {({ isPlaceholder, defaultChildren }) => (isPlaceholder ? defaultChildren : options.find((o) => o.id === value)?.label ?? defaultChildren)}
        </SelectValue>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-console-ink-3" aria-hidden />
      </AriaButton>
      <Popover offset={4} className="min-w-[var(--trigger-width)] rounded-lg border border-console-line-strong bg-[#13151a] p-1 font-console text-[13px] text-console-ink shadow-[0_16px_40px_-12px_rgba(0,0,0,0.7)] outline-none">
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

/** A row of mutually exclusive choices. */
export function Segmented<T extends string>({ label, value, onChange, options, size = "md" }: {
  label: string; value: T; onChange: (v: T) => void;
  options: Array<{ id: T; label: React.ReactNode; count?: number; disabled?: boolean }>; size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex items-center rounded-lg border border-console-line bg-black/20 p-0.5">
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
            className={`flex items-center gap-1.5 rounded-md font-medium transition-colors disabled:opacity-40 ${size === "sm" ? "h-6 px-2.5 text-xs" : "h-7 px-3"} ${
              on ? "bg-console-raised text-console-ink shadow-[inset_0_0_0_1px_var(--al-line-strong)]" : "text-console-ink-3 hover:text-console-ink-2"
            }`}
          >
            {o.label}
            {o.count !== undefined && <span className={`tabular-nums ${on ? "text-console-ink-2" : "text-console-ink-3"}`}>{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
