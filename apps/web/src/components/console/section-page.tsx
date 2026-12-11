"use client";

import type { ConsoleSection } from "@/components/dashboard/types";
import { SECTIONS } from "./sections";

/** Title and description of a console section, with optional actions on the right. */
export function PageHeader({ id, actions }: { id: ConsoleSection; actions?: React.ReactNode }) {
  const s = SECTIONS[id];
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-[-0.015em]">{s.title}</h1>
        <p className="mt-0.5 max-w-2xl text-console-ink-3">{s.description}</p>
      </div>
      {actions}
    </div>
  );
}
