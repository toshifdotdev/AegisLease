"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { MotionConfig } from "framer-motion";
import { Toast } from "@heroui/react";
import { MailWarning } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";
import { useConsole } from "./console-context";
import { CommandMenu } from "./command-menu";
import { CreateProjectDialog, CreateWorkspaceDialog } from "./create-dialogs";
import { InboxDrawer } from "./inbox-drawer";
import { KillSwitchDialog } from "./kill-switch-dialog";
import { RequestAccessDialog } from "./access/request-access-dialog";
import { SIDEBAR, Sidebar, type SidebarLayout } from "./sidebar";
import { Topbar } from "./topbar";

const LAYOUT_KEY = "aegis.console.sidebar";

function useSidebarLayout(): SidebarLayout {
  const [width, setWidth] = useState<number>(SIDEBAR.default);
  const [collapsed, setCollapsed] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "{}") as { width?: number; collapsed?: boolean };
      if (typeof saved.width === "number") setWidth(Math.max(SIDEBAR.min, Math.min(SIDEBAR.max, saved.width)));
      if (saved.collapsed) setCollapsed(true);
    } catch { /* keep defaults */ }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (loaded && !resizing) localStorage.setItem(LAYOUT_KEY, JSON.stringify({ width, collapsed }));
  }, [width, collapsed, resizing, loaded]);

  return { width, collapsed, setWidth, setCollapsed, resizing, setResizing };
}

/** The signed-in console: sidebar, top bar, page content and every overlay. */
export function ConsoleShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { setOverlay, overlay, profile, notify } = useConsole();
  const layout = useSidebarLayout();
  const [mobileOpen, setMobileOpen] = useState(false);
  const toggleSidebar = useCallback(() => layout.setCollapsed(!layout.collapsed), [layout]);

  useEffect(() => setMobileOpen(false), [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOverlay(overlay === "palette" ? null : "palette");
      } else if (e.key === "[" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && overlay === null) {
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlay, setOverlay, toggleSidebar]);

  const sidebarWidth = layout.collapsed ? SIDEBAR.rail : layout.width;

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="console-root min-h-screen bg-console font-console text-[13px] leading-5 text-console-ink antialiased lg:grid"
        data-resizing={layout.resizing || undefined}
        style={{ ["--al-sidebar-current" as string]: `${sidebarWidth}px`, gridTemplateColumns: `${sidebarWidth}px minmax(0,1fr)` }}
      >
        <Sidebar layout={layout} mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
        <div className="flex min-w-0 flex-col">
          <Topbar onOpenMobileNav={() => setMobileOpen(true)} />
          {!profile.emailVerified && <VerifyEmailNotice onSent={() => notify("ok", "Verification email sent")} />}
          <main id="console-main" className="min-w-0 flex-1 overflow-x-clip">
            {/* CSS rather than framer-motion: if the animation never runs, the page is still fully visible. */}
            <div key={pathname} className="console-page-in mx-auto w-full max-w-[1180px] px-4 pb-16 pt-7 sm:px-8">
              {children}
            </div>
          </main>
        </div>
      </div>
      <CommandMenu onToggleSidebar={toggleSidebar} />
      <InboxDrawer />
      <KillSwitchDialog />
      <RequestAccessDialog />
      <CreateProjectDialog />
      <CreateWorkspaceDialog />
      <Toast.Provider placement="bottom end" width={380} />
    </MotionConfig>
  );
}

function VerifyEmailNotice({ onSent }: { onSent: () => void }) {
  const [sending, setSending] = useState(false);
  return (
    <div className="flex items-center gap-3 border-b border-brand-amber/20 bg-brand-amber/[0.06] px-4 py-2 text-[13px] sm:px-8">
      <MailWarning className="h-4 w-4 shrink-0 text-brand-amber" aria-hidden />
      <span className="flex-1 text-console-ink-2">Verify your email address to keep access to the console.</span>
      <button
        type="button"
        disabled={sending}
        onClick={async () => { setSending(true); try { await apiFetch("/api/auth/resend-verification", { method: "POST" }); onSent(); } finally { setSending(false); } }}
        className="font-medium text-brand-amber hover:underline disabled:opacity-60"
      >
        {sending ? "Sending…" : "Resend link"}
      </button>
    </div>
  );
}

/** Shown while the profile loads, or if it fails. Mirrors the shell so nothing jumps on arrival. */
export function ConsoleFallback({ error, retry }: { error?: string; retry: () => void }) {
  return (
    <div className="flex min-h-screen bg-console font-console text-[13px] text-console-ink">
      <aside className="hidden w-[236px] shrink-0 flex-col gap-2 border-r border-console-line bg-console-sidebar p-3 lg:flex" aria-hidden>
        <div className="flex h-9 items-center gap-2.5"><AegisLogoMark className="h-5 w-5" /><span className="h-3 w-24 rounded bg-white/5" /></div>
        {[0, 1, 2, 3, 4].map((i) => <span key={i} className="mt-2 h-3 rounded bg-white/[0.04]" style={{ width: `${60 + ((i * 17) % 30)}%` }} />)}
      </aside>
      <div className="flex flex-1 items-center justify-center">
        {error ? (
          <div role="alert" className="text-center">
            <p className="font-medium">{error}</p>
            <p className="mt-1 text-console-ink-3">Check your connection, then try again.</p>
            <button type="button" onClick={retry} className="mt-4 rounded-lg border border-console-line-strong px-3 py-1.5 hover:bg-white/5">Try again</button>
          </div>
        ) : (
          <div role="status" className="flex items-center gap-3 text-console-ink-3">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/15 border-t-[var(--al-accent)]" aria-hidden />
            Loading your workspace…
          </div>
        )}
      </div>
    </div>
  );
}
