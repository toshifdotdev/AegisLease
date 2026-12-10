"use client";

import Link from "next/link";
import { ArrowRight, Database, FolderPlus, Plus } from "lucide-react";
import { Button } from "@heroui/react";
import { useConsole } from "@/components/console/console-context";
import { PageHeader } from "@/components/console/section-page";
import { sectionHref } from "@/components/console/sections";

const ENV_LABEL = { dev: "Development", staging: "Staging", prod: "Production" } as const;

/**
 * Overview. Phase 1 keeps the previous content (databases in the selected
 * environment) inside the new shell; Phase 2 replaces it with the database
 * strip and live grants.
 */
export default function OverviewPage() {
  const { activeOrg, activeProject, projectsStatus, projectsError, reloadProjects, env, canManage, setOverlay } = useConsole();
  const targets = (activeProject?.databaseTargets ?? []).filter((t) => !t.isSandbox && t.environmentName === env);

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
      <section aria-labelledby="dbs" className="overflow-hidden rounded-xl border border-console-line bg-console-panel">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 id="dbs" className="flex items-center gap-2 font-semibold">
            <i className="inline-block h-2 w-2 rounded-full" style={{ background: `var(--al-env-${env})` }} aria-hidden />
            Databases in {ENV_LABEL[env]}
          </h2>
          <Link href={sectionHref("leases")} className="flex items-center gap-1 text-console-ink-2 hover:text-console-ink">Database leases<ArrowRight className="h-3.5 w-3.5" /></Link>
        </div>
        {targets.length ? (
          <ul className="divide-y divide-console-line border-t border-console-line">
            {targets.map((t) => (
              <li key={t.id}>
                {t.disconnectRequestedAt ? (
                  <div className="flex items-center gap-3 px-4 py-3 text-console-ink-3"><Database className="h-4 w-4" aria-hidden /><span className="flex-1 font-console-mono text-xs">{t.name}</span>Disconnect pending</div>
                ) : (
                  <Link href={`${sectionHref("leases")}?target=${encodeURIComponent(t.id)}`} className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/[0.02]">
                    <Database className="h-4 w-4 text-console-ink-3" aria-hidden />
                    <span className="min-w-0 flex-1 truncate font-console-mono text-xs">{t.name}</span>
                    <span className="shrink-0 text-console-ink-3"><span className="hidden sm:inline">PostgreSQL · </span>schema {t.defaultSchema}</span>
                    <ArrowRight className="h-3.5 w-3.5 text-console-ink-3 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="border-t border-console-line px-4 py-8 text-center text-console-ink-3">
            No databases in {ENV_LABEL[env]} yet. {canManage ? <Link href={sectionHref("leases")} className="text-[var(--al-accent)] hover:underline">Register one</Link> : "A workspace admin can register one."}
          </p>
        )}
      </section>
    );
  }

  return (
    <>
      <PageHeader id="overview" />
      {body}
    </>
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
