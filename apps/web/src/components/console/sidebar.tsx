"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { motion } from "framer-motion";
import { FocusScope } from "react-aria";
import { Dropdown } from "@heroui/react";
import { ArrowUpRight, BookOpen, Building2, Check, ChevronsUpDown, CircleUser, LogOut, Plus, ShieldCheck, X } from "lucide-react";
import type { ConsoleSection } from "@/components/dashboard/types";
import { OrgAvatar, UserAvatar } from "./avatars";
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
const roleLabel = (r: string) => r.charAt(0) + r.slice(1).toLowerCase();

export function Sidebar({ layout, mobileOpen, onCloseMobile }: { layout: SidebarLayout; mobileOpen: boolean; onCloseMobile: () => void }) {
  const pathname = usePathname();
  const current = sectionFromPath(pathname);
  const collapsed = !mobileOpen && layout.collapsed;
  useEffect(() => {
    if (!mobileOpen) return;
    const desktop = window.matchMedia("(min-width: 64rem)");
    desktop.addEventListener("change", onCloseMobile);
    return () => desktop.removeEventListener("change", onCloseMobile);
  }, [mobileOpen, onCloseMobile]);
  const { pendingReviews, recentTrips } = useAttention();
  // A count for things waiting on you, a red dot for something that went wrong.
  const badges: Partial<Record<ConsoleSection, Badge>> = {
    jit: pendingReviews ? { count: pendingReviews } : undefined,
    canaries: recentTrips ? { alert: true } : undefined,
  };

  return (
    <>
      {mobileOpen && <div aria-hidden onClick={onCloseMobile} className="console-fade-in fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px] lg:hidden" />}
      <FocusScope key={mobileOpen ? "drawer" : "rail"} contain={mobileOpen} restoreFocus={mobileOpen} autoFocus={mobileOpen}>
      <aside
        id="console-navigation"
        aria-label="Main"
        role={mobileOpen ? "dialog" : undefined}
        aria-modal={mobileOpen || undefined}
        onKeyDown={e => { if (mobileOpen && !e.defaultPrevented && e.key === "Escape") onCloseMobile(); }}
        data-collapsed={collapsed || undefined}
        className={`console-sidebar fixed inset-y-0 left-0 z-50 flex w-[var(--al-sidebar-current)] flex-col border-r border-console-line bg-console-sidebar px-2.5 pb-3 transition-transform duration-200 ease-console lg:sticky lg:top-0 lg:z-20 lg:h-screen lg:translate-x-0 lg:border-r-0 ${mobileOpen ? "translate-x-0 !w-[min(85vw,280px)] shadow-[24px_0_60px_-20px_rgba(0,0,0,0.8)]" : "invisible -translate-x-full lg:visible"}`}
      >
        <div className="flex h-[60px] shrink-0 items-center gap-1 pt-1">
          <WorkspaceSwitcher collapsed={collapsed} />
          <button type="button" onClick={onCloseMobile} aria-label="Close navigation" className="ml-auto grid h-8 w-8 place-items-center rounded-md text-console-ink-3 hover:text-console-ink lg:hidden"><X className="h-4 w-4" /></button>
        </div>

        {/* The rail must not clip: its tooltips sit outside the 60 px column. */}
        <nav className={`-mx-1 mt-1 flex flex-1 flex-col px-1 ${collapsed ? "overflow-visible" : "overflow-y-auto"}`} aria-label="Sections">
          {NAV.map((g, gi) => (
            <div key={g.id} role={g.items.length > 1 ? "group" : undefined} aria-labelledby={g.items.length > 1 ? `nav-${g.id}` : undefined} className="flex flex-col gap-px">
              {g.items.length > 1 && <div id={`nav-${g.id}`} className={`console-nav-heading ${gi === 1 ? "" : "mt-2"}`}>{g.label}</div>}
              {g.items.map((id) => (
                <NavLink key={id} id={id} active={current === id} collapsed={collapsed} badge={badges[id]} onNavigate={onCloseMobile} />
              ))}
            </div>
          ))}
        </nav>

        <div className="mt-2 flex shrink-0 flex-col gap-1">
          <a href="/docs" target="_blank" rel="noreferrer" className="console-nav-item group" aria-label={collapsed ? "Docs" : undefined} data-tip="Docs">
            <BookOpen className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden />
            <span className="console-label flex-1">Docs</span>
            <ArrowUpRight className="console-label h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
          </a>
          <UserMenu collapsed={collapsed} />
        </div>
        <ResizeHandle layout={layout} />
      </aside>
      </FocusScope>
    </>
  );
}

interface Badge { count?: number; alert?: boolean }

function NavLink({ id, active, collapsed, badge, onNavigate }: {
  id: ConsoleSection; active: boolean; collapsed: boolean; badge?: Badge; onNavigate: () => void;
}) {
  const { label, icon: Icon } = SECTIONS[id];
  const tip = badge?.count ? ` ·  waiting` : badge?.alert ? ` · needs attention` : label;
  return (
    <Link
      href={sectionHref(id)}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? tip : undefined}
      data-tip={collapsed ? tip : undefined}
      className={`console-nav-item ${active ? "is-active" : ""}`}
    >
      {active && <motion.span layoutId="console-nav-pill" className="console-nav-pill" transition={{ type: "spring", stiffness: 520, damping: 42, mass: 0.8 }} aria-hidden />}
      <Icon className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden />
      <span className="console-label flex-1 truncate">{label}</span>
      {/* On the rail a small dot sits on the corner, clear of the icon; the tooltip carries the count. */}
      {badge && (collapsed
        ? <RailDot alert={badge.alert} />
        : <span className="console-label">{badge.count ? <Count n={badge.count} /> : <Dot />}</span>)}
    </Link>
  );
}

