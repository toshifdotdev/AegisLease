"use client";

import { EmptyMark } from "../empty-mark";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Dropdown } from "@heroui/react";
import { ChevronDown, CircleCheck, Ellipsis, Flame, Plus } from "lucide-react";
import { PLAN_QUOTAS } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import { useServerNow } from "@/lib/server-clock";
import type { CanaryRecord, CanaryTrip } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { ENV_LABEL, timeAgo } from "../leases/lease-model";
import { useSecretsRefresh } from "../secrets/use-secrets";
import { PageHeader } from "../section-page";
import { sectionHref } from "../sections";
import { EnvDot } from "../ui";
import { PlantCanaryDialog } from "./plant-canary-dialog";

const th = "px-4 py-2.5 text-left text-xs font-medium text-console-ink-3";
const td = "px-4 py-3 align-top";

const isOpen = (c: CanaryRecord) => !!c.lastTriggeredAt && (!c.acknowledgedAt || Date.parse(c.lastTriggeredAt) > Date.parse(c.acknowledgedAt));

/** Open trips first, newest trip first; then the rest, newest canary first. */
const order = (a: CanaryRecord, b: CanaryRecord) =>
  Number(isOpen(b)) - Number(isOpen(a)) ||
  Date.parse(b.lastTriggeredAt ?? b.createdAt) - Date.parse(a.lastTriggeredAt ?? a.createdAt);

