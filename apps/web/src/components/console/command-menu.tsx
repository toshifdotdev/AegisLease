"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import { Building2, FolderPlus, Inbox, KeyRound, Layers, LogOut, PanelLeft, Search } from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { KillSwitchMark } from "@/components/brand/kill-switch-mark";
import { parseAccessIntent } from "./access/intent";
import { useConsole } from "./console-context";
import { NAV, SECTIONS, sectionHref } from "./sections";

const ENVS: Array<[EnvironmentName, string]> = [["prod", "Production"], ["staging", "Staging"], ["dev", "Development"]];

const item = "flex h-9 cursor-pointer items-center gap-3 rounded-lg px-3 text-console-ink-2 data-[selected=true]:bg-[#1b3e60] data-[selected=true]:text-console-ink";
const group = "px-1.5 pb-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-console-ink-3";

/** ⌘K: jump to any page, switch project or environment, and run common actions. */
export function CommandMenu({ onToggleSidebar }: { onToggleSidebar: () => void }) {
  const router = useRouter();
  const { overlay, setOverlay, projects, activeProject, setProjectId, setEnv, canManage, signOut, openRequestAccess } = useConsole();
  const run = (fn: () => void) => () => { setOverlay(null); fn(); };
  const [search, setSearch] = useState("");
  useEffect(() => { if (overlay !== "palette") setSearch(""); }, [overlay]);
  // "read-only prod replica 30m" becomes a pre-filled access request.
  const intent = activeProject ? parseAccessIntent(search, activeProject.databaseTargets ?? []) : null;

  return (
    <Command.Dialog
      open={overlay === "palette"}
      onOpenChange={(o) => setOverlay(o ? "palette" : null)}
      label="Command menu"
      loop
      overlayClassName="fixed inset-0 z-[100000] bg-black/55 backdrop-blur-[2px] console-fade-in"
      contentClassName="fixed left-1/2 top-[14vh] z-[100001] w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-console-line-strong bg-console-panel font-console text-sm text-console-ink shadow-[0_30px_80px_-20px_rgba(0,0,0,.8)] console-pop-in"
    >
      <div className="flex h-14 items-center gap-3 border-b border-console-line px-4">
        <Search className="h-4 w-4 text-[var(--al-accent)]" aria-hidden />
        <Command.Input value={search} onValueChange={setSearch} placeholder="Search, or type a request like “read-only prod replica 30m”" className="flex-1 bg-transparent text-sm outline-none placeholder:text-console-ink-3" />
        <kbd className="rounded border border-console-line-strong px-1.5 text-[11px] text-console-ink-3">esc</kbd>
      </div>
      <Command.List className="max-h-[min(440px,60vh)] overflow-y-auto pb-2">
        {!intent && <Command.Empty className="py-10 text-center text-console-ink-3">No pages or actions match.</Command.Empty>}

        {intent && (
          <Command.Group heading="Request access" className={group} forceMount>
            <Command.Item forceMount value={`request-intent ${search}`} onSelect={run(() => openRequestAccess(intent))} className={item}>
              <KeyRound className="h-4 w-4 text-[var(--al-accent)]" aria-hidden />
              <span className="min-w-0 flex-1 truncate">Request {intent.summary.charAt(0).toLowerCase()}{intent.summary.slice(1)}</span>
              <kbd className="text-[11px] text-console-ink-3">↵</kbd>
            </Command.Item>
          </Command.Group>
        )}

        <Command.Group heading="Go to" className={group}>
          {NAV.flatMap((g) => g.items).map((id) => {
            const s = SECTIONS[id];
            return (
              <Command.Item key={id} value={`go ${s.label} ${s.keywords.join(" ")}`} onSelect={run(() => router.push(sectionHref(id)))} className={item}>
                <s.icon className="h-4 w-4 text-console-ink-3" aria-hidden />{s.label}
              </Command.Item>
            );
          })}
        </Command.Group>

        <Command.Group heading="Actions" className={group}>
          <Command.Item value="open inbox notifications" onSelect={run(() => setOverlay("inbox"))} className={item}>
            <Inbox className="h-4 w-4 text-console-ink-3" aria-hidden />Open Inbox
          </Command.Item>
          {activeProject && (
            <Command.Item value="request access break glass jit approval" onSelect={run(() => openRequestAccess())} className={item}>
              <KeyRound className="h-4 w-4 text-console-ink-3" aria-hidden />Request access…
            </Command.Item>
          )}
          {canManage && (
            <Command.Item value="create new project" onSelect={() => setOverlay("newProject")} className={item}>
              <FolderPlus className="h-4 w-4 text-console-ink-3" aria-hidden />Create project
            </Command.Item>
          )}
          <Command.Item value="create new workspace organization" onSelect={() => setOverlay("newOrg")} className={item}>
            <Building2 className="h-4 w-4 text-console-ink-3" aria-hidden />Create workspace
          </Command.Item>
          <Command.Item value="toggle collapse sidebar" onSelect={run(onToggleSidebar)} className={item}>
            <PanelLeft className="h-4 w-4 text-console-ink-3" aria-hidden />Toggle sidebar<kbd className="ml-auto text-[11px] text-console-ink-3">[</kbd>
          </Command.Item>
        </Command.Group>

        <Command.Group heading="Environment" className={group}>
          {ENVS.map(([env, label]) => (
            <Command.Item key={env} value={`environment switch ${env} ${label}`} onSelect={run(() => setEnv(env))} className={item}>
              <i className="ml-1 mr-1 inline-block h-2 w-2 rounded-full" style={{ background: `var(--al-env-${env})` }} aria-hidden />Switch to {label}
            </Command.Item>
          ))}
        </Command.Group>

        {projects.length > 1 && (
          <Command.Group heading="Projects" className={group}>
            {projects.filter((p) => p.id !== activeProject?.id).map((p) => (
              <Command.Item key={p.id} value={`project ${p.name} ${p.description ?? ""}`} onSelect={run(() => setProjectId(p.id))} className={item}>
                <Layers className="h-4 w-4 text-console-ink-3" aria-hidden /><span className="font-console-mono text-xs">{p.name}</span>
              </Command.Item>
            ))}
          </Command.Group>
        )}

        <Command.Group heading="Account" className={group}>
          <Command.Item value="sign out log out" onSelect={run(signOut)} className={item}>
            <LogOut className="h-4 w-4 text-console-ink-3" aria-hidden />Sign out
          </Command.Item>
        </Command.Group>

        {activeProject && (
          <Command.Group heading="Danger" className={group}>
            <Command.Item value="kill switch revoke all access emergency" onSelect={() => setOverlay("kill")} className={`${item} group text-[var(--al-red)] data-[selected=true]:text-[var(--al-red)]`}>
              <KillSwitchMark className="h-4 w-4" />Run kill switch on {activeProject.name}
            </Command.Item>
          </Command.Group>
        )}
      </Command.List>
    </Command.Dialog>
  );
}
