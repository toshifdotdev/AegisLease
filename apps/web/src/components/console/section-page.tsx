"use client";

import type { ConsoleSection } from "@/components/dashboard/types";
import { SECTIONS } from "./sections";

/** Title and description of a console section, with optional actions on the right. */
export function PageHeader({ id, actions }: { id: ConsoleSection; actions?: React.ReactNode }) {
  const s = SECTIONS[id];
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-5 gap-y-3 sm:mb-6">
      <div className="min-w-0">
        <h1 className="text-[22px] sm:text-2xl font-semibold leading-7 tracking-[-0.03em] text-console-ink">{s.title}</h1>
        <p className="mt-1 max-w-2xl text-[13.5px] leading-5 text-console-ink-2">{s.description}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
