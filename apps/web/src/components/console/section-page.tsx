"use client";

import type { ConsoleSection } from "@/components/dashboard/types";
import { SECTIONS } from "./sections";

/** Title and description of a console section, with optional actions on the right. */
export function PageHeader({ id, actions }: { id: ConsoleSection; actions?: React.ReactNode }) {
  const s = SECTIONS[id];
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold leading-7 tracking-[-0.02em] text-console-ink">{s.title}</h1>
        <p className="mt-1 max-w-2xl text-[13.5px] text-console-ink-3">{s.description}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
