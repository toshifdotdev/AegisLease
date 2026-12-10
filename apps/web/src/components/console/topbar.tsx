"use client";

import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { Button, Dropdown, Tooltip } from "@heroui/react";
import { Check, ChevronsUpDown, Inbox, Layers, Menu, Plus, Search } from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { KillSwitchMark } from "@/components/brand/kill-switch-mark";
import { useConsole } from "./console-context";
import { SECTIONS, sectionFromPath } from "./sections";
import { useAttention } from "./use-attention";

const ENVS: Array<[EnvironmentName, string, string]> = [["prod", "Production", "Prod"], ["staging", "Staging", "Staging"], ["dev", "Development", "Dev"]];

export function Topbar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const section = SECTIONS[sectionFromPath(usePathname())];
  const { activeProject, setOverlay } = useConsole();
  // Informational items (such as drift) are listed in the Inbox but not counted.
  const { actionable: items } = useAttention();

  const showEnv = section.usesEnvironment && !!activeProject;

  return (
    <div className="sticky top-0 z-30 border-b border-console-line bg-console/85 backdrop-blur-md">
    <header className="flex h-12 shrink-0 items-center gap-2 px-3 sm:px-4">
      <button type="button" onClick={onOpenMobileNav} aria-label="Open navigation" aria-controls="console-navigation" className="grid h-8 w-8 place-items-center rounded-md text-console-ink-2 hover:bg-white/5 lg:hidden">
        <Menu className="h-4 w-4" />
      </button>
      <ProjectSwitcher />
      <span className="hidden text-console-line-strong sm:inline" aria-hidden>/</span>
      <span className="hidden truncate text-console-ink-2 sm:inline">{section.label}</span>

      {showEnv && <EnvironmentSwitch className="ml-1 hidden sm:flex" />}

      <div className="flex-1" />

      <button type="button" onClick={() => setOverlay("palette")} className="flex h-8 items-center gap-2 rounded-lg border border-console-line-strong px-2.5 text-console-ink-3 transition-colors hover:border-[#363b46] hover:text-console-ink-2 md:w-56">
        <Search className="h-3.5 w-3.5" aria-hidden />
        <span className="hidden md:inline">Search</span>
        <kbd className="ml-auto hidden rounded border border-console-line-strong px-1.5 text-[11px] md:inline">⌘K</kbd>
      </button>

      <button type="button" onClick={() => setOverlay("inbox")} aria-label={`Inbox, ${items.length} item${items.length === 1 ? "" : "s"}`} className="flex h-8 items-center gap-2 rounded-lg px-2.5 text-console-ink-2 hover:bg-white/5 hover:text-console-ink">
        <Inbox className="h-4 w-4" aria-hidden />
        <span className="hidden sm:inline">Inbox</span>
        {items.length > 0 && (
          <span key={items.length} className="console-badge-in rounded-full bg-[var(--al-accent)] px-1.5 text-[11px] font-semibold leading-4 text-white tabular-nums">
            {items.length}
          </span>
        )}
      </button>

      {activeProject && (
        <Tooltip delay={300}>
          <Button isIconOnly size="sm" variant="ghost" aria-label="Kill switch" onPress={() => setOverlay("kill")}
            className="group h-8 w-8 min-w-8 border border-[var(--al-red)]/30 text-[var(--al-red)] hover:bg-[var(--al-red)]/10">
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
      <Dropdown.Trigger aria-label="Switch project" className="flex h-8 min-w-0 items-center gap-2 rounded-lg px-2 outline-none hover:bg-white/[0.04] data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-[var(--al-accent)]">
        <Layers className="h-3.5 w-3.5 shrink-0 text-console-ink-3" aria-hidden />
        <span className="truncate font-console-mono text-xs font-medium">{activeProject?.name}</span>
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-console-ink-3" aria-hidden />
      </Dropdown.Trigger>
      <Dropdown.Popover placement="bottom start" className="min-w-64 font-console">
        <Dropdown.Menu aria-label="Projects" onAction={(key) => (key === "__new" ? setOverlay("newProject") : setProjectId(String(key)))}>
          <Dropdown.Section>
            {projects.map((p) => (
              <Dropdown.Item key={p.id} id={p.id} textValue={p.name}>
                <span className="flex w-full items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-console-mono text-xs">{p.name}</span>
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
    <div role="radiogroup" aria-label="Environment" className={`items-center rounded-lg border border-console-line p-0.5 ${className}`}>
      {ENVS.map(([e, label, short]) => {
        const on = env === e;
        return (
          <button key={e} type="button" role="radio" aria-checked={on} onClick={() => setEnv(e)}
            className={`relative flex h-6 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${on ? "text-console-ink" : "text-console-ink-3 hover:text-console-ink-2"}`}>
            {on && <motion.span layoutId={pill} transition={{ type: "spring", stiffness: 500, damping: 38 }} className="absolute inset-0 rounded-md bg-console-raised shadow-[inset_0_0_0_1px_var(--al-line-strong)]" />}
            <i className="relative inline-block h-1.5 w-1.5 rounded-full" style={{ background: `var(--al-env-${e})` }} aria-hidden />
            <span className="relative hidden xl:inline">{label}</span>
            <span className="relative xl:hidden">{short}</span>
          </button>
        );
      })}
    </div>
  );
}