export function CanariesPage() {
  const { activeOrg, activeProject, canManage } = useConsole();
  const limit = activeOrg?.quotas.maxCanaries;
  const now = useServerNow(30_000);
  const canaries = useQuery({
    queryKey: ["canaries", activeProject?.id],
    enabled: Boolean(activeProject),
    refetchInterval: 30_000,
    queryFn: () => apiFetch<{ canaries: CanaryRecord[] }>(`/api/projects/${activeProject!.id}/canaries?limit=200`).then((r) => r.canaries ?? []),
  });
  const [planting, setPlanting] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [removing, setRemoving] = useState<CanaryRecord | null>(null);

  if (!activeProject) {
    return (
      <>
        <PageHeader id="canaries" />
        <p className="rounded-xl border border-dashed border-console-line-strong px-6 py-14 text-center text-console-ink-3">Create or pick a project to plant canaries.</p>
      </>
    );
  }

  const list = [...(canaries.data ?? [])].sort(order);
  const open = list.filter(isOpen).length;
  return (
    <>
      <PageHeader id="canaries" actions={canManage && <Button size="sm" variant="primary" isDisabled={limit !== undefined && list.length >= limit} onPress={() => setPlanting(true)}><Plus className="h-3.5 w-3.5" />Plant canary</Button>} />

      {limit !== undefined && limit < 1000 && (canaries.data?.length ?? 0) >= limit && (
        <p className="mb-4 text-xs text-console-ink-3">
          Your plan includes {limit === 1 ? "1 canary" : `${limit} canaries`} across the workspace, and they&apos;re all planted.{" "}
          <Link href={`${sectionHref("billing")}?upgrade=${limit < PLAN_QUOTAS.WARD.maxCanaries ? "WARD" : "SHIELD"}`} className="text-console-ink-2 underline hover:text-console-ink">Compare plans</Link>
        </p>
      )}

      {list.length > 0 && (
        <p className="mb-4 text-console-ink-2">
          {open > 0
            ? <><span className="text-[var(--al-red)]">{open} {open === 1 ? "canary has" : "canaries have"} tripped</span> and {open === 1 ? "is" : "are"} waiting to be handled. Someone used a secret from this project.</>
            : <>{list.length} {list.length === 1 ? "canary" : "canaries"} planted. None is waiting to be handled.</>}
        </p>
      )}

      <div className="overflow-hidden console-card">
        {canaries.isLoading ? (
          <div className="space-y-px" role="status" aria-label="Loading canaries">{[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse bg-white/[0.02]" />)}</div>
        ) : canaries.isError ? (
          <p role="alert" className="px-4 py-10 text-center text-console-ink-2">
            Canaries could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void canaries.refetch()}>Try again</button>
          </p>
        ) : !list.length ? (
          <div className="mx-auto max-w-lg px-6 py-9 text-center">
            <EmptyMark kind="canary" />
            <Flame className="mx-auto h-5 w-5 text-console-ink-3" aria-hidden />
            <p className="mt-3 text-console-ink-2">No canaries in {activeProject.name} yet.</p>
            <p className="mt-1 text-console-ink-3">
              A canary is a secret nothing of yours reads. It travels with your real secrets, so if a laptop, a CI log or a backup leaks and someone tries it, you know within seconds.
            </p>
            {canManage && <Button size="sm" variant="primary" className="mx-auto mt-4" onPress={() => setPlanting(true)}><Plus className="h-3.5 w-3.5" />Plant canary</Button>}
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse text-[13px]" aria-label="Canaries">
              <thead>
                <tr className="border-b border-console-line">
                  <th scope="col" className={th}>Canary</th>
                  <th scope="col" className={`${th} hidden sm:table-cell`}>Status</th>
                  <th scope="col" className={`${th} hidden md:table-cell`}>When it trips</th>
                  <th scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <Fragment key={c.id}>
                    <CanaryRow canary={c} now={now} canManage={canManage} expanded={expanded === c.id}
                      onToggle={() => setExpanded((e) => (e === c.id ? null : c.id))} onRemove={() => setRemoving(c)} />
                    {expanded === c.id && <TripsRow canary={c} now={now} />}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-console-ink-3">
        Trap URLs contain <span className="font-console-mono">/api/canary/</span>, so they catch scanners and careless use more reliably than a careful person who reads the value first.
        For a one-off decoy to drop in a chat or ticket, use a <Link href="/burn" className="text-[var(--al-accent)] hover:underline">honey burn link</Link>.
      </p>

      <PlantCanaryDialog open={planting} onClose={() => setPlanting(false)} />
      <RemoveDialog canary={removing} onClose={() => setRemoving(null)} />
    </>
  );
}

function CanaryRow({ canary: c, now, canManage, expanded, onToggle, onRemove }: {
  canary: CanaryRecord; now: number; canManage: boolean; expanded: boolean; onToggle: () => void; onRemove: () => void;
}) {
  const { activeProject, notify } = useConsole();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const tripped = isOpen(c);

  const acknowledge = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await apiFetch(`/api/canaries/${c.id}/acknowledge`, { method: "POST", body: "{}" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["canaries", activeProject?.id] }),
        queryClient.invalidateQueries({ queryKey: ["inbox", activeProject?.id] }),
      ]);
      notify("ok", `Marked the ${c.keyName} trip as handled`);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr className={`border-b border-console-line hover:bg-white/[0.025] ${tripped ? "bg-[var(--al-red)]/[0.04]" : ""} ${expanded ? "" : "last:border-b-0"}`}>
      <td className={td}>
        <span className="flex items-center gap-2">
          {tripped && <i aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--al-red)]" />}
          <span className="truncate font-console-mono text-xs font-medium text-console-ink">{c.keyName}</span>
        </span>
        <span className="mt-1 flex items-center gap-2 text-xs text-console-ink-3">
          <EnvDot env={c.environment.name} />{ENV_LABEL[c.environment.name]} · planted {timeAgo(c.createdAt, now)}
        </span>
        <span className="mt-2 block sm:hidden"><Status canary={c} now={now} /></span>
      </td>
      <td className={`${td} hidden sm:table-cell`}><Status canary={c} now={now} /></td>
      <td className={`${td} hidden text-console-ink-2 md:table-cell`}>
        {c.autoKillSwitch
          ? <><span className="text-console-ink">Alert and kill switch</span><span className="mt-0.5 block text-xs text-console-ink-3">Ends every live lease in the project</span></>
          : <><span>Alert only</span><span className="mt-0.5 block text-xs text-console-ink-3">Inbox and signed webhooks</span></>}
      </td>
      <td className={`${td} whitespace-nowrap text-right`}>
        <span className="inline-flex items-center gap-1">
          {c.triggeredCount > 0 && (
            <button type="button" aria-expanded={expanded} onClick={onToggle}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-console-ink-3 hover:bg-white/5 hover:text-console-ink">
<span className="hidden sm:inline">Trips</span><span className="sr-only sm:hidden">Trips</span><span className="tabular-nums">{c.triggeredCount}</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden />
              <span className="sr-only"> for {c.keyName}</span>
            </button>
          )}
          {tripped && canManage && (
            <Button size="sm" variant="secondary" className="hidden h-7 text-xs sm:inline-flex" isDisabled={busy} onPress={() => void acknowledge()} aria-label={`Mark the ${c.keyName} trip handled`}>
              {busy ? "Saving…" : "Mark handled"}
            </Button>
          )}
          {canManage && (
            <Dropdown>
              <Dropdown.Trigger aria-label={`More for ${c.keyName}`} className="grid h-7 w-7 place-items-center rounded-md text-console-ink-3 outline-none hover:bg-white/5 hover:text-console-ink data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-[var(--al-accent)]">
                <Ellipsis className="h-4 w-4" />
              </Dropdown.Trigger>
              <Dropdown.Popover placement="bottom end" className="min-w-48 font-console">
                <Dropdown.Menu aria-label={`Actions for ${c.keyName}`} onAction={(k) => (k === "handled" ? void acknowledge() : onRemove())}>
                  {/* On phones the row has no room for the button, so the menu carries it. */}
                  {tripped ? <Dropdown.Item id="handled" textValue="Mark handled" className="sm:hidden">Mark handled</Dropdown.Item> : null}
                  <Dropdown.Item id="remove" textValue="Remove canary" className="text-[var(--al-red)]">Remove canary…</Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          )}
        </span>
      </td>
    </tr>
  );
}

