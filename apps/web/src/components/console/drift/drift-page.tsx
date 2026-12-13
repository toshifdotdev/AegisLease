"use client";

import { EmptyMark } from "../empty-mark";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, Plus, Search } from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import { useServerNow } from "@/lib/server-clock";
import type { DriftCell, DriftComparisonReport } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { ENV_LABEL, timeAgo } from "../leases/lease-model";
import { SecretDialog } from "../secrets/secret-dialogs";
import { useSecretAccess } from "../secrets/use-secrets";
import { PageHeader } from "../section-page";
import { sectionHref } from "../sections";
import { EnvDot, fieldClass, Segmented } from "../ui";

const ENVS: EnvironmentName[] = ["prod", "staging", "dev"];
const SHORT: Record<EnvironmentName, string> = { prod: "Prod", staging: "Staging", dev: "Dev" };
const th = "px-2.5 py-2.5 text-left text-xs font-medium text-console-ink-3 first:pl-4 sm:px-4";
const td = "px-2.5 py-3 align-top first:pl-4 sm:px-4";

type Filter = "missing" | "all";
type Row = DriftComparisonReport["matrix"][number];

/** Which keys exist in which environment. Built from metadata only; no value is decrypted. */
export function DriftPage() {
  const { activeProject, setEnv } = useConsole();
  const router = useRouter();
  const now = useServerNow(60_000);
  // Writing needs a developer role, or admin in production.
  const access: Record<EnvironmentName, boolean> = {
    prod: useSecretAccess("prod").canUse, staging: useSecretAccess("staging").canUse, dev: useSecretAccess("dev").canUse,
  };
  const report = useQuery({
    queryKey: ["secret-drift", activeProject?.id],
    enabled: Boolean(activeProject),
    queryFn: () => apiFetch<DriftComparisonReport>(`/api/projects/${activeProject!.id}/secrets/compare`),
  });
  const [filter, setFilter] = useState<Filter | null>(null);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState<{ key: string; env: EnvironmentName } | null>(null);

  const data = report.data;
  // Start on the gaps when there are any.
  const view: Filter = filter ?? (data && data.driftCount === 0 ? "all" : "missing");
  const q = search.trim().toLowerCase();
  const rows = useMemo(() => (data?.matrix ?? []).filter((r) => (view === "all" || !r.presentInAll) && (!q || r.key.toLowerCase().includes(q))), [data, view, q]);

  const open = (key: string, env: EnvironmentName) => {
    setEnv(env);
    router.push(`${sectionHref("vault")}?q=${encodeURIComponent(key)}`);
  };

  if (!activeProject) {
    return (
      <>
        <PageHeader id="drift" />
        <p className="rounded-xl border border-dashed border-console-line-strong px-6 py-14 text-center text-console-ink-3">Create or pick a project to compare its environments.</p>
      </>
    );
  }

  return (
    <>
      <PageHeader id="drift" />

      {data && data.totalUniqueKeys > 0 && <Summary report={data} />}

      {data && data.totalUniqueKeys > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <Segmented label="Which keys" value={view} onChange={setFilter} options={[
            { id: "missing", label: "Missing somewhere", count: data.driftCount },
            { id: "all", label: "All keys", count: data.totalUniqueKeys },
          ]} />
          <label className="relative">
            <span className="sr-only">Search keys</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-console-ink-3" aria-hidden />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Key" className={`${fieldClass} h-8 w-56 pl-8 text-[13px]`} />
          </label>
        </div>
      )}

      <div className="overflow-hidden console-card">
        {report.isLoading ? (
          <div className="space-y-px" role="status" aria-label="Comparing environments">{[0, 1, 2, 3].map((i) => <div key={i} className="h-14 animate-pulse bg-white/[0.02]" />)}</div>
        ) : report.isError ? (
          <p role="alert" className="px-4 py-10 text-center text-console-ink-2">
            Environments could not be compared. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void report.refetch()}>Try again</button>
          </p>
        ) : !data?.totalUniqueKeys ? (
          <div className="px-6 py-9 text-center">
            <EmptyMark kind="drift" />
            <p className="text-console-ink-2">No secrets in {activeProject.name} yet.</p>
            <p className="mt-1 text-console-ink-3">Add some under <Link href={sectionHref("vault")} className="text-[var(--al-accent)] hover:underline">Secrets</Link> and this page shows where each key is missing.</p>
          </div>
        ) : !rows.length ? (
          view === "missing" && !q ? (
            <p className="flex items-center justify-center gap-2 px-6 py-12 text-console-ink-2"><CircleCheck className="h-4 w-4 text-[var(--al-green)]" aria-hidden />Every key exists in all three environments.</p>
          ) : <p className="px-6 py-12 text-center text-console-ink-3">No keys match “{search.trim()}”.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse text-[13px]" aria-label="Keys by environment">
              <thead>
                <tr className="border-b border-console-line">
                  <th scope="col" className={th}>Key</th>
                  {ENVS.map((e) => (
                    <th key={e} scope="col" className={`${th} sm:w-[22%]`}>
                      <span className="flex items-center gap-2"><EnvDot env={e} /><span className="sm:hidden">{SHORT[e]}</span><span className="hidden sm:inline">{ENV_LABEL[e]}</span></span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-b border-console-line last:border-b-0 hover:bg-white/[0.025]">
                    <th scope="row" className={`${td} max-w-[7.5rem] text-left font-normal sm:max-w-none`}>
                      <span className="block truncate font-console-mono text-xs font-medium text-console-ink" title={r.key}>{r.key}</span>
                    </th>
                    {ENVS.map((e) => (
                      <td key={e} className={td}>
                        <Cell row={r} env={e} cell={r[e]} now={now} canAdd={access[e]} onOpen={() => open(r.key, e)} onAdd={() => setAdding({ key: r.key, env: e })} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-console-ink-3">
        Built from key names and change dates only; no value is decrypted. Version numbers count each environment&apos;s own changes, so v3 in one and v1 in another doesn&apos;t mean either is behind.
      </p>

      <SecretDialog env={adding?.env ?? "dev"} editing={null} existing={[]} open={!!adding} initialKey={adding?.key} onClose={() => setAdding(null)} />
    </>
  );
}

function Summary({ report: r }: { report: DriftComparisonReport }) {
  const gaps = ENVS.filter((e) => r.missingByEnvironment[e]?.length).map((e) => `${r.missingByEnvironment[e].length} not in ${ENV_LABEL[e]}`);
  return (
    <p className="mb-4 text-console-ink-2">
      {r.driftCount === 0
        ? <>All <span className="tabular-nums text-console-ink">{r.totalUniqueKeys}</span> keys exist in every environment.</>
        : <><span className="tabular-nums text-console-ink">{r.driftCount}</span> of <span className="tabular-nums">{r.totalUniqueKeys}</span> keys are missing somewhere: {gaps.join(", ")}.</>}
    </p>
  );
}

function Cell({ row, env, cell, now, canAdd, onOpen, onAdd }: {
  row: Row; env: EnvironmentName; cell: DriftCell; now: number; canAdd: boolean; onOpen: () => void; onAdd: () => void;
}) {
  if (cell.exists) {
    return (
      <button type="button" onClick={onOpen} aria-label={`Open ${row.key} in ${ENV_LABEL[env]}`} className="group block text-left">
        <span className="tabular-nums text-console-ink group-hover:underline">v{cell.version}</span>
        {cell.updatedAt && <span className="mt-0.5 block text-xs text-console-ink-3">{timeAgo(cell.updatedAt, now)}</span>}
      </button>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-brand-amber">Missing</span>
      {canAdd && (
        <button type="button" onClick={onAdd} aria-label={`Add ${row.key} to ${ENV_LABEL[env]}`}
          className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-console-ink-3 hover:bg-white/5 hover:text-console-ink">
          <Plus className="h-3 w-3" aria-hidden />Add
        </button>
      )}
    </span>
  );
}
