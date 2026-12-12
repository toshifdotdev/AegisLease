"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Dropdown } from "@heroui/react";
import { Bot, ChevronDown, CircleCheck, CircleX, Download, KeyRound, Search, ShieldAlert, Workflow } from "lucide-react";
import type { AuditAction } from "@aegislease/shared";
import { apiFetch, apiFetchText, streamEvents } from "@/lib/api";
import { useServerNow } from "@/lib/server-clock";
import type { AuditEntry, AuditIntegrityReport } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { initials, timeAgo } from "../leases/lease-model";
import { PageHeader } from "../section-page";
import { sectionHref } from "../sections";
import { ConsoleSelect, fieldClass, Segmented, Tag } from "../ui";
import { actionsIn, actorLabel, CATEGORY, CATEGORY_LABEL, CRITICAL, describe, PLAINTEXT, type AuditCategory } from "./audit-model";

const th = "px-4 py-2.5 text-left text-xs font-medium text-console-ink-3";
const td = "px-4 py-3 align-top";
const PAGE = 50;
const RANGES = { day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000, all: 0 } as const;
type Range = keyof typeof RANGES;
type Scope = "project" | "workspace";
interface Page { entries: AuditEntry[]; pagination: { total: number; hasMore: boolean }; retentionDays: number | null; prunedThroughSequence: number | null; prunedAt: string | null }

