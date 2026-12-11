"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@heroui/react";
import { KeyRound, Plus, Search } from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { useServerNow } from "@/lib/server-clock";
import { useConsole } from "../console-context";
import { PageHeader } from "../section-page";
import { sectionHref } from "../sections";
import { ConsoleSelect, EnvDot, Segmented } from "../ui";
import { useProjectLeases } from "../use-attention";
import { ConnectorsPanel } from "./connectors";
import { DatabasesTable, RegisterDatabaseDialog } from "./databases";
import { IssueLeaseDialog } from "./issue-lease-dialog";
import { isLive } from "./lease-model";
import { LeaseTable } from "./lease-table";

type Tab = "leases" | "databases";
type EnvFilter = "all" | EnvironmentName;

/** Database leases: who holds access now, what ended, and the databases behind them. */
export function LeasesPage() {
  const { activeProject, canManage } = useConsole();
  const leasesQuery = useProjectLeases();
  const now = useServerNow();

  const [tab, setTabState] = useState<Tab>("leases");
  const [status, setStatus] = useState<"live" | "ended">("live");
  const [envFilter, setEnvFilter] = useState<EnvFilter>("all");
  const [targetFilter, setTargetFilter] = useState("all");

  // ?view=databases and ?target=<id> (links from the Overview) are read once after mount.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("view") === "databases") setTabState("databases");
    const target = params.get("target");
    if (target) setTargetFilter(target);
  }, []);
  const setTab = (t: Tab) => {
    setTabState(t);
    window.history.replaceState(null, "", t === "databases" ? `${sectionHref("leases")}?view=databases` : sectionHref("leases"));
  };
  const [search, setSearch] = useState("");
  const [issueFor, setIssueFor] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);

  const targets = useMemo(() => (activeProject?.databaseTargets ?? []).filter((t) => !t.isSandbox), [activeProject]);
  // Proxy tokens have their own page.
  const all = useMemo(() => (leasesQuery.data ?? []).filter((l) => l.type !== "SCOPED_PROXY"), [leasesQuery.data]);
  const live = all.filter(isLive);
  const ended = all.filter((l) => !isLive(l));

  const q = search.trim().toLowerCase();
  const shown = (status === "live" ? live : ended).filter((l) =>
    (envFilter === "all" || l.environment.name === envFilter) &&
    (targetFilter === "all" || l.databaseTargetId === targetFilter) &&
    (!q || [l.issuedTo, l.pgRoleName, l.databaseTarget?.name, l.grantedRole].some((v) => v?.toLowerCase().includes(q))));
  const sorted = status === "live"
    ? [...shown].sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt))
    : shown;

  if (!activeProject) {
    return (
      <>
        <PageHeader id="leases" />
        <p className="rounded-xl border border-dashed border-console-line-strong px-6 py-14 text-center text-console-ink-3">Create or pick a project to manage its database access.</p>
      </>
    );
  }

  return (
    <>
      <PageHeader
        id="leases"
        actions={
          <div className="flex items-center gap-2">
            {canManage && <Button size="sm" variant="secondary" onPress={() => setRegistering(true)}><Plus className="h-3.5 w-3.5" />Register database</Button>}
            <Button size="sm" variant="primary" onPress={() => setIssueFor("")}><KeyRound className="h-3.5 w-3.5" />Issue lease</Button>
          </div>
        }
      />

      <div role="tablist" aria-label="Database leases" className="mb-4 flex gap-5 border-b border-console-line">
        {([["leases", "Leases", live.length], ["databases", "Databases", targets.length]] as const).map(([id, label, n]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`relative -mb-px flex h-9 items-center gap-1.5 border-b-2 font-medium transition-colors ${tab === id ? "border-[var(--al-accent)] text-console-ink" : "border-transparent text-console-ink-3 hover:text-console-ink-2"}`}>
            {label}<span className="text-xs tabular-nums text-console-ink-3">{n}</span>
          </button>
        ))}
      </div>

      {tab === "leases" ? (
        <section role="tabpanel" aria-label="Leases">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Segmented label="Lease status" value={status} onChange={setStatus}
              options={[{ id: "live", label: "Live", count: live.length }, { id: "ended", label: "Ended", count: ended.length }]} />
            <Segmented label="Environment" value={envFilter} onChange={setEnvFilter}
              options={[{ id: "all", label: "All" }, ...(["prod", "staging", "dev"] as EnvironmentName[]).map((e) => ({ id: e, label: <><EnvDot env={e} />{e === "prod" ? "Prod" : e === "staging" ? "Staging" : "Dev"}</> }))]} />
            <ConsoleSelect hideLabel label="Database" value={targetFilter} onChange={setTargetFilter} className="w-56"
              options={[{ id: "all", textValue: "All databases", label: "All databases" }, ...targets.map((t) => ({ id: t.id, textValue: t.name, label: <span className="flex items-center gap-2"><EnvDot env={t.environmentName} /><span className="font-console-mono text-xs">{t.name}</span></span> }))]} />
            <label className="relative ml-auto w-full sm:w-64">
              <span className="sr-only">Filter leases</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-console-ink-3" aria-hidden />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Person, agent or login"
                className="h-9 w-full rounded-lg border border-console-line-strong bg-transparent pl-8 pr-3 outline-none placeholder:text-console-ink-3 focus:border-[var(--al-accent)]" />
            </label>
          </div>
          <div className="overflow-hidden console-card">
            {leasesQuery.isLoading ? (
              <div className="space-y-px" role="status" aria-label="Loading leases">{[0, 1, 2, 3].map((i) => <div key={i} className="h-14 animate-pulse bg-white/[0.02]" />)}</div>
            ) : leasesQuery.isError ? (
              <p role="alert" className="px-4 py-10 text-center text-console-ink-2">Leases could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void leasesQuery.refetch()}>Try again</button></p>
            ) : (
              <LeaseTable label={status === "live" ? "Live leases" : "Ended leases"} leases={sorted} now={now} mode={status}
                emptyText={status === "live"
                  ? (live.length ? "No live leases match these filters." : "Nobody has database access right now.")
                  : (ended.length ? "No ended leases match these filters." : "No lease has ended yet.")} />
            )}
          </div>
        </section>
      ) : (
        <section role="tabpanel" aria-label="Databases">
          <DatabasesTable targets={targets} leases={all} onIssue={(id) => setIssueFor(id)}
            historyLoading={leasesQuery.isPending} historyError={leasesQuery.isError}
            historyPartial={(leasesQuery.data?.length ?? 0) >= 200} retryHistory={() => void leasesQuery.refetch()} />
          <ConnectorsPanel />
        </section>
      )}

      <IssueLeaseDialog open={issueFor !== null} initialTargetId={issueFor || undefined} onClose={() => setIssueFor(null)} />
      <RegisterDatabaseDialog open={registering} onClose={() => setRegistering(false)} />
    </>
  );
}
