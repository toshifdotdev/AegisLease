"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, Database, Flame, FolderPlus, KeyRound, Plus } from "lucide-react";
import { Button } from "@heroui/react";
import { useServerNow } from "@/lib/server-clock";
import type { DatabaseTargetSummary, LeaseRecord } from "@/components/dashboard/types";
import { useConsole } from "@/components/console/console-context";
import { PageHeader } from "@/components/console/section-page";
import { sectionHref } from "@/components/console/sections";
import { EnvDot } from "@/components/console/ui";
import { useAttention, useProjectLeases } from "@/components/console/use-attention";
import { RegisterDatabaseDialog } from "@/components/console/leases/databases";
import { eligibleTargets, IssueLeaseDialog } from "@/components/console/leases/issue-lease-dialog";
import { ENV_LABEL, formatDuration, formatLength, isLive, secondsLeft } from "@/components/console/leases/lease-model";
import { horizonFor, LeaseTable } from "@/components/console/leases/lease-table";

/** Overview: what has access right now in the selected environment, and what needs a person. */
export default function OverviewPage() {
  const { activeOrg, activeProject, projectsStatus, projectsError, reloadProjects, env, canManage, setOverlay } = useConsole();
  const leasesQuery = useProjectLeases();
  const now = useServerNow();
  const [picked, setPicked] = useState("");
  const [issueFor, setIssueFor] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);

  const targets = useMemo(() => eligibleTargets(activeProject?.databaseTargets, env), [activeProject, env]);
  const liveOn = useMemo(() => {
    const by = new Map<string, LeaseRecord[]>();
    for (const l of leasesQuery.data ?? []) {
      if (l.type !== "POSTGRES_DYNAMIC" || !isLive(l) || !l.databaseTargetId) continue;
      by.set(l.databaseTargetId, [...(by.get(l.databaseTargetId) ?? []), l]);
    }
    for (const list of by.values()) list.sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
    return by;
  }, [leasesQuery.data]);
  const selected = targets.find((t) => t.id === picked) ?? targets[0];

  let body: React.ReactNode;
  if (!activeOrg) {
    body = <Empty icon={FolderPlus} title="You don't have a workspace yet" text="Create one to invite your team and connect your first database." action={<Button size="sm" variant="primary" onPress={() => setOverlay("newOrg")}>Create workspace</Button>} />;
  } else if (projectsStatus === "loading") {
    body = <div className="space-y-2" role="status" aria-label="Loading projects">{[0, 1, 2].map((i) => <div key={i} className="h-14 animate-pulse rounded-lg bg-white/[0.03]" />)}</div>;
  } else if (projectsStatus === "error") {
    body = <div role="alert" className="rounded-lg border border-[var(--al-red)]/25 bg-[var(--al-red)]/5 px-4 py-3">{projectsError ?? "Projects could not be loaded."} <button type="button" className="underline" onClick={() => void reloadProjects()}>Retry</button></div>;
  } else if (!activeProject) {
    body = <Empty icon={FolderPlus} title="This workspace has no projects yet" text={canManage ? "A project holds the secrets and databases for one app or service." : "A workspace admin can create a project."} action={canManage ? <Button size="sm" variant="primary" onPress={() => setOverlay("newProject")}><Plus className="h-3.5 w-3.5" />Create project</Button> : undefined} />;
  } else {
    body = (
      <section aria-labelledby="dbs">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id="dbs" className="flex items-center gap-2 font-semibold">
            <EnvDot env={env} className="h-2 w-2" />
            Databases in {ENV_LABEL[env]}
          </h2>
          <Link href={sectionHref("leases")} className="flex items-center gap-1 text-console-ink-2 hover:text-console-ink">All leases<ArrowRight className="h-3.5 w-3.5" /></Link>
        </div>
        {targets.length === 0 ? (
          <Empty icon={Database} title={`No databases in ${ENV_LABEL[env]} yet`}
            text={canManage ? "Register a PostgreSQL database to start issuing logins that end on their own." : "A workspace admin can register one."}
            action={canManage ? <Button size="sm" variant="primary" onPress={() => setRegistering(true)}><Plus className="h-3.5 w-3.5" />Register database</Button> : undefined} />
        ) : (
          <div className="overflow-hidden console-card">
            <DatabaseStrip targets={targets} selectedId={selected?.id} liveOn={liveOn} now={now} onPick={setPicked} />
            {selected && (
              <SelectedDatabase target={selected} leases={liveOn.get(selected.id) ?? []} now={now} loading={leasesQuery.isLoading}
                onIssue={() => setIssueFor(selected.id)} />
            )}
          </div>
        )}
      </section>
    );
  }

  return (
    <>
      <PageHeader id="overview" />
      <AttentionBanner />
      {body}
      <IssueLeaseDialog open={issueFor !== null} initialTargetId={issueFor || undefined} onClose={() => setIssueFor(null)} />
      <RegisterDatabaseDialog open={registering} onClose={() => setRegistering(false)} />
    </>
  );
}