const Count = ({ n }: { n: number }) => (
  <span className="console-badge-in console-count bg-[var(--al-accent)]/15 text-[var(--al-accent)] ring-1 ring-inset ring-[var(--al-accent)]/25" aria-label={`${n} waiting`}>{n}</span>
);
const RailDot = ({ alert }: { alert?: boolean }) => (
  <span aria-hidden className={`console-badge-in absolute right-[3px] top-[3px] h-2 w-2 rounded-full shadow-[0_0_0_2px_var(--al-sidebar)] ${alert ? "bg-[var(--al-red)]" : "bg-[var(--al-accent)]"}`} />
);
const Dot = () => (
  <span className="relative block h-2 w-2" aria-label="Needs attention">
    <span className="absolute inset-0 animate-ping rounded-full bg-[var(--al-red)] opacity-40 motion-reduce:hidden" />
    <span className="absolute inset-0 rounded-full bg-[var(--al-red)] shadow-[0_0_0_2px_var(--al-sidebar)]" />
  </span>
);

function WorkspaceSwitcher({ collapsed }: { collapsed: boolean }) {
  const { profile, activeOrg, setOrgId, setOverlay } = useConsole();
  const router = useRouter();
  return (
    <Dropdown>
      <Dropdown.Trigger className={`group flex h-11 min-w-0 flex-1 border border-console-line bg-console-panel items-center gap-2.5 rounded-[10px] text-left outline-none transition-colors hover:bg-white/[0.04] data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-[var(--al-accent)] ${collapsed ? "justify-center px-0" : "px-2"}`}>
        <span className="sr-only">Switch workspace</span>
        <OrgAvatar org={activeOrg} size={28} />
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-[13.5px] font-semibold tracking-[-0.01em] text-console-ink">{activeOrg?.name ?? "No workspace"}</span>
              {activeOrg && <span className="mt-0.5 block truncate text-[11.5px] tabular-nums text-console-ink-3">{tierLabel(activeOrg.planTier)} · {roleLabel(activeOrg.role)}</span>}
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-console-ink-3 transition-colors group-hover:text-console-ink-2" aria-hidden />
          </>
        )}
      </Dropdown.Trigger>
      <Dropdown.Popover placement="bottom start" className="min-w-64 border border-console-line-strong font-console">
        <Dropdown.Menu aria-label="Workspaces" onAction={(key) => (key === "__new" ? setOverlay("newOrg") : key === "__settings" ? router.push(sectionHref("workspace")) : setOrgId(String(key)))}>
          <Dropdown.Section>
            {profile.organizations.map((o) => (
              <Dropdown.Item key={o.id} id={o.id} textValue={o.name}>
                <span className="flex w-full items-center gap-2.5">
                  <OrgAvatar org={o} size={22} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{o.name}</span>
                    <span className="block text-[11.5px] text-console-ink-3">{tierLabel(o.planTier)} · {roleLabel(o.role)}</span>
                  </span>
                  {o.id === activeOrg?.id && <Check className="h-3.5 w-3.5 text-[var(--al-accent)]" aria-hidden />}
                </span>
              </Dropdown.Item>
            ))}
          </Dropdown.Section>
          <Dropdown.Section>
            <Dropdown.Item id="__settings" textValue="Workspace settings"><span className="flex items-center gap-2"><Building2 className="h-3.5 w-3.5" aria-hidden />Workspace settings</span></Dropdown.Item>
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
      <Dropdown.Trigger className={`group flex h-12 w-full items-center gap-2.5 rounded-[10px] border border-console-line bg-white/[0.02] text-left outline-none transition-colors hover:border-console-line-strong hover:bg-white/[0.04] data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-[var(--al-accent)] ${collapsed ? "justify-center border-transparent bg-transparent px-0" : "px-2"}`}>
        <span className="sr-only">Account</span>
        <UserAvatar name={profile.name} userId={profile.id} version={profile.avatarVersion} size={28} />
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate font-medium text-console-ink">{profile.name}</span>
              <span className="mt-0.5 block truncate text-[11.5px] text-console-ink-3">{profile.email}</span>
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-console-ink-3 transition-colors group-hover:text-console-ink-2" aria-hidden />
          </>
        )}
      </Dropdown.Trigger>
      <Dropdown.Popover placement="top start" className="min-w-60 font-console">
        <Dropdown.Menu aria-label="Account" onAction={(key) => (key === "signout" ? signOut() : router.push(sectionHref(key === "account" ? "account" : "security")))}>
          <Dropdown.Item id="account" textValue="Account settings"><span className="flex items-center gap-2"><CircleUser className="h-3.5 w-3.5" aria-hidden />Account settings</span></Dropdown.Item>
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