function Status({ canary: c, now }: { canary: CanaryRecord; now: number }) {
  if (!c.lastTriggeredAt) {
    return <span className="text-console-ink-2">Quiet<span className="mt-0.5 block text-xs text-console-ink-3">Never used</span></span>;
  }
  const times = c.triggeredCount === 1 ? "once" : `${c.triggeredCount} times`;
  const from = c.lastAttackerIp ? ` from ${c.lastAttackerIp}` : "";
  if (isOpen(c)) {
    return (
      <span className="block">
        <span className="font-medium text-[var(--al-red)]">Tripped {timeAgo(c.lastTriggeredAt, now)}</span>
        <span className="mt-0.5 block text-xs text-console-ink-2"><span className="font-console-mono">{c.lastAttackerIp ?? "Unknown address"}</span>{c.triggeredCount > 1 && ` · ${times} in all`}</span>
      </span>
    );
  }
  return (
    <span className="block">
      <span className="flex items-center gap-1.5 text-console-ink-2"><CircleCheck className="h-3.5 w-3.5 text-[var(--al-green)]" aria-hidden />Handled{c.acknowledgedBy ? ` by ${c.acknowledgedBy}` : ""}</span>
      <span className="mt-0.5 block text-xs text-console-ink-3">Tripped {times}, last {timeAgo(c.lastTriggeredAt, now)}{from}</span>
    </span>
  );
}

function TripsRow({ canary, now }: { canary: CanaryRecord; now: number }) {
  const trips = useQuery({
    queryKey: ["canary-trips", canary.id, canary.triggeredCount],
    queryFn: () => apiFetch<{ trips: CanaryTrip[] }>(`/api/canaries/${canary.id}/trips`).then((r) => r.trips),
  });
  return (
    <tr className="border-b border-console-line bg-black/20 last:border-b-0">
      <td colSpan={4} className="px-4 pb-4 pt-2">
        {trips.isLoading ? (
          <div className="h-16 animate-pulse rounded-lg bg-white/[0.02]" role="status" aria-label="Loading trips" />
        ) : trips.isError ? (
          <p role="alert" className="text-console-ink-2">Trips could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void trips.refetch()}>Try again</button></p>
        ) : (
          <>
            <ol aria-label={`Trips of ${canary.keyName}`} className="divide-y divide-console-line rounded-lg border border-console-line">
              {(trips.data ?? []).map((t) => (
                <li key={t.id} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-4 gap-y-0.5 px-3 py-2 sm:grid-cols-[6.5rem_9rem_minmax(0,1fr)_auto]">
                  <span className="text-console-ink-2" title={new Date(t.at).toLocaleString()}>{timeAgo(t.at, now)}</span>
                  <span className="font-console-mono text-xs leading-5 text-console-ink">{t.attackerIp ?? "Unknown"}</span>
                  <span className="col-span-2 truncate font-console-mono text-xs leading-5 text-console-ink-3 sm:col-span-1" title={t.userAgent ?? undefined}>
                    {t.method && <span className="text-console-ink-2">{t.method} </span>}{t.userAgent ?? "No user agent"}
                  </span>
                  {t.killSwitch && <span className="col-span-2 text-xs text-[var(--al-red)] sm:col-span-1">Kill switch ran</span>}
                </li>
              ))}
            </ol>
            <p className="mt-2 text-xs text-console-ink-3">
              The latest {Math.min(25, canary.triggeredCount)} of {canary.triggeredCount}, from the audit log. Rotate any secret that lived beside this canary: whoever used it had the rest of that environment too.
            </p>
          </>
        )}
      </td>
    </tr>
  );
}

function RemoveDialog({ canary, onClose }: { canary: CanaryRecord | null; onClose: () => void }) {
  const { activeProject, notify } = useConsole();
  const queryClient = useQueryClient();
  const refreshSecrets = useSecretsRefresh();
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!canary) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ decoyDeleted: boolean }>(`/api/canaries/${canary.id}`, { method: "DELETE" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["canaries", activeProject?.id] }),
        queryClient.invalidateQueries({ queryKey: ["inbox", activeProject?.id] }),
        refreshSecrets(),
      ]);
      notify("ok", r.decoyDeleted ? `Removed ${canary.keyName} and its decoy secret` : `Removed ${canary.keyName}. Its secret now holds another value, so it was kept.`);
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal open={!!canary} onClose={onClose} onSubmit={() => void submit()} busy={busy} busyLabel="Removing…" danger
      title={`Remove ${canary?.keyName ?? ""}?`} submitLabel="Remove canary"
      description={`The decoy secret is deleted from ${canary ? ENV_LABEL[canary.environment.name] : "its environment"}, and anyone who calls the trap URL afterwards gets "access denied" with no alert. Past trips stay in the audit log.`} />
  );
}
