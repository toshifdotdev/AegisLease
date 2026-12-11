"use client";

import { useState } from "react";
import type { LeaseRecord } from "@/components/dashboard/types";
import { accessHistory } from "./access-history";

const timestamp = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function AccessHistoryStrip({ leases, targetId, targetName, now, loading }: {
  leases: LeaseRecord[]; targetId: string; targetName: string; now: number; loading: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const intervals = accessHistory(leases, targetId, now);
  const current = intervals.find(({ id }) => id === selected) ?? intervals[0];
  const description = (item: (typeof intervals)[number]) => {
    const end = item.unconfirmed ? "End unconfirmed" : item.active ? "Active now" : timestamp.format(item.end) + " UTC";
    return `${item.holder} · ${timestamp.format(item.start)} UTC · ${end}`;
  };

  return (
    <section aria-label={`24-hour access history for ${targetName}`} className="mx-4 mt-4 rounded-lg border border-console-line px-3 py-2.5">
      <p className="font-medium text-console-ink">24-hour access history</p>
      {loading ? <p className="mt-1 text-xs text-console-ink-3" role="status">Loading access history…</p>
        : !current ? <p className="mt-1 text-xs text-console-ink-3">No lease activity in the last 24 hours.</p>
        : <>
          <div className="mt-1 flex justify-between text-[11px] text-console-ink-3"><span>24h ago</span><span>Now</span></div>
          <div className="mt-1 max-h-28 overflow-y-auto rounded bg-black/15">
            {intervals.map((item) => (
              <button key={item.id} type="button" aria-pressed={current.id === item.id} aria-label={description(item)} title={description(item)}
                onMouseEnter={() => setSelected(item.id)} onFocus={() => setSelected(item.id)} onClick={() => setSelected(item.id)}
                className="relative block h-5 w-full rounded border-b border-console-line last:border-0 focus-visible:outline focus-visible:outline-[var(--al-accent)] aria-pressed:bg-white/[0.07]">
                <span aria-hidden className="absolute inset-y-1 left-1/4 border-l border-console-line" />
                <span aria-hidden className="absolute inset-y-1 left-1/2 border-l border-console-line" />
                <span aria-hidden className="absolute inset-y-1 left-3/4 border-l border-console-line" />
                <span aria-hidden className={`absolute top-[7px] h-[6px] min-w-[2px] -translate-x-px rounded-sm ${item.unconfirmed ? "bg-brand-amber" : item.active ? "bg-[var(--al-accent)]" : "bg-console-ink-3"}`}
                  style={{ left: `${item.offset * 100}%`, width: `${item.fraction * 100}%` }} />
              </button>
            ))}
          </div>
          <p aria-live="polite" className="mt-1.5 break-words text-xs text-console-ink-2">{description(current)}</p>
        </>}
    </section>
  );
}