/** Live entries over a streamed connection. Reconnects after a drop. */
function useAuditStream(orgId: string | undefined, onEntry: (e: AuditEntry) => void) {
  const [state, setState] = useState<"connecting" | "live" | "offline">("connecting");
  useEffect(() => {
    if (!orgId) return;
    const ctrl = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const connect = () => {
      streamEvents(`/api/orgs/${orgId}/audit/stream`, (event, data) => {
        if (event === "connected") { failures = 0; setState("live"); }
        if (event === "audit") { try { onEntry(JSON.parse(data) as AuditEntry); } catch { /* ignore a malformed event */ } }
      }, ctrl.signal)
        // A stream that ends normally (a proxy closing it, say) reconnects at once;
        // failures back off up to a minute.
        .then(() => 2_000, () => { failures += 1; setState("offline"); return Math.min(60_000, 5_000 * 2 ** (failures - 1)); })
        .then((wait) => { if (!ctrl.signal.aborted) retry = setTimeout(connect, wait); });
    };
    connect();
    return () => { ctrl.abort(); clearTimeout(retry); };
    // onEntry is stable for the page's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);
  return state;
}

export function AuditPage() {
  const { activeOrg, activeProject, projects, notify } = useConsole();
  const queryClient = useQueryClient();
  const now = useServerNow(30_000);
  const [scope, setScope] = useState<Scope>("workspace");
  const [category, setCategory] = useState<AuditCategory | "all">("all");
  const [actor, setActor] = useState("");
  const [actorQuery, setActorQuery] = useState("");
  const [range, setRange] = useState<Range>("week");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [report, setReport] = useState<AuditIntegrityReport | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [live, setLive] = useState<AuditEntry[]>([]);

  // Wait for typing to pause before asking the server.
  useEffect(() => { const t = setTimeout(() => setActorQuery(actor.trim()), 300); return () => clearTimeout(t); }, [actor]);

  const orgId = activeOrg?.id;
  const projectId = scope === "project" ? activeProject?.id : undefined;
  const from = useMemo(() => (RANGES[range] ? new Date(Date.now() - RANGES[range]).toISOString() : undefined), [range]);
  const filters = { orgId, projectId, category, actorQuery, from };
  const log = useInfiniteQuery({
    queryKey: ["audit", filters],
    enabled: Boolean(orgId),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ limit: String(PAGE) });
      if (projectId) qs.set("projectId", projectId);
      if (category !== "all") qs.set("action", actionsIn(category).join(","));
      if (actorQuery) qs.set("actor", actorQuery);
      if (from) qs.set("from", from);
      if (pageParam) qs.set("beforeSequence", String(pageParam));
      return apiFetch<Page>(`/api/orgs/${orgId}/audit?${qs}`);
    },
    getNextPageParam: (last) => (last.pagination.hasMore && last.entries.length ? last.entries[last.entries.length - 1]!.sequence : undefined),
  });
  useEffect(() => setLive([]), [orgId, projectId, category, actorQuery, from]);

  const matches = (e: AuditEntry) =>
    (!projectId || e.projectId === projectId) &&
    (category === "all" || CATEGORY[e.action as AuditAction] === category) &&
    (!actorQuery || e.actor.toLowerCase().includes(actorQuery.toLowerCase()));
  const stream = useAuditStream(orgId, (e) => setLive((cur) => (cur.some((x) => x.id === e.id) ? cur : [e, ...cur].slice(0, 200))));

  // An entry written between page loads could otherwise appear twice.
  const loaded = [...new Map((log.data?.pages.flatMap((p) => p.entries) ?? []).map((e) => [e.id, e])).values()];
  const seen = new Set(loaded.map((e) => e.id));
  const entries = [...live.filter((e) => matches(e) && !seen.has(e.id)), ...loaded];
  const first = log.data?.pages[0];
  const projectName = (id?: string | null) => projects.find((p) => p.id === id)?.name;

  const verify = async () => {
    if (!orgId) return;
    setVerifying(true);
    try {
      setReport(await apiFetch<AuditIntegrityReport>(`/api/orgs/${orgId}/audit/verify`));
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setVerifying(false);
    }
  };

  const download = async (format: "jsonl" | "cef") => {
    if (!orgId) return;
    try {
      const qs = new URLSearchParams({ format, ...(from && { from }) });
      const text = await apiFetchText(`/api/orgs/${orgId}/audit/export?${qs}`);
      const url = URL.createObjectURL(new Blob([text], { type: format === "jsonl" ? "application/x-ndjson" : "text/plain;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${activeOrg?.slug ?? "aegislease"}-audit${range === "all" ? "" : `-last-${range}`}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      const n = text.split("\n").filter(Boolean).length;
      notify("ok", `Downloaded ${n} ${n === 1 ? "entry" : "entries"} as ${format === "jsonl" ? "JSON lines" : "CEF"}`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  if (!activeOrg) return <PageHeader id="audit" />;

  return (
    <>
      <PageHeader id="audit" actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" isDisabled={verifying} onPress={() => void verify()}>{verifying ? "Checking…" : "Verify the chain"}</Button>
          <Dropdown>
            <Dropdown.Trigger aria-label="Export" className="button button--secondary button--sm inline-flex flex-row items-center gap-1.5 whitespace-nowrap">
              <Download className="h-3.5 w-3.5" aria-hidden />Export<ChevronDown className="h-3.5 w-3.5 text-console-ink-3" aria-hidden />
            </Dropdown.Trigger>
            <Dropdown.Popover placement="bottom end" className="min-w-72 font-console">
              <Dropdown.Menu aria-label="Export format" onAction={(k) => void download(k as "jsonl" | "cef")}>
                <Dropdown.Item id="jsonl" textValue="JSON lines">
                  <span className="block">JSON lines</span>
                  <span className="block text-xs text-console-ink-3">Every field of each entry, so the hashes can be checked elsewhere</span>
                </Dropdown.Item>
                <Dropdown.Item id="cef" textValue="CEF">
                  <span className="block">CEF</span>
                  <span className="block text-xs text-console-ink-3">For ArcSight and other SIEMs that read Common Event Format</span>
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </div>
      } />

      {report && <ChainReport report={report} onClose={() => setReport(null)} />}

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented label="Scope" value={scope} onChange={setScope} options={[
          { id: "workspace", label: activeOrg.name },
          { id: "project", label: <span className="font-console-mono text-xs">{activeProject?.name ?? "Project"}</span>, disabled: !activeProject },
        ]} />
        <ConsoleSelect label="Kind of event" hideLabel value={category} onChange={(v) => setCategory(v as AuditCategory | "all")} className="w-48 [&_button]:h-8"
          options={[{ id: "all", textValue: "Every kind", label: "Every kind" }, ...(Object.keys(CATEGORY_LABEL) as AuditCategory[]).map((c) => ({ id: c, textValue: CATEGORY_LABEL[c], label: CATEGORY_LABEL[c] }))]} />
        <label className="relative">
          <span className="sr-only">Filter by who</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-console-ink-3" aria-hidden />
          <input type="search" value={actor} onChange={(e) => setActor(e.target.value)} placeholder="Who, e.g. marcus or agent:" className={`${fieldClass} h-8 w-56 pl-8 text-[13px]`} />
        </label>
        <Segmented label="Time range" size="sm" value={range} onChange={setRange} options={[
          { id: "day", label: "24 h" }, { id: "week", label: "7 days" }, { id: "month", label: "30 days" }, { id: "all", label: "All" },
        ]} />
        <span className="ml-auto flex items-center gap-2 text-xs text-console-ink-3" role="status">
          <i aria-hidden className={`h-1.5 w-1.5 rounded-full ${stream === "live" ? "bg-[var(--al-green)]" : "bg-console-ink-3"}`} />
          {stream === "live" ? "Live" : stream === "connecting" ? "Connecting…" : "Live updates paused, retrying"}
        </span>
      </div>

      <div className="overflow-hidden console-card">
        {log.isLoading ? (
          <div className="space-y-px" role="status" aria-label="Loading the audit log">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-14 animate-pulse bg-white/[0.02]" />)}</div>
        ) : log.isError ? (
          <p role="alert" className="px-4 py-10 text-center text-console-ink-2">The audit log could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void log.refetch()}>Try again</button></p>
        ) : !entries.length ? (
          <p className="px-6 py-12 text-center text-console-ink-3">Nothing matches these filters{range !== "all" ? " in this time range" : ""}.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse text-[13px]" aria-label="Audit log">
              <thead>
                <tr className="border-b border-console-line">
                  <th scope="col" className={`${th} w-28`}>When</th>
                  <th scope="col" className={`${th} hidden md:table-cell`}>Who</th>
                  <th scope="col" className={th}>What happened</th>
                  <th scope="col" className={`${th} w-px`}><span className="sr-only">Details</span></th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <Fragment key={e.id}>
                    <Row entry={e} now={now} project={scope === "workspace" ? projectName(e.projectId) : undefined}
                      expanded={expanded === e.id} onToggle={() => setExpanded((x) => (x === e.id ? null : e.id))} />
                    {expanded === e.id && <Details entry={e} project={projectName(e.projectId)} />}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-console-ink-3">
        {first && <span className="tabular-nums">Showing {entries.length} of {first.pagination.total + live.filter((e) => matches(e) && !seen.has(e.id)).length}</span>}
        {log.hasNextPage && (
          <Button size="sm" variant="ghost" className="h-7 text-xs" isDisabled={log.isFetchingNextPage} onPress={() => void log.fetchNextPage()}>
            {log.isFetchingNextPage ? "Loading…" : "Load older entries"}
          </Button>
        )}
        <span className="basis-full">Each entry includes the hash of the one before it, so changing or deleting any entry breaks every hash after it. “Verify the chain” checks all of them.</span>
      </div>

      {/* Shortening retention deletes history, so it's an owner's decision. */}
      <RetentionSettings orgId={activeOrg.id} canManage={activeOrg.role === "OWNER"} retentionDays={first?.retentionDays ?? null}
        prunedThroughSequence={first?.prunedThroughSequence ?? null} prunedAt={first?.prunedAt ?? null} now={now}
        onSaved={() => void queryClient.invalidateQueries({ queryKey: ["audit"] })} />
    </>
  );
}

function ActorIcon({ actor }: { actor: string }) {
  const a = actorLabel(actor);
  const Icon = a.kind === "intruder" ? ShieldAlert : a.kind === "agent" ? Bot : a.kind === "ci" ? Workflow : a.kind === "token" ? KeyRound : null;
  return (
    <span aria-hidden className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold ${
      a.kind === "intruder" ? "bg-[var(--al-red)]/15 text-[var(--al-red)]"
        : a.kind === "agent" ? "bg-[var(--al-indigo)]/15 text-[#a7abff]"
          : a.kind === "system" ? "bg-white/[0.05] text-console-ink-3" : "bg-[#232836] text-console-ink-2"}`}>
      {Icon ? <Icon className="h-3 w-3" /> : a.kind === "system" ? "A" : initials(a.name)}
    </span>
  );
}

function Row({ entry: e, now, project, expanded, onToggle }: { entry: AuditEntry; now: number; project?: string; expanded: boolean; onToggle: () => void }) {
  const critical = CRITICAL.has(e.action);
  const a = actorLabel(e.actor);
  return (
    <tr className={`border-b border-console-line hover:bg-white/[0.025] ${critical ? "bg-[var(--al-red)]/[0.04]" : ""} ${expanded ? "" : "last:border-b-0"}`}>
      <td className={`${td} whitespace-nowrap text-console-ink-2`}><time dateTime={e.createdAt} title={new Date(e.createdAt).toLocaleString()}>{timeAgo(e.createdAt, now)}</time></td>
      <td className={`${td} hidden max-w-[15rem] md:table-cell`}>
        <span className="flex min-w-0 items-center gap-2">
          <ActorIcon actor={e.actor} />
          <span className={`truncate ${a.kind === "intruder" ? "text-[var(--al-red)]" : "text-console-ink"}`} title={e.actor}>{a.name}</span>
        </span>
      </td>
      <td className={td}>
        <span className={`block ${critical ? "font-medium text-[var(--al-red)]" : "text-console-ink"}`}>
          {describe(e)}
          {PLAINTEXT.has(e.action) && <Tag tone="warn" className="ml-2">Plaintext</Tag>}
        </span>
        <span className="mt-0.5 block text-xs text-console-ink-3">
          <span className="md:hidden">{a.name}{project ? " · " : ""}</span>
          {project && <span className="font-console-mono">{project}</span>}
        </span>
      </td>
      <td className={`${td} text-right`}>
        <button type="button" aria-expanded={expanded} onClick={onToggle} className="grid h-7 w-7 place-items-center rounded-md text-console-ink-3 hover:bg-white/5 hover:text-console-ink">
          <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden />
          <span className="sr-only">Details of entry {e.sequence}</span>
        </button>
      </td>
    </tr>
  );
}

function Details({ entry: e, project }: { entry: AuditEntry; project?: string }) {
  const rows: Array<[string, React.ReactNode]> = [
    ["Entry", <span key="s" className="tabular-nums">#{e.sequence}</span>],
    ["Action", <span key="a" className="font-console-mono">{e.action}</span>],
    ["By", <span key="b" className="font-console-mono">{e.actor}</span>],
    ["At", new Date(e.createdAt).toISOString()],
    ...(project ? [["Project", <span key="p" className="font-console-mono">{project}</span>] as [string, React.ReactNode]] : []),
    ...(e.targetId ? [["Target", <span key="t" className="font-console-mono">{e.targetId}</span>] as [string, React.ReactNode]] : []),
    ["Hash", <span key="h" className="break-all font-console-mono">{e.entryHash}</span>],
    ["Previous", <span key="v" className="break-all font-console-mono text-console-ink-3">{e.prevHash}</span>],
  ];
  const meta = Object.keys(e.metadata ?? {}).length ? JSON.stringify(e.metadata, null, 2) : null;
  return (
    <tr className="border-b border-console-line bg-black/20 last:border-b-0">
      <td colSpan={4} className="px-4 pb-4 pt-2">
        <div className="grid gap-4 lg:grid-cols-2">
          <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
            {rows.map(([k, v]) => <Fragment key={k}><dt className="text-console-ink-3">{k}</dt><dd className="min-w-0 text-console-ink-2">{v}</dd></Fragment>)}
          </dl>
          {meta && <pre aria-label="Recorded details" className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-console-line-strong bg-black/30 px-3 py-2.5 font-console-mono text-xs text-console-ink-2">{meta}</pre>}
        </div>
      </td>
    </tr>
  );
}

function ChainReport({ report: r, onClose }: { report: AuditIntegrityReport; onClose: () => void }) {
  const from = r.prunedThroughSequence ? `entry #${r.prunedThroughSequence + 1}` : "the first entry";
  return (
    <div role="status" className={`mb-4 flex items-start gap-3 rounded-xl border px-4 py-3 ${r.valid ? "border-[var(--al-green)]/25 bg-[var(--al-green)]/[0.05]" : "border-[var(--al-red)]/30 bg-[var(--al-red)]/[0.07]"}`}>
      {r.valid ? <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--al-green)]" aria-hidden /> : <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-[var(--al-red)]" aria-hidden />}
      <div className="min-w-0 flex-1">
        <p className="font-medium text-console-ink">
          {r.valid
            ? `All ${r.totalEntries.toLocaleString()} entries check out, from ${from} to the latest.`
            : `The chain breaks at entry #${r.brokenAtSequence}: ${r.reason === "PREV_HASH_MISMATCH" ? "an entry before it was removed or reordered" : "the entry was changed after it was written"}.`}
        </p>
        <p className="mt-0.5 text-xs text-console-ink-3">
          {r.valid
            ? <>Checked just now. Latest hash <span className="font-console-mono">{r.headHash.slice(0, 16)}…</span>{r.prunedThroughSequence ? `; older entries were removed by retention${r.prunedAt ? ` on ${new Date(r.prunedAt).toLocaleDateString()}` : ""}.` : "."}</>
            : "Compare the export with your own copy or SIEM archive to see what changed, and treat the entries after it as unverified."}
        </p>
      </div>
      <button type="button" onClick={onClose} className="text-xs text-console-ink-3 hover:text-console-ink">Dismiss</button>
    </div>
  );
}

const RETENTION = [30, 90, 180, 365, 730, 1095, 2555, 3650];
const daysLabel = (d: number) => (d % 365 === 0 ? `${d / 365} ${d === 365 ? "year" : "years"}` : `${d} days`);

function RetentionSettings({ orgId, canManage, retentionDays, prunedThroughSequence, prunedAt, now, onSaved }: {
  orgId: string; canManage: boolean; retentionDays: number | null; prunedThroughSequence: number | null; prunedAt: string | null; now: number; onSaved: () => void;
}) {
  const { activeOrg, notify } = useConsole();
  const planMax = activeOrg?.quotas.maxAuditRetentionDays ?? 3650;
  const [days, setDays] = useState(retentionDays ?? 365);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (retentionDays) setDays(retentionDays); }, [retentionDays]);
  if (retentionDays === null) return null;

  const options = [...new Set([...RETENTION, retentionDays])].sort((a, b) => a - b);
  const shorter = days < retentionDays;
  const save = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/orgs/${orgId}/audit/retention`, { method: "PATCH", body: JSON.stringify({ auditRetentionDays: days }) });
      notify("ok", `Audit entries are now kept for ${daysLabel(days)}`);
      setConfirm(false);
      onSaved();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="audit-settings" className="mt-10">
      <h2 id="audit-settings" className="mb-3 text-[13px] font-semibold">Settings</h2>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 console-card px-4 py-4">
        <div className="min-w-0 flex-1 basis-72">
          <div className="text-console-ink">Keep entries for</div>
          <p className="mt-0.5 text-xs text-console-ink-3">
            Older entries are removed once an hour, oldest first, and the removal is itself logged. The chain still verifies from the last removed entry.
            {prunedThroughSequence ? ` Entries up to #${prunedThroughSequence} were removed${prunedAt ? ` ${timeAgo(prunedAt, now)}` : ""}.` : ""}
            {!canManage && " Owners can change this."}
            {canManage && planMax < 3650 && <> Your plan keeps entries for up to {daysLabel(planMax)}. <Link href={`${sectionHref("billing")}?upgrade=${planMax < 1095 ? "SHIELD" : "CITADEL"}`} className="text-console-ink-2 underline hover:text-console-ink">Compare plans</Link></>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ConsoleSelect label="Keep entries for" hideLabel value={String(days)} onChange={(v) => setDays(Number(v))} className="w-32"
            options={options.map((d) => ({ id: String(d), textValue: daysLabel(d), label: daysLabel(d), disabled: !canManage || (d > planMax && d > retentionDays) }))} />
          {canManage && <Button size="sm" variant="secondary" isDisabled={busy || days === retentionDays} onPress={() => (shorter ? setConfirm(true) : void save())}>{busy ? "Saving…" : "Save"}</Button>}
        </div>
      </div>
      <FormModal open={confirm} onClose={() => setConfirm(false)} onSubmit={() => void save()} busy={busy} danger
        title={`Keep audit entries for ${daysLabel(days)}?`} submitLabel={`Keep ${daysLabel(days)}`}
        description={`Entries older than ${daysLabel(days)} are deleted within the hour and can't be brought back. Export them first if you need a longer record.`} />
    </section>
  );
}
