"use client";

import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { Button, Dropdown, Tooltip } from "@heroui/react";
import { Check, ChevronsUpDown, Inbox, PanelLeft, Plus, Search } from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { KillSwitchMark } from "@/components/brand/kill-switch-mark";
import { useConsole } from "./console-context";
import { SECTIONS, sectionFromPath } from "./sections";
import { useAttention } from "./use-attention";

const ENVS: Array<[EnvironmentName, string, string]> = [["prod", "Production", "Prod"], ["staging", "Staging", "Staging"], ["dev", "Development", "Dev"]];

export function Topbar({ onOpenMobileNav, onToggleSidebar, collapsed }: { onOpenMobileNav: () => void; onToggleSidebar: () => void; collapsed: boolean }) {
  const section = SECTIONS[sectionFromPath(usePathname())];
  const { activeProject, setOverlay } = useConsole();
  // Informational items (such as drift) are listed in the Inbox but not counted.
  const { actionable: items } = useAttention();

  const showEnv = section.usesEnvironment && !!activeProject;

  return (
    <div className="sticky top-0 z-30 border-b border-console-line bg-console-surface/80 backdrop-blur-xl backdrop-saturate-150">
      <header className="flex h-[52px] shrink-0 items-center gap-1.5 px-3 sm:px-4">
        <button type="button" onClick={onOpenMobileNav} aria-label="Open navigation" aria-controls="console-navigation"
          className="grid h-8 w-8 place-items-center rounded-lg text-console-ink-3 transition-colors hover:bg-white/5 hover:text-console-ink lg:hidden">
          <PanelLeft className="h-4 w-4" strokeWidth={1.8} />
        </button>
        <Tooltip delay={400}>
          <Button isIconOnly size="sm" variant="ghost" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onPress={onToggleSidebar}
            className="hidden h-8 w-8 min-w-8 text-console-ink-3 lg:inline-flex">
            <PanelLeft className="h-4 w-4" strokeWidth={1.8} />
          </Button>
          <Tooltip.Content placement="bottom start">{collapsed ? "Expand sidebar" : "Collapse sidebar"} <kbd className="ml-1.5 rounded border border-white/15 px-1 text-[10px]">[</kbd></Tooltip.Content>
        </Tooltip>
        <span className="mx-1 hidden h-4 w-px bg-console-line-strong lg:block" aria-hidden />

        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1">
          <ProjectSwitcher />
          <Slash />
          <span className="hidden truncate font-medium text-console-ink-2 sm:inline" aria-current="page">{section.label}</span>
        </nav>

        {showEnv && <EnvironmentSwitch className="ml-2 hidden sm:flex" />}

        <div className="flex-1" />

        <button type="button" onClick={() => setOverlay("palette")} aria-label="Search"
          className="group flex h-8 items-center gap-2 rounded-lg border border-console-line bg-white/[0.025] px-2.5 text-console-ink-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] transition-colors hover:border-console-line-strong hover:bg-white/[0.04] hover:text-console-ink-2 md:w-64">
          <Search className="h-3.5 w-3.5" aria-hidden />
          <span className="hidden md:inline">Search or jump to…</span>
          <kbd className="ml-auto hidden rounded-[5px] border border-console-line-strong bg-black/20 px-1.5 font-console text-[11px] leading-[18px] text-console-ink-3 md:inline">⌘K</kbd>
        </button>

        <button type="button" onClick={() => setOverlay("inbox")} aria-label={`Inbox, ${items.length} item${items.length === 1 ? "" : "s"}`}
          className="relative ml-1 grid h-8 w-8 place-items-center rounded-lg text-console-ink-2 transition-colors hover:bg-white/5 hover:text-console-ink">
          <Inbox className="h-4 w-4" strokeWidth={1.8} aria-hidden />
          {items.length > 0 && (
            <span key={items.length} className="console-badge-in absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--al-accent-fill)] px-1 text-[10px] font-semibold tabular-nums leading-none text-white shadow-[0_0_0_2px_var(--al-surface)]">
              {items.length}
            </span>
          )}
        </button>

        {activeProject && (
          <Tooltip delay={300}>
            <Button isIconOnly size="sm" variant="ghost" aria-label="Kill switch" onPress={() => setOverlay("kill")}
              className="group ml-0.5 h-8 w-8 min-w-8 border border-[var(--al-red)]/25 bg-[var(--al-red)]/[0.06] text-[var(--al-red)] hover:bg-[var(--al-red)]/15">
              <KillSwitchMark className="h-4 w-4" />
            </Button>
            <Tooltip.Content placement="bottom end">Kill switch · revoke all access in {activeProject.name}</Tooltip.Content>
          </Tooltip>
        )}
      </header>
      {/* Phones: the environment gets its own row so the project name and kill switch stay visible. */}
      {showEnv && <div className="px-3 pb-2 sm:hidden"><EnvironmentSwitch pill="env-pill-mobile" className="flex w-full [&>button]:flex-1 [&>button]:justify-center" /></div>}
    </div>
  );
}

const Slash = () => (
  <svg viewBox="0 0 16 24" className="hidden h-5 w-3 shrink-0 text-console-line-strong sm:block" aria-hidden>
    <path d="M11 3 5 21" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" fill="none" />
  </svg>
);

/** The project's initial on a quiet tile, so the switcher reads as a place, not a label. */
function ProjectTile({ name }: { name: string }) {
  return (
    <span aria-hidden className="grid h-5 w-5 shrink-0 place-items-center rounded-[5px] bg-white/[0.06] text-[10px] font-semibold uppercase text-console-ink-2 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]">
      {name.charAt(0)}
    </span>
  );
}

function ProjectSwitcher() {
  const { projects, activeProject, setProjectId, canManage, setOverlay, projectsStatus } = useConsole();
  if (projectsStatus !== "ready") return <span className="h-4 w-28 animate-pulse rounded bg-white/5" aria-hidden />;
  if (!projects.length) {
    return canManage
      ? <Button size="sm" variant="secondary" onPress={() => setOverlay("newProject")}><Plus className="h-3.5 w-3.5" />Create project</Button>
      : <span className="text-console-ink-3">No projects yet</span>;
  }
  return (
    <Dropdown>
      <Dropdown.Trigger aria-label="Switch project" className="group flex h-8 min-w-0 items-center gap-2 rounded-lg px-1.5 outline-none transition-colors hover:bg-white/[0.04] data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-[var(--al-accent)]">
        <ProjectTile name={activeProject?.name ?? "?"} />
        <span className="truncate font-medium text-console-ink">{activeProject?.name}</span>
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-console-ink-3 transition-colors group-hover:text-console-ink-2" aria-hidden />
      </Dropdown.Trigger>
      <Dropdown.Popover placement="bottom start" className="min-w-64 font-console">
        <Dropdown.Menu aria-label="Projects" onAction={(key) => (key === "__new" ? setOverlay("newProject") : setProjectId(String(key)))}>
          <Dropdown.Section>
            {projects.map((p) => (
              <Dropdown.Item key={p.id} id={p.id} textValue={p.name}>
                <span className="flex w-full items-center gap-2.5">
                  <ProjectTile name={p.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block">{p.name}</span>
                    {p.description && <span className="block truncate text-xs text-console-ink-3">{p.description}</span>}
                  </span>
                  {p.id === activeProject?.id && <Check className="h-3.5 w-3.5 text-[var(--al-accent)]" aria-hidden />}
                </span>
              </Dropdown.Item>
            ))}
          </Dropdown.Section>
          {canManage ? (
            <Dropdown.Section>
              <Dropdown.Item id="__new" textValue="Create project"><span className="flex items-center gap-2"><Plus className="h-3.5 w-3.5" aria-hidden />Create project</span></Dropdown.Item>
            </Dropdown.Section>
          ) : null}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Segmented control with a sliding highlight; each environment keeps its own color. */
function EnvironmentSwitch({ className = "", pill = "env-pill" }: { className?: string; pill?: string }) {
  const { env, setEnv } = useConsole();
  return (
    <div role="radiogroup" aria-label="Environment" className={`items-center rounded-lg border border-console-line bg-black/25 p-0.5 ${className}`}>
      {ENVS.map(([e, label, short]) => {
        const on = env === e;
        return (
          <button key={e} type="button" role="radio" aria-checked={on} onClick={() => setEnv(e)}
            className={`relative flex h-6 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${on ? "text-console-ink" : "text-console-ink-3 hover:text-console-ink-2"}`}>
            {on && <motion.span layoutId={pill} transition={{ type: "spring", stiffness: 500, damping: 38 }} className="absolute inset-0 rounded-md bg-console-raised shadow-[inset_0_0_0_1px_var(--al-line-strong),0_1px_2px_rgba(0,0,0,0.4)]" />}
            <i className="relative inline-block h-1.5 w-1.5 rounded-full" style={{ background: `var(--al-env-${e})`, boxShadow: on ? `0 0 8px var(--al-env-${e})` : undefined }} aria-hidden />
            <span className="relative hidden xl:inline">{label}</span>
            <span className="relative xl:hidden">{short}</span>
          </button>
        );
      })}
    </div>
  );
}
