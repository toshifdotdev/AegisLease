"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Dropdown } from "@heroui/react";
import { BookOpen, Check, ChevronRight, ChevronsUpDown, LogOut, PanelLeftClose, PanelLeftOpen, Plus, ShieldCheck, X } from "lucide-react";
import { AegisLogoMark } from "@/components/aegis-logos";
import type { ConsoleSection } from "@/components/dashboard/types";
import { useConsole } from "./console-context";
import { NAV, SECTIONS, sectionFromPath, sectionHref } from "./sections";
import { useAttention } from "./use-attention";

export const SIDEBAR = { min: 200, max: 340, default: 236, rail: 60, snap: 140 } as const;

export interface SidebarLayout {
  width: number;
  collapsed: boolean;
  setWidth: (w: number) => void;
  setCollapsed: (c: boolean) => void;
  resizing: boolean;
  setResizing: (r: boolean) => void;
}

const tierLabel = (t: string) => t.charAt(0) + t.slice(1).toLowerCase();
const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

export function Sidebar({ layout, mobileOpen, onCloseMobile }: { layout: SidebarLayout; mobileOpen: boolean; onCloseMobile: () => void }) {
  const pathname = usePathname();
  const current = sectionFromPath(pathname);
  const { collapsed } = layout;
  const { pendingReviews, recentTrips } = useAttention();
  const badges: Partial<Record<ConsoleSection, React.ReactNode>> = {
    jit: pendingReviews ? <Count n={pendingReviews} /> : null,
    canaries: recentTrips ? <Dot /> : null,
  };

  // Groups open by default when they hold the current page; the user can toggle any group.
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const isOpen = (id: string, items: ConsoleSection[]) => open[id] ?? items.includes(current);

  return (
    <>
      {mobileOpen && <button type="button" aria-label="Close navigation" onClick={onCloseMobile} className="fixed inset-0 z-40 bg-black/50 lg:hidden" />}
      <aside
        id="console-navigation"
        aria-label="Main"
        data-collapsed={collapsed || undefined}
        className={`console-sidebar fixed inset-y-0 left-0 z-50 flex w-[var(--al-sidebar-current)] flex-col border-r border-console-line bg-console-sidebar px-2.5 pb-2.5 transition-[transform] duration-200 ease-console lg:sticky lg:top-0 lg:z-20 lg:h-screen lg:translate-x-0 ${mobileOpen ? "translate-x-0" : "-translate-x-full"}`}
      >
        <div className="flex h-12 shrink-0 items-center gap-1">
          <WorkspaceSwitcher collapsed={collapsed} />
          <button type="button" onClick={onCloseMobile} aria-label="Close navigation" className="ml-auto grid h-8 w-8 place-items-center rounded-md text-console-ink-3 hover:text-console-ink lg:hidden"><X className="h-4 w-4" /></button>
        </div>

        {/* The rail must not clip: its flyouts and tooltips sit outside the 60 px column. */}
        <nav className={`mt-2 flex flex-1 flex-col gap-0.5 ${collapsed ? "overflow-visible" : "overflow-y-auto"}`} aria-label="Sections">
          {NAV.map((g) => {
            if (g.items.length === 1) {
              const id = g.items[0];
              return <NavLink key={g.id} id={id} active={current === id} collapsed={collapsed} icon={g.icon} label={g.label} badge={badges[id]} onNavigate={onCloseMobile} />;
            }
            const expanded = isOpen(g.id, g.items);
            const groupBadge = g.items.some((i) => badges[i]) ? <Dot /> : null;
            const containsCurrent = g.items.includes(current);
            return (
              <div key={g.id} className="console-nav-group relative">
                <button
                  type="button"
                  aria-expanded={collapsed ? undefined : expanded}
                  aria-label={collapsed ? g.label : undefined}
                  onClick={() => !collapsed && setOpen((o) => ({ ...o, [g.id]: !expanded }))}
                  className={`console-nav-item ${collapsed && containsCurrent ? "is-active" : ""}`}
                >
                  <g.icon className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="console-label flex-1 truncate text-left">{g.label}</span>
                  {(!expanded || collapsed) && groupBadge && <span className={collapsed ? "absolute right-2 top-2" : "console-label"}>{groupBadge}</span>}
                  <ChevronRight className={`console-label h-3.5 w-3.5 text-console-ink-3 transition-transform duration-200 ${expanded ? "rotate-90" : ""}`} aria-hidden />
                </button>
                {!collapsed && (
                  <div className={`grid transition-[grid-template-rows] duration-200 ease-console ${expanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                    <div className="overflow-hidden">
                      <div className="ml-[17px] mt-0.5 flex flex-col gap-0.5 border-l border-console-line-strong pl-2">
                        {g.items.map((id) => (
                          <NavLink key={id} id={id} active={current === id} collapsed={false} label={SECTIONS[id].label} badge={badges[id]} onNavigate={onCloseMobile} child tabbable={expanded} />
                        ))}
                      </div>
                    </div>
                  </div>
                )}
                {collapsed && (
                  <div className="console-flyout" role="group" aria-label={g.label}>
                    <div className="px-2 pb-1 pt-1.5 text-xs text-console-ink-3">{g.label}</div>
                    {g.items.map((id) => (
                      <Link key={id} href={sectionHref(id)} onClick={onCloseMobile} aria-current={current === id ? "page" : undefined}
                        className={`flex h-8 items-center gap-2 rounded-md px-2 ${current === id ? "bg-white/[0.07] text-console-ink" : "text-console-ink-2 hover:bg-white/5 hover:text-console-ink"}`}>
                        <span className="flex-1">{SECTIONS[id].label}</span>{badges[id]}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="mt-2 flex shrink-0 flex-col gap-0.5 border-t border-console-line pt-2">
          <a href="/docs" className="console-nav-item" aria-label={collapsed ? "Docs" : undefined} data-tip="Docs">
            <BookOpen className="h-4 w-4 shrink-0" aria-hidden /><span className="console-label">Docs</span>
          </a>
          <UserMenu collapsed={collapsed} />
          <button type="button" onClick={() => layout.setCollapsed(!collapsed)} className="console-nav-item hidden lg:flex" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} data-tip="Expand sidebar">
            {collapsed ? <PanelLeftOpen className="h-4 w-4 shrink-0" aria-hidden /> : <PanelLeftClose className="h-4 w-4 shrink-0" aria-hidden />}
            <span className="console-label flex-1 text-left">Collapse</span>
            <kbd className="console-label rounded border border-console-line-strong px-1.5 text-[11px] text-console-ink-3">[</kbd>
          </button>
        </div>
        <ResizeHandle layout={layout} />
      </aside>
    </>
  );
}

function NavLink({ id, active, collapsed, icon: Icon, label, badge, onNavigate, child, tabbable = true }: {
  id: ConsoleSection; active: boolean; collapsed: boolean; icon?: React.ComponentType<{ className?: string }>; label: string;
  badge?: React.ReactNode; onNavigate: () => void; child?: boolean; tabbable?: boolean;
}) {
  return (
    <Link
      href={sectionHref(id)}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? label : undefined}
      tabIndex={tabbable ? undefined : -1}
      data-tip={collapsed ? label : undefined}
      className={`console-nav-item ${child ? "is-child" : ""} ${active ? "is-active" : ""}`}
    >
      {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden />}
      <span className="console-label flex-1 truncate">{label}</span>
      {badge && <span className={collapsed ? "absolute right-2 top-2" : "console-label"}>{badge}</span>}
    </Link>
  );
}

const Count = ({ n }: { n: number }) => <span className="rounded-full bg-[var(--al-accent)] px-1.5 text-[11px] font-semibold leading-4 text-white tabular-nums" aria-label={`${n} waiting`}>{n}</span>;
const Dot = () => <span className="block h-1.5 w-1.5 rounded-full bg-[var(--al-red)] shadow-[0_0_0_2px_var(--al-sidebar)]" aria-label="Needs attention" />;

function WorkspaceSwitcher({ collapsed }: { collapsed: boolean }) {
  const { profile, activeOrg, setOrgId, setOverlay } = useConsole();
  return (
    <Dropdown>
      <Dropdown.Trigger aria-label="Switch workspace" className="flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1.5 text-left outline-none hover:bg-white/[0.04] data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-[var(--al-accent)]">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md border border-console-line-strong bg-console-raised"><AegisLogoMark className="h-4 w-4" /></span>
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate font-semibold">{activeOrg?.name ?? "No workspace"}</span>
              {activeOrg && <span className="block text-[11px] text-console-ink-3">{tierLabel(activeOrg.planTier)} plan</span>}
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-console-ink-3" aria-hidden />
          </>
        )}
      </Dropdown.Trigger>
      <Dropdown.Popover placement="bottom start" className="min-w-60 font-console">
        <Dropdown.Menu aria-label="Workspaces" onAction={(key) => (key === "__new" ? setOverlay("newOrg") : setOrgId(String(key)))}>
          <Dropdown.Section>
            {profile.organizations.map((o) => (
              <Dropdown.Item key={o.id} id={o.id} textValue={o.name}>
                <span className="flex w-full items-center gap-2">
                  <span className="flex-1">{o.name}<span className="ml-2 text-xs text-console-ink-3">{tierLabel(o.planTier)}</span></span>
                  {o.id === activeOrg?.id && <Check className="h-3.5 w-3.5 text-[var(--al-accent)]" aria-hidden />}
                </span>
              </Dropdown.Item>
            ))}
          </Dropdown.Section>
          <Dropdown.Section>
            <Dropdown.Item id="__new" textValue="Create workspace"><span className="flex items-center gap-2"><Plus className="h-3.5 w-3.5" aria-hidden />Create workspace</span></Dropdown.Item>
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

function UserMenu({ collapsed }: { collapsed: boolean }) {
  const { profile, signOut } = useConsole();
  const router = useRouter();
  return (
    <Dropdown>
      <Dropdown.Trigger aria-label="Account" className="console-nav-item h-11 outline-none">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#2d3446] text-[10px] font-semibold text-console-ink">{initials(profile.name)}</span>
        {!collapsed && (
          <span className="min-w-0 flex-1 text-left leading-tight">
            <span className="block truncate font-medium text-console-ink">{profile.name}</span>
            <span className="block truncate text-[11px] text-console-ink-3">{profile.email}</span>
          </span>
        )}
      </Dropdown.Trigger>
      <Dropdown.Popover placement="top start" className="min-w-56 font-console">
        <Dropdown.Menu aria-label="Account" onAction={(key) => (key === "signout" ? signOut() : router.push(sectionHref("security")))}>
          <Dropdown.Item id="security" textValue="Sign-in and security"><span className="flex items-center gap-2"><ShieldCheck className="h-3.5 w-3.5" aria-hidden />Sign-in & security</span></Dropdown.Item>
          <Dropdown.Item id="signout" textValue="Sign out"><span className="flex items-center gap-2"><LogOut className="h-3.5 w-3.5" aria-hidden />Sign out</span></Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Drag the sidebar edge to resize (200–340 px). Dragging under 140 px snaps to the icon rail; double-click toggles it. */
function ResizeHandle({ layout }: { layout: SidebarLayout }) {
  useEffect(() => () => document.body.classList.remove("console-resizing"), []);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={SIDEBAR.min}
      aria-valuemax={SIDEBAR.max}
      aria-valuenow={layout.collapsed ? SIDEBAR.rail : layout.width}
      tabIndex={0}
      title="Drag to resize · double-click to collapse"
      className="console-resize absolute -right-[3px] top-0 hidden h-full w-1.5 cursor-col-resize lg:block"
      onDoubleClick={() => layout.setCollapsed(!layout.collapsed)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          if (layout.collapsed) { layout.setCollapsed(false); return; }
          layout.setWidth(Math.max(SIDEBAR.min, Math.min(SIDEBAR.max, layout.width + (e.key === "ArrowLeft" ? -16 : 16))));
        }
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        layout.setResizing(true);
        document.body.classList.add("console-resizing");
        const move = (ev: PointerEvent) => {
          const x = ev.clientX;
          if (x < SIDEBAR.snap) { layout.setCollapsed(true); return; }
          layout.setCollapsed(false);
          layout.setWidth(Math.max(SIDEBAR.min, Math.min(SIDEBAR.max, x)));
        };
        const up = () => {
          layout.setResizing(false);
          document.body.classList.remove("console-resizing");
          el.removeEventListener("pointermove", move);
          el.removeEventListener("pointerup", up);
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", up);
      }}
    />
  );
}