/** The single most urgent thing, if any. Everything else waits in the Inbox. */
function AttentionBanner() {
  const { actionable } = useAttention();
  const { setOverlay } = useConsole();
  const top = actionable.find((i) => i.severity === "critical") ?? actionable.find((i) => i.kind === "unconfirmed_revocation");
  if (!top) return null;
  const critical = top.severity === "critical";
  const Icon = critical ? Flame : AlertTriangle;
  const more = actionable.length - 1;
  return (
    <div role="status" className={`mb-6 flex items-center gap-3 rounded-lg border px-4 py-2.5 ${critical ? "border-[var(--al-red)]/30 bg-[var(--al-red)]/[0.06]" : "border-brand-amber/25 bg-brand-amber/[0.05]"}`}>
      <Icon className={`h-4 w-4 shrink-0 ${critical ? "text-[var(--al-red)]" : "text-brand-amber"}`} aria-hidden />
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="font-medium">{top.title}</span>
        <span className="mt-0.5 block text-xs text-console-ink-2">{top.detail}</span>
      </p>
      <button type="button" onClick={() => setOverlay("inbox")} className="shrink-0 rounded-md border border-current/25 px-2.5 py-1 font-medium text-console-ink hover:bg-white/5">
        {more > 0 ? `Review · ${more} more` : "Review"}
      </button>
    </div>
  );
}

function DatabaseStrip({ targets, selectedId, liveOn, now, onPick }: {
  targets: DatabaseTargetSummary[]; selectedId?: string; liveOn: Map<string, LeaseRecord[]>; now: number; onPick: (id: string) => void;
}) {
  const move = (e: React.KeyboardEvent, i: number) => {
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : -1;
    if (next < 0 || next >= targets.length) return;
    e.preventDefault();
    onPick(targets[next]!.id);
    (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };
  return (
    <div role="tablist" aria-label="Databases" className="flex overflow-x-auto border-b border-console-line">
      {targets.map((t, i) => {
        const on = t.id === selectedId;
        const live = liveOn.get(t.id) ?? [];
        const next = live[0];
        return (
          <button key={t.id} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1}
            onClick={() => onPick(t.id)} onKeyDown={(e) => move(e, i)}
            className={`relative min-w-[200px] flex-1 border-r border-console-line px-4 py-3 text-left transition-colors last:border-r-0 ${on ? "bg-white/[0.03]" : "hover:bg-white/[0.025]"}`}>
            {on && <span className="absolute inset-x-0 top-0 h-0.5" style={{ background: "var(--al-brand-gradient)" }} aria-hidden />}
            <span className={`block truncate font-console-mono text-xs ${on ? "text-console-ink" : "text-console-ink-2"}`}>{t.name}</span>
            <span className="mt-1 flex items-center gap-2 text-xs text-console-ink-3">
              <span className={live.length ? "text-console-ink-2" : undefined}><b className="font-medium tabular-nums">{live.length}</b> live</span>
              {next && <><span aria-hidden>·</span><span className="truncate">next ends in {formatDuration(secondsLeft(next, now))}</span></>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function SelectedDatabase({ target, leases, now, loading, onIssue }: {
  target: DatabaseTargetSummary; leases: LeaseRecord[]; now: number; loading: boolean; onIssue: () => void;
}) {
  const { canManage, openRequestAccess } = useConsole();
  const horizon = horizonFor(Math.max(0, ...leases.map((l) => secondsLeft(l, now))));
  const roles = target.roles?.length ?? 0;
  return (
    <div role="tabpanel" aria-label={target.name}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p className="text-console-ink-2 [overflow-wrap:anywhere]">
          PostgreSQL · schema <span className="font-console-mono text-xs">{target.defaultSchema}</span> · leases up to {formatLength(target.maxLeaseTtlSeconds)}
          {roles > 0 && <> · {roles} approved role{roles === 1 ? "" : "s"}</>}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`${sectionHref("leases")}?target=${encodeURIComponent(target.id)}`} className="text-console-ink-2 hover:text-console-ink">History</Link>
          {/* Admins issue directly; everyone else can also ask for more than their role allows. */}
          {!canManage && (
            <Button size="sm" variant="ghost" onPress={() => openRequestAccess({ environment: target.environmentName ?? undefined, databaseTargetId: target.id, leaseType: "POSTGRES_DYNAMIC" })}>
              Request access
            </Button>
          )}
          <Button size="sm" variant="primary" onPress={onIssue}><KeyRound className="h-3.5 w-3.5" />Issue lease</Button>
        </div>
      </div>
      <div className="border-t border-console-line">
        {loading ? (
          <div className="space-y-px" role="status" aria-label="Loading leases">{[0, 1].map((i) => <div key={i} className="h-14 animate-pulse bg-white/[0.02]" />)}</div>
        ) : (
          <LeaseTable label={`Live leases on ${target.name}`} leases={leases} now={now} mode="live" showDatabase={false} horizon={horizon}
            emptyText={<>Nobody has access to <span className="font-console-mono text-xs text-console-ink-2">{target.name}</span> right now.</>} />
        )}
      </div>
    </div>
  );
}

function Empty({ icon: Icon, title, text, action }: { icon: React.ComponentType<{ className?: string }>; title: string; text: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-console-line-strong px-6 py-14 text-center">
      <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/[0.04] text-console-ink-2"><Icon className="h-5 w-5" /></span>
      <p className="mt-4 font-medium">{title}</p>
      <p className="mt-1 max-w-sm text-console-ink-3">{text}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
