"use client";

import { EmptyMark } from "../empty-mark";

import { useState } from "react";
import { Button, Tooltip } from "@heroui/react";
import { CircleCheck, Clock3, FileCheck2, HeartPulse, Plus, RotateCw } from "lucide-react";
import type { LeaseRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { EnvDot, Holder } from "../ui";
import {
  accessLabel, canExtendLease, endedSummary, formatDuration, isEndingSoon, reasonLabel, secondsLeft, timeAgo,
} from "./lease-model";
import { ReceiptDialog } from "./receipt-dialog";
import { RevokeGrantPreview } from "./revoke-grant-preview";
import { useLeaseActions } from "./use-lease-actions";

export interface Horizon {
  /** Seconds from now covered by the bar column. */
  windowSec: number;
  ticks: Array<{ sec: number; label: string }>;
}

// A square-root scale gives short leases visible width next to multi-hour ones.
const place = (sec: number, h: Horizon) => Math.min(1, Math.sqrt(Math.max(0, sec) / h.windowSec));

/** Picks a horizon that covers the longest live lease, from 15 minutes up to a day. */
export function horizonFor(maxSecondsLeft: number): Horizon {
  const steps = [900, 3600, 4 * 3600, 12 * 3600, 24 * 3600];
  const windowSec = steps.find((s) => s >= maxSecondsLeft) ?? steps[steps.length - 1]!;
  const all = [{ sec: 300, label: "5m" }, { sec: 900, label: "15m" }, { sec: 3600, label: "1h" }, { sec: 4 * 3600, label: "4h" }, { sec: 12 * 3600, label: "12h" }, { sec: 24 * 3600, label: "24h" }];
  return { windowSec, ticks: all.filter((t) => t.sec <= windowSec) };
}

const th = "px-4 py-2.5 text-left text-xs font-medium text-console-ink-3";
const td = "px-4 py-3 align-middle";

export function LeaseTable({ leases, now, mode, showDatabase = true, horizon, emptyText, label }: {
  leases: LeaseRecord[];
  now: number;
  mode: "live" | "ended";
  showDatabase?: boolean;
  /** Draw time left on a shared timeline instead of against each lease's own length. */
  horizon?: Horizon;
  emptyText: React.ReactNode;
  label: string;
}) {
  const actions = useLeaseActions();
  const [receiptFor, setReceiptFor] = useState<string | null>(null);
  if (!leases.length) {
    return <div className="px-4 py-9 text-center text-console-ink-3"><EmptyMark kind="leases" />{emptyText}</div>;
  }
  return (
    // `relative` keeps absolutely positioned descendants (the sr-only header) inside the scroll area.
    <div className="relative overflow-x-auto">
      <table role="table" className="w-full border-collapse text-[13px] max-sm:block" aria-label={label}>
        <thead role="rowgroup" className="max-sm:sr-only">
          <tr role="row" className="border-b border-console-line">
            <th role="columnheader" scope="col" className={th}>Held by</th>
            {showDatabase && <th role="columnheader" scope="col" className={`${th} hidden lg:table-cell`}>Database</th>}
            <th role="columnheader" scope="col" className={`${th} hidden sm:table-cell`}>Access</th>
            {mode === "live" ? (
              <th role="columnheader" scope="col" className={`${th} w-[38%] min-w-[160px] lg:min-w-[200px]`}>
                {horizon ? <HorizonTicks horizon={horizon} /> : "Time left"}
              </th>
            ) : (
              <>
                <th role="columnheader" scope="col" className={th}>Ended</th>
                <th role="columnheader" scope="col" className={th}>Result</th>
              </>
            )}
            <th role="columnheader" scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        {/* On phones each lease is a card, so the actions never scroll out of reach. */}
        <tbody role="rowgroup" className="max-sm:block max-sm:space-y-2 max-sm:p-2">
          {leases.map((l) => (
            <tr key={l.id} role="row" className="group border-b border-console-line hover:bg-white/[0.025] max-sm:grid max-sm:grid-cols-2 max-sm:rounded-lg max-sm:border sm:last:border-b-0">
              <td role="cell" className={`${td} max-sm:col-span-2 max-sm:min-w-0 max-sm:border-b max-sm:border-console-line`}>
                <Holder issuedTo={l.issuedTo} sub={<span className="font-console-mono">
                  {l.pgRoleName ?? l.type.toLowerCase()}
                  {/* Tablets have no room for a Database column, so it rides along here. */}
                  {showDatabase && <span className="hidden sm:inline lg:hidden"> · {databaseName(l)}</span>}
                </span>} />
              </td>
              {showDatabase && (
                <td role="cell" className={`${td} hidden max-sm:col-span-2 max-sm:block max-sm:min-w-0 lg:table-cell`}>
                  <span className="flex items-center gap-2">
                    <EnvDot env={l.environment.name} />
                    <span className="truncate font-console-mono text-xs text-console-ink-2">{databaseName(l)}</span>
                  </span>
                </td>
              )}
              <td role="cell" className={`${td} hidden max-sm:block max-sm:min-w-0 sm:table-cell`}><Cap>Access</Cap><Access lease={l} /></td>
              {mode === "live" ? (
                <td role="cell" className={`${td} max-sm:min-w-0`}><Cap>Time left</Cap><TimeLeft lease={l} now={now} horizon={horizon} /></td>
              ) : (
                <>
                  <td role="cell" className={`${td} text-console-ink-2 max-sm:min-w-0`}>
                    <Cap>Ended</Cap>
                    {timeAgo(l.revokedAt ?? l.expiresAt, now)}
                    {l.revocationReason && <span className="block text-xs text-console-ink-3">{reasonLabel(l.revocationReason)}</span>}
                  </td>
                  <td role="cell" className={`${td} max-sm:min-w-0`}><Cap>Result</Cap><Ended lease={l} /></td>
                </>
              )}
              <td role="cell" className={`${td} whitespace-nowrap text-right max-sm:col-span-2 max-sm:flex max-sm:justify-end max-sm:border-t max-sm:border-console-line max-sm:py-2 max-sm:empty:hidden`}>
                {mode === "live"
                  ? <LiveActions lease={l} actions={actions} />
                  : endedSummary(l).tone === "warn" ? (
                    <button type="button" disabled={!!actions.busy[l.id]} onClick={() => void actions.revoke(l)}
                      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-console-line-strong px-2.5 text-xs text-console-ink-2 hover:text-console-ink disabled:opacity-50">
                      <RotateCw className={`h-3 w-3 ${actions.busy[l.id] ? "animate-spin" : ""}`} aria-hidden />Retry cleanup
                    </button>
                  ) : l.receipt && (
                    <button type="button" onClick={() => setReceiptFor(l.id)} aria-label={`Revocation receipt for ${l.pgRoleName ?? l.id}`}
                      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-console-line-strong px-2.5 text-xs text-console-ink-2 transition-colors hover:border-[var(--al-green)]/40 hover:text-console-ink">
                      <FileCheck2 className="h-3.5 w-3.5 text-[var(--al-green)]" aria-hidden />Receipt
                    </button>
                  )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ReceiptDialog leaseId={receiptFor} onClose={() => setReceiptFor(null)} />
    </div>
  );
}

const databaseName = (l: LeaseRecord) => l.databaseTarget?.name ?? (l.type === "STATIC_ENV_BUNDLE" ? "Environment bundle" : "Removed database");

/** A cell's column name, shown only when the row is a card on a phone. */
const Cap = ({ children }: { children: React.ReactNode }) => <span aria-hidden className="mb-1 hidden text-xs text-console-ink-3 max-sm:block">{children}</span>;

function Access({ lease }: { lease: LeaseRecord }) {
  const a = accessLabel(lease);
  const write = lease.scope === "READ_WRITE";
  return (
    <span className="flex items-center gap-1.5" title={a.hint}>
      <span className={`inline-block h-1.5 w-1.5 rounded-[2px] ${write ? "bg-brand-amber" : "bg-console-ink-3"}`} aria-hidden />
      <span className={a.mono ? "font-console-mono text-xs text-console-ink-2" : "text-console-ink-2"}>{a.text}</span>
    </span>
  );
}

function HorizonTicks({ horizon }: { horizon: Horizon }) {
  return (
    <span className="relative block h-4" aria-label="Time left, on a shared timeline">
      <span className="absolute left-0">Now</span>
      {horizon.ticks.map((t) => (
        // On phones the column is too narrow for every tick, so only the last one is labelled.
        <span key={t.sec} className={`absolute tabular-nums ${t.sec === horizon.ticks[horizon.ticks.length - 1]?.sec ? "-translate-x-full sm:-translate-x-1/2" : "hidden -translate-x-1/2 sm:inline"}`} style={{ left: `${place(t.sec, horizon) * 100}%` }}>{t.label}</span>
      ))}
    </span>
  );
}

function TimeLeft({ lease, now, horizon }: { lease: LeaseRecord; now: number; horizon?: Horizon }) {
  const left = secondsLeft(lease, now);
  const soon = isEndingSoon(lease, now);
  const fraction = horizon ? place(left, horizon) : Math.min(1, left / Math.max(1, lease.ttlSeconds));
  const hb = lease.heartbeatIntervalSeconds;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className={`whitespace-nowrap tabular-nums ${soon ? "text-brand-amber" : "text-console-ink"}`}>
          {lease.status === "PROVISIONING" ? "Starting…" : formatDuration(left)}
        </span>
        <span className="hidden min-w-0 truncate text-xs text-console-ink-3 lg:block">
          {hb ? <>Heartbeat every {hb}s{lease.lastHeartbeatAt ? ` · last ${timeAgo(lease.lastHeartbeatAt, now)}` : ""}</> : `of ${formatDuration(lease.ttlSeconds)}`}
        </span>
      </div>
      <div className="relative mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
        {horizon && horizon.ticks.map((t) => (
          <i key={t.sec} className="absolute inset-y-0 w-px bg-white/[0.06]" style={{ left: `${place(t.sec, horizon) * 100}%` }} />
        ))}
        <div
          className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-1000 ease-linear ${soon ? "bg-brand-amber" : "bg-[linear-gradient(90deg,var(--al-teal),var(--al-blue))]"}`}
          style={{ width: `${Math.max(fraction * 100, 1.5)}%` }}
        />
      </div>
    </div>
  );
}

function Ended({ lease }: { lease: LeaseRecord }) {
  const e = endedSummary(lease);
  const Icon = e.tone === "ok" ? CircleCheck : Clock3;
  return (
    <span className={`flex items-center gap-1.5 ${e.tone === "ok" ? "text-[var(--al-green)]" : e.tone === "warn" ? "text-brand-amber" : "text-console-ink-3"}`}>
      {e.tone !== "muted" && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />}
      {e.text}
    </span>
  );
}

function LiveActions({ lease, actions }: { lease: LeaseRecord; actions: ReturnType<typeof useLeaseActions> }) {
  const { canManage } = useConsole();
  const [confirming, setConfirming] = useState(false);
  const busy = actions.busy[lease.id];
  if (lease.status !== "ACTIVE") return null;

  const icon = "h-7 w-7 min-w-7 text-console-ink-3 hover:text-console-ink";
  return (
    <span className="inline-flex items-center gap-1">
      {lease.heartbeatIntervalSeconds && (
        <Tooltip delay={300}>
          <Button isIconOnly size="sm" variant="ghost" aria-label="Send heartbeat" isDisabled={!!busy} onPress={() => void actions.heartbeat(lease)} className={icon}>
            <HeartPulse className="h-3.5 w-3.5" />
          </Button>
          <Tooltip.Content>Send heartbeat</Tooltip.Content>
        </Tooltip>
      )}
      {canExtendLease(lease, canManage) && (
        <Tooltip delay={300}>
          <Button isIconOnly size="sm" variant="ghost" aria-label="Extend by 30 minutes" isDisabled={!!busy} onPress={() => void actions.extend(lease)} className={icon}>
            {busy === "extend" ? <RotateCw className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          </Button>
          <Tooltip.Content>Extend by 30 minutes</Tooltip.Content>
        </Tooltip>
      )}
      <button type="button" disabled={!!busy} onClick={() => setConfirming(true)}
        className="h-7 rounded-md px-2.5 text-xs font-medium text-[var(--al-red)] transition-colors hover:bg-[var(--al-red)]/10 disabled:opacity-50">
        {busy === "revoke" ? "Revoking…" : "Revoke"}
      </button>
      {confirming && <RevokeGrantPreview lease={lease} busy={!!busy} onClose={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); void actions.revoke(lease); }} />}
    </span>
  );
}
