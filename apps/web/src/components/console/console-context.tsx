"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@heroui/react";
import type { EnvironmentName } from "@aegislease/shared";
import { ApiError, apiFetch, clearStoredSession, getStoredSession } from "@/lib/api";
import type { CopyFn, NotifyFn, OrgSummary, ProjectSummary, UserProfile } from "@/components/dashboard/types";

export type Overlay = "palette" | "inbox" | "kill" | "newProject" | "newOrg" | "request" | null;

/** What the Request access dialog opens with. Anything left out uses its default. */
export interface AccessDraft {
  environment?: EnvironmentName;
  databaseTargetId?: string;
  leaseType?: "POSTGRES_DYNAMIC" | "STATIC_ENV_BUNDLE";
  scope?: "READ_ONLY" | "READ_WRITE";
  ttlSeconds?: number;
  reason?: string;
}

interface ConsoleState {
  profile: UserProfile;
  activeOrg?: OrgSummary;
  setOrgId: (id: string) => void;
  projects: ProjectSummary[];
  projectsStatus: "loading" | "ready" | "error";
  projectsError?: string;
  activeProject?: ProjectSummary;
  setProjectId: (id: string) => void;
  reloadProjects: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  env: EnvironmentName;
  setEnv: (env: EnvironmentName) => void;
  canManage: boolean;
  notify: NotifyFn;
  copyText: CopyFn;
  overlay: Overlay;
  setOverlay: (o: Overlay) => void;
  requestDraft: AccessDraft;
  openRequestAccess: (draft?: AccessDraft) => void;
  signOut: () => void;
}

const Ctx = createContext<ConsoleState | null>(null);

export function useConsole() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useConsole must be used inside <ConsoleProvider>");
  return v;
}

const SELECTION_KEY = "aegis.console.selection";
interface Selection { orgId?: string; projectId?: string; env?: EnvironmentName }
const readSelection = (): Selection => {
  try { return JSON.parse(localStorage.getItem(SELECTION_KEY) ?? "{}") as Selection; } catch { return {}; }
};

export const notify: NotifyFn = (kind, text) => (kind === "ok" ? toast.success(text) : toast.danger(text));

/**
 * Loads the signed-in profile and the selected workspace's projects, and holds
 * console-wide UI state. Redirects to sign-in (keeping the destination) when
 * there is no session or the API rejects it.
 */
export function ConsoleProvider({ children, fallback }: { children: React.ReactNode; fallback: (state: { error?: string; retry: () => void }) => React.ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [orgId, setOrgIdState] = useState("");
  const [projectId, setProjectIdState] = useState("");
  const [env, setEnvState] = useState<EnvironmentName>("dev");
  const [overlay, setOverlayState] = useState<Overlay>(null);
  // The command palette has no built-in trigger. It can open from Search
  // or a keyboard shortcut anywhere in the console.
  const paletteTrigger = useRef<HTMLElement | null>(null);
  const setOverlay = useCallback((next: Overlay) => {
    if (next === "palette") {
      paletteTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    setOverlayState(next);
  }, []);
  useEffect(() => {
    if (overlay === "palette" || !paletteTrigger.current) return;
    const trigger = paletteTrigger.current;
    paletteTrigger.current = null;
    if (overlay !== null) return;
    const frame = requestAnimationFrame(() => {
      if (trigger.isConnected && document.activeElement === document.body) trigger.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [overlay]);
  const [requestDraft, setRequestDraft] = useState<AccessDraft>({});
  const [hasSession, setHasSession] = useState<boolean | null>(null);

  const goToLogin = useCallback(() => {
    const destination = window.location.pathname + window.location.search + window.location.hash;
    router.replace(destination === "/dashboard" ? "/login" : `/login?next=${encodeURIComponent(destination)}`);
  }, [router]);

  useEffect(() => {
    const ok = Boolean(getStoredSession());
    setHasSession(ok);
    if (!ok) goToLogin();
    const saved = readSelection();
    if (saved.env) setEnvState(saved.env);
  }, [goToLogin]);

  const me = useQuery({
    queryKey: ["me"],
    enabled: hasSession === true,
    retry: false,
    queryFn: () => apiFetch<UserProfile>("/api/auth/me"),
  });

  useEffect(() => {
    if (me.error instanceof ApiError && me.error.status === 401) {
      clearStoredSession();
      goToLogin();
    }
  }, [me.error, goToLogin]);

  const profile = me.data;
  useEffect(() => {
    if (!profile) return;
    setOrgIdState((prev) => {
      if (profile.organizations.some((o) => o.id === prev)) return prev;
      const saved = readSelection().orgId;
      return profile.organizations.find((o) => o.id === saved)?.id ?? profile.organizations[0]?.id ?? "";
    });
  }, [profile]);

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    enabled: Boolean(orgId),
    queryFn: () => apiFetch<{ projects: ProjectSummary[] }>(`/api/orgs/${orgId}/projects`).then((r) => r.projects),
  });
  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);

  useEffect(() => {
    if (!projectsQuery.data) return;
    setProjectIdState((prev) => {
      if (projects.some((p) => p.id === prev)) return prev;
      const saved = readSelection().projectId;
      return projects.find((p) => p.id === saved)?.id ?? projects[0]?.id ?? "";
    });
  }, [projectsQuery.data, projects]);

  useEffect(() => {
    if (!orgId) return;
    localStorage.setItem(SELECTION_KEY, JSON.stringify({ orgId, projectId, env }));
  }, [orgId, projectId, env]);

  const copyText = useCallback<CopyFn>(async (text, label = "Value") => {
    try {
      await navigator.clipboard.writeText(text);
      notify("ok", `Copied ${label.toLowerCase()} to the clipboard`);
    } catch {
      notify("err", "Copy failed. Your browser blocked clipboard access.");
    }
  }, []);

  const signOut = useCallback(() => {
    clearStoredSession();
    queryClient.clear();
    router.push("/login");
  }, [queryClient, router]);

  const activeOrg = profile?.organizations.find((o) => o.id === orgId);
  const activeProject = projects.find((p) => p.id === projectId);

  const value = useMemo<ConsoleState | null>(() => profile ? {
    profile,
    activeOrg,
    setOrgId: (id) => { setOrgIdState(id); setProjectIdState(""); },
    projects,
    projectsStatus: projectsQuery.isError ? "error" : projectsQuery.data ? "ready" : "loading",
    projectsError: projectsQuery.error instanceof Error ? projectsQuery.error.message : undefined,
    activeProject,
    setProjectId: setProjectIdState,
    reloadProjects: async () => { await projectsQuery.refetch(); },
    refreshProfile: async () => { await me.refetch(); },
    env,
    setEnv: setEnvState,
    canManage: activeOrg?.role === "ADMIN" || activeOrg?.role === "OWNER",
    notify,
    copyText,
    overlay,
    setOverlay,
    requestDraft,
    openRequestAccess: (draft = {}) => { setRequestDraft(draft); setOverlay("request"); },
    signOut,
  } : null, [profile, activeOrg, projects, projectsQuery, activeProject, me, env, copyText, overlay, requestDraft, signOut]);

  if (!value) {
    const failed = me.isError && !(me.error instanceof ApiError && me.error.status === 401);
    return <>{fallback({ error: failed ? "Your workspace could not be loaded." : undefined, retry: () => void me.refetch() })}</>;
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
