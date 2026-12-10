"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Lock,
  GitCompare,
  Database,
  Cpu,
  KeyRound,
  Flame,
  Webhook,
  Activity,
  Users,
  ShieldCheck,
  CreditCard,
  Search,
  ShieldAlert,
  Plus,
  LogOut,
  CheckCircle2,
  XCircle,
  Menu,
  X,
} from "lucide-react";
import type {
  BillingInterval,
  EnvironmentName,
  PaidPlanTier,
} from "@aegislease/shared";
import { ApiError, apiFetch, clearStoredSession, getStoredSession } from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";
import { NoirSelect } from "@/components/noir-select";
import { ConsoleCommandPalette } from "@/components/dashboard/command-palette";
import {
  DriftMatrixView,
  VaultExplorerView,
} from "@/components/dashboard/vault-views";
import {
  AiProxyAndAgentsView,
  LeasesAndTargetsView,
} from "@/components/dashboard/leases-proxy-views";
import {
  CanariesAndTrapsView,
  JitBreakGlassView,
  SignedWebhooksView,
} from "@/components/dashboard/defense-views";
import {
  AuditAndSiemView,
  BillingAndQuotasView,
  SecurityAndSsoView,
  TeamAndTokensView,
} from "@/components/dashboard/governance-views";
import type {
  ConsoleSection,
  ProjectSummary,
  UserProfile,
} from "@/components/dashboard/types";

const NAV_GROUPS: Array<{
  heading: string;
  items: Array<{
    id: ConsoleSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }>;
}> = [
  {
    heading: "Workspace",
    items: [{ id: "overview", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    heading: "Secret Vault",
    items: [
      { id: "vault", label: "Secrets Explorer", icon: Lock },
      { id: "drift", label: "Drift Matrix", icon: GitCompare },
    ],
  },
  {
    heading: "Ephemeral Broker",
    items: [
      { id: "leases", label: "Database Leases", icon: Database },
      { id: "proxy", label: "AI Proxy & MCP", icon: Cpu },
      { id: "jit", label: "JIT Break-Glass", icon: KeyRound },
    ],
  },
  {
    heading: "Intrusion & Ops",
    items: [
      { id: "canaries", label: "Canary Traps", icon: Flame },
      { id: "webhooks", label: "Signed Webhooks", icon: Webhook },
      { id: "audit", label: "Audit & SIEM", icon: Activity },
    ],
  },
  {
    heading: "Governance",
    items: [
      { id: "team", label: "Team & Tokens", icon: Users },
      { id: "security", label: "SSO, SCIM & 2FA", icon: ShieldCheck },
      { id: "billing", label: "Billing & Quotas", icon: CreditCard },
    ],
  },
];

const SECTION_TITLES: Record<ConsoleSection, { title: string; sub: string }> = {
  overview: { title: "Workspace overview", sub: "Projects and database access" },
  vault: {
    title: "Secrets Explorer",
    sub: "Per-tenant AES-256-GCM envelopes, folders, personal overrides & KEK rotation",
  },
  drift: {
    title: "Cross-Environment Drift Matrix",
    sub: "Zero-plaintext structural parity comparison across dev, staging, and prod",
  },
  leases: {
    title: "Dynamic PostgreSQL Leases",
    sub: "Ephemeral SQL roles, verified root rotation, heartbeats & active PID termination",
  },
  proxy: {
    title: "AI-Agent Firewall Proxy & MCP",
    sub: "Atomic Redis Lua request & micro-USD spend caps + Model Context Protocol config",
  },
  jit: {
    title: "Just-In-Time Break-Glass Access",
    sub: "Incident-scoped privilege approvals with single-use Redis GETDEL retrieval",
  },
  canaries: {
    title: "Canary Honey-Secrets & Tripwires",
    sub: "Decoy credentials that expose attacker telemetry and auto-fire the Kill Switch",
  },
  webhooks: {
    title: "Signed Outbound Webhooks",
    sub: "HMAC-SHA256 event fan-out with BullMQ exponential-backoff delivery retries",
  },
  audit: {
    title: "Tamper-Evident Audit Ledger & SIEM",
    sub: "Real-time SSE stream, SHA-256 chain verification & JSONL / ArcSight CEF export",
  },
  team: {
    title: "Team RBAC, Invites & Machine Tokens",
    sub: "Workspace roles, email invitations, CLI PATs & environment-locked CI/CD tokens",
  },
  security: {
    title: "Enterprise SSO, SCIM 2.0 & Account Security",
    sub: "RFC 6238 TOTP 2FA, device sessions, W3C SAML 2.0 & RFC 7644 SCIM provisioning",
  },
  billing: {
    title: "Workspace Billing & Quotas",
    sub: "Live resource allocations and Dodo Payments Merchant-of-Record subscriptions",
  },
};

export default function DashboardPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [selectedOrgId, setSelectedOrgId] = useState("");
  const [projectList, setProjectList] = useState<{ org: string; items: ProjectSummary[]; error?: string }>();
  const projectRequest = useRef(0);
  const [profileError, setProfileError] = useState("");
  const [profileAttempt, setProfileAttempt] = useState(0);
  const [landingTarget, setLandingTarget] = useState("");
  const projects = projectList?.org === selectedOrgId ? projectList.items : [];
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [selectedEnv, setSelectedEnv] = useState<EnvironmentName>("dev");
  const [section, setSection] = useState<ConsoleSection>("overview");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Command palette + modals
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [newProjectModal, setNewProjectModal] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectDesc, setNewProjectDesc] = useState("");

  const [newOrgModal, setNewOrgModal] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");

  const [killSwitchModal, setKillSwitchModal] = useState(false);
  const [killing, setKilling] = useState(false);

  // URL billing deep-link support
  const [upgradeTier, setUpgradeTier] = useState<PaidPlanTier | null>(null);
  const [upgradeInterval, setUpgradeInterval] =
    useState<BillingInterval>("annual");

  const [toast, setToast] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const notify = useCallback((kind: "ok" | "err", text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 4200);
  }, []);

  const copyText = useCallback(
    async (text: string, label = "Value") => {
      await navigator.clipboard.writeText(text);
      notify("ok", `Copied ${label} to clipboard`);
    },
    [notify]
  );

  const navigateSection = (next: ConsoleSection) => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("tab") !== next || url.searchParams.has("upgrade") || url.searchParams.has("checkout")) {
      url.searchParams.set("tab", next);
      url.searchParams.delete("upgrade");
      url.searchParams.delete("checkout");
      url.searchParams.delete("interval");
      window.history.pushState(null, "", url);
    }
    setSection(next);
  };

  useEffect(() => {
    const restoreSection = () => {
      const params = new URLSearchParams(window.location.search);
      const tab = params.get("tab") as ConsoleSection | null;
      const upgrade = params.get("upgrade")?.toUpperCase();
      setSection(upgrade && ["WARD", "SHIELD", "CITADEL"].includes(upgrade) ? "billing" :
        tab && Object.prototype.hasOwnProperty.call(SECTION_TITLES, tab) ? tab : "overview");
      setMobileNavOpen(false);
    };
    window.addEventListener("popstate", restoreSection);
    return () => window.removeEventListener("popstate", restoreSection);
  }, []);

  // Parse URL query params on mount (?tab=billing&upgrade=SHIELD&interval=annual)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get("tab") as ConsoleSection | null;
    const upg = params.get("upgrade");
    const intv = params.get("interval");
    const checkout = params.get("checkout");

    if (tab && Object.prototype.hasOwnProperty.call(SECTION_TITLES, tab)) {
      setSection(tab);
    }
    if (upg && ["WARD", "SHIELD", "CITADEL"].includes(upg.toUpperCase())) {
      setUpgradeTier(upg.toUpperCase() as PaidPlanTier);
      setSection("billing");
    }
    if (intv === "monthly" || intv === "annual") {
      setUpgradeInterval(intv);
    }
    if (checkout === "return") {
      notify(
        "ok",
        "Returned from Dodo Checkout. Subscription activates upon signed webhook delivery."
      );
    }
  }, [notify]);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const loadProfile = useCallback(async () => {
    const me = await apiFetch<UserProfile>("/api/auth/me");
    setProfile(me);
    setSelectedOrgId((prev) =>
      me.organizations.some((o) => o.id === prev)
        ? prev
        : me.organizations[0]?.id ?? ""
    );
  }, []);

  useEffect(() => {
    let current = true;
    const login = () => {
      const destination = window.location.pathname + window.location.search + window.location.hash;
      router.replace(destination === "/dashboard" ? "/login" : `/login?next=${encodeURIComponent(destination)}`);
    };
    if (!getStoredSession()) {
      login();
      return;
    }
    setProfileError("");
    loadProfile().catch((err) => {
      if (!current) return;
      if (err instanceof ApiError && err.status === 401) {
        clearStoredSession();
        login();
      } else {
        setProfileError("Your workspace could not be loaded.");
      }
    });
    return () => { current = false; };
  }, [router, loadProfile, profileAttempt]);

  const loadProjects = useCallback(async () => {
    const request = ++projectRequest.current;
    if (!selectedOrgId) return;
    try {
      const res = await apiFetch<{ projects: ProjectSummary[] }>(
        `/api/orgs/${selectedOrgId}/projects`
      );
      if (request !== projectRequest.current) return;
      const list = res.projects;
      setProjectList({ org: selectedOrgId, items: list });
      setSelectedProjectId(prev => list.some(p => p.id === prev) ? prev : list[0]?.id ?? "");
    } catch (err) {
      if (request !== projectRequest.current) return;
      setProjectList({ org: selectedOrgId, items: [], error: (err as Error).message });
    }
  }, [selectedOrgId]);

  useEffect(() => {
    void loadProjects();
    return () => { projectRequest.current++; };
  }, [loadProjects]);

  const activeOrg = profile?.organizations.find((o) => o.id === selectedOrgId);
  const activeProject = projects.find((p) => p.id === selectedProjectId);

  const canManage = activeOrg?.role === "ADMIN" || activeOrg?.role === "OWNER";
  const availableTargets = (activeProject?.databaseTargets ?? []).filter(t => !t.isSandbox && t.environmentName === selectedEnv);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrgId) return;
    try {
      const created = await apiFetch<ProjectSummary>("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          organizationId: selectedOrgId,
          name: newProjectName.trim(),
          description: newProjectDesc.trim() || undefined,
        }),
      });
      setNewProjectName("");
      setNewProjectDesc("");
      setNewProjectModal(false);
      await loadProjects();
      setSelectedProjectId(created.id);
      notify("ok", `Provisioned encrypted project "${created.name}"`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiFetch<{ id: string; name: string }>("/api/orgs", {
        method: "POST",
        body: JSON.stringify({ name: newOrgName.trim() }),
      });
      setNewOrgName("");
      setNewOrgModal(false);
      await loadProfile();
      setSelectedOrgId(created.id);
      notify("ok", `Created workspace "${created.name}"`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleConfirmKillSwitch = async () => {
    if (!activeProject) return;
    setKilling(true);
    try {
      const res = await apiFetch<{ revokedCount: number }>(
        `/api/projects/${activeProject.id}/kill-switch`,
        {
          method: "POST",
          body: JSON.stringify({ reason: "console_emergency_kill_switch" }),
        }
      );
      setKillSwitchModal(false);
      notify(
        "ok",
        `Emergency Kill Switch executed: severed ${res.revokedCount} active leases & proxy tokens`
      );
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setKilling(false);
    }
  };

  const handleSignOut = () => {
    clearStoredSession();
    router.push("/login");
  };

  if (!profile) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <div className="flex items-center gap-3 font-mono text-xs text-neutral-400">
          {profileError ? (
            <div role="alert">
              {profileError} <button type="button" className="underline" onClick={() => setProfileAttempt(n => n + 1)}>Retry</button>
            </div>
          ) : (
            <>
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-white" />
              <span role="status">Loading workspace…</span>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#020203] text-ink">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex max-w-md items-center gap-2.5 rounded-xl border border-white/15 bg-[#0c0c10]/95 px-4 py-3 text-xs shadow-2xl backdrop-blur-xl">
          {toast.kind === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
          )}
          <span className="text-neutral-100">{toast.text}</span>
        </div>
      )}

      {/* Command Palette */}
      <ConsoleCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigateSection}
        onSwitchEnv={(envName) => setSelectedEnv(envName)}
        onOpenNewProject={canManage ? () => setNewProjectModal(true) : undefined}
        onOpenKillSwitch={() => setKillSwitchModal(true)}
        onVerifyAudit={() => navigateSection("audit")}
        onSignOut={handleSignOut}
      />

      {/* Left Sidebar */}
      <aside
        id="console-navigation"
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col justify-between border-r border-white/8 bg-[#060608] p-4 transition-transform lg:static lg:translate-x-0 ${
          mobileNavOpen ? "translate-x-0" : "invisible -translate-x-full lg:visible"
        }`}
      >
        <div className="space-y-5 overflow-y-auto">
          <div className="flex items-center justify-between px-1">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/4">
                <AegisLogoMark className="h-4 w-4" />
              </span>
              <span className="text-sm font-semibold tracking-tight text-white">
                AegisLease
              </span>
            </Link>
            {activeOrg && (
              <span className="rounded-sm border border-white/15 bg-white/5 px-1.5 py-0.5 font-mono text-[9px] font-bold text-neutral-200">
                {activeOrg.planTier}
              </span>
            )}
            <button
              type="button"
              aria-label="Close dashboard navigation"
                onClick={() => setMobileNavOpen(false)}
              className="text-neutral-400 lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Workspace & Project Switchers */}
          <div className="space-y-2.5 rounded-xl border border-white/8 bg-black/50 p-3">
            <div>
              <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase text-neutral-500">
                <span>Workspace</span>
                <button
                  type="button"
                  onClick={() => setNewOrgModal(true)}
                  className="text-neutral-300 hover:text-white"
                >
                  + New
                </button>
              </div>
              <NoirSelect
                size="sm"
                ariaLabel="Select workspace"
                value={selectedOrgId}
                onChange={(nextId) => setSelectedOrgId(nextId)}
                options={profile.organizations.map((o) => ({
                  value: o.id,
                  label: o.name,
                  badge: o.role,
                  sublabel: `${o.planTier} tier`,
                }))}
                footerAction={{
                  label: "Create New Workspace",
                  onClick: () => setNewOrgModal(true),
                }}
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase text-neutral-500">
                <span>Project</span>
                {canManage && <button
                  type="button"
                  onClick={() => setNewProjectModal(true)}
                  className="text-neutral-300 hover:text-white"
                >
                  + New
                </button>}
              </div>
              {projects.length > 0 ? (
                <NoirSelect
                  size="sm"
                  mono
                  ariaLabel="Select project"
                  value={selectedProjectId}
                  onChange={(nextId) => setSelectedProjectId(nextId)}
                  options={projects.map((p) => ({
                    value: p.id,
                    label: p.name,
                    sublabel: p.description || undefined,
                  }))}
                  footerAction={canManage ? {
                    label: "Create New Project",
                    onClick: () => setNewProjectModal(true),
                  } : undefined}
                />
              ) : canManage && projectList?.org === selectedOrgId && !projectList.error ? (
                <button
                  type="button"
                  onClick={() => setNewProjectModal(true)}
                  className="mt-1 flex w-full items-center justify-center gap-1 rounded-lg bg-white py-1.5 text-xs font-semibold text-neutral-950"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create Project
                </button>
              ) : null}
            </div>
          </div>

          {/* Navigation Groups */}
          <nav className="space-y-4">
            {NAV_GROUPS.map((grp) => (
              <div key={grp.heading}>
                <div className="px-2 pb-1.5 font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                  {grp.heading}
                </div>
                <div className="space-y-0.5">
                  {grp.items.map((item) => {
                    const active = section === item.id;
                    return (
                      <button
                        key={item.id}
                        aria-current={active ? "page" : undefined}
                        type="button"
                        onClick={() => {
                          navigateSection(item.id);
                          setMobileNavOpen(false);
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition ${
                          active
                            ? "bg-white text-neutral-950 shadow-xs"
                            : "text-neutral-400 hover:bg-white/5 hover:text-white"
                        }`}
                      >
                        <item.icon
                          className={`h-3.5 w-3.5 ${
                            active ? "text-neutral-950" : "text-neutral-500"
                          }`}
                        />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* User Footer */}
        <div className="border-t border-white/8 pt-3">
          <div className="flex items-center justify-between px-1">
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-white">
                {profile.name}
              </div>
              <div className="truncate font-mono text-[10px] text-neutral-500">
                {profile.email}
              </div>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="rounded-lg p-1.5 text-neutral-400 hover:bg-white/6 hover:text-white"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Console Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Command Bar */}
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-white/8 bg-[#040406]/85 px-4 py-3 backdrop-blur-xl sm:px-7">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open dashboard navigation"
                aria-expanded={mobileNavOpen}
                aria-controls="console-navigation"
                onClick={() => setMobileNavOpen(true)}
              className="rounded-lg border border-white/10 p-1.5 text-neutral-300 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Environment Segmented Switcher */}
            <div className="inline-flex items-center rounded-lg border border-white/10 bg-black p-0.5 font-mono text-xs">
              {(["dev", "staging", "prod"] as const).map((envName) => {
                const active = selectedEnv === envName;
                return (
                  <button
                    key={envName}
                    type="button"
                    onClick={() => setSelectedEnv(envName)}
                    aria-pressed={active}
                    className={`rounded-md px-3 py-1 font-semibold uppercase transition ${
                      active
                        ? "bg-white text-neutral-950"
                        : "text-neutral-400 hover:text-white"
                    }`}
                  >
                    {envName}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex items-center gap-2.5 rounded-lg border border-white/12 bg-white/3 px-3 py-1.5 text-xs text-neutral-400 transition hover:border-white/25 hover:text-white"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Search commands...</span>
              <span className="noir-kbd">⌘K</span>
            </button>

            {activeProject && (
              <button
                type="button"
                onClick={() => setKillSwitchModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/45 bg-rose-600/15 px-3 py-1.5 text-xs font-semibold text-rose-300 transition hover:bg-rose-600 hover:text-white"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>Kill Switch</span>
              </button>
            )}
          </div>
        </header>

        {/* Unverified email notice (if Resend active) */}
        {!profile.emailVerified && (
          <div className="flex items-center justify-between border-b border-amber-500/25 bg-amber-500/10 px-6 py-2 text-xs text-amber-200">
            <span>
              Please verify your email address to keep uninterrupted console
              access.
            </span>
            <button
              type="button"
              onClick={async () => {
                await apiFetch("/api/auth/resend-verification", {
                  method: "POST",
                });
                notify("ok", "Verification email dispatched");
              }}
              className="font-semibold underline"
            >
              Resend link
            </button>
          </div>
        )}

        {/* Active View Body */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-7 sm:px-7">
          <div className="mb-6">
            <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
              {SECTION_TITLES[section].title}
            </h1>
            <p className="mt-1 text-xs text-neutral-400">
              {SECTION_TITLES[section].sub}
            </p>
          </div>

          {section !== "overview" && projectList?.org === selectedOrgId && projectList.error && (
            <p role="alert" className="mb-4 text-sm">
              {projectList.error} <button className="underline" onClick={() => void loadProjects()}>Retry loading projects</button>
            </p>
          )}
          {section === "overview" && (
            <section aria-label="Workspace dashboard" className="space-y-5 text-sm">
              {activeOrg && <p className="text-neutral-400">{activeOrg.name}{activeProject && ` / ${activeProject.name}`}</p>}
              {!activeOrg ? (
                <div><p>You have no workspace yet.</p><button className="mt-2 underline" onClick={() => setNewOrgModal(true)}>Create workspace</button></div>
              ) : projectList?.org !== selectedOrgId ? (
                <p role="status">Loading projects…</p>
              ) : projectList.error ? (
                <div role="alert">{projectList.error} <button className="underline" onClick={() => void loadProjects()}>Retry loading projects</button></div>
              ) : !activeProject ? (
                <div><p>This workspace has no projects yet.</p>{canManage
                  ? <button className="mt-2 underline" onClick={() => setNewProjectModal(true)}>Create project</button>
                  : <p className="text-neutral-400">A workspace admin can create a project.</p>}</div>
              ) : (
                <div className="console-panel rounded-xl p-5">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-semibold">Databases in {selectedEnv}</h2>
                    <button className="text-xs underline" onClick={() => { setLandingTarget(""); navigateSection("leases"); }}>Open database leases</button>
                  </div>
                  {availableTargets.length ? <ul className="mt-3 divide-y divide-white/10">
                    {availableTargets.map(t => <li key={t.id}>
                      <button className="flex w-full items-center justify-between gap-3 py-3 text-left" disabled={Boolean(t.disconnectRequestedAt)} onClick={() => { setLandingTarget(t.id); navigateSection("leases"); }}>
                        <span>{t.name}</span><span className="text-xs text-neutral-400">{t.disconnectRequestedAt ? "Disconnect pending" : "PostgreSQL"}</span>
                      </button>
                    </li>)}
                  </ul> : <p className="mt-3 text-neutral-400">No database targets in {selectedEnv}. {canManage ? "Open database leases to register one when you’re ready." : "A workspace admin can register a target."}</p>}
                </div>
              )}
            </section>
          )}

          {section === "vault" && (
            <VaultExplorerView
              orgId={selectedOrgId}
              project={activeProject}
              selectedEnv={selectedEnv}
              notify={notify}
              copyText={copyText}
              onReloadProjects={loadProjects}
            />
          )}

          {section === "drift" && (
            <DriftMatrixView
              project={activeProject}
              notify={notify}
              onJumpToVaultEnv={(envName) => {
                setSelectedEnv(envName);
                navigateSection("vault");
              }}
            />
          )}

          {section === "leases" && (
            <LeasesAndTargetsView
              key={`${activeProject?.id}/${selectedEnv}`}
              initialTargetId={landingTarget}
              project={activeProject}
              selectedEnv={selectedEnv}
              canManageTargets={activeOrg?.role === "ADMIN" || activeOrg?.role === "OWNER"}
              notify={notify}
              copyText={copyText}
              onReloadProjects={loadProjects}
            />
          )}

          {section === "proxy" && (
            <AiProxyAndAgentsView
              project={activeProject}
              selectedEnv={selectedEnv}
              notify={notify}
              copyText={copyText}
            />
          )}

          {section === "jit" && (
            <JitBreakGlassView
              currentUserId={profile.id}
              project={activeProject}
              selectedEnv={selectedEnv}
              notify={notify}
              copyText={copyText}
            />
          )}

          {section === "canaries" && (
            <CanariesAndTrapsView
              project={activeProject}
              selectedEnv={selectedEnv}
              notify={notify}
              copyText={copyText}
            />
          )}

          {section === "webhooks" && (
            <SignedWebhooksView
              project={activeProject}
              notify={notify}
              copyText={copyText}
            />
          )}

          {section === "audit" && (
            <AuditAndSiemView orgId={selectedOrgId} notify={notify} />
          )}

          {section === "team" && (
            <TeamAndTokensView
              orgId={selectedOrgId}
              project={activeProject}
              selectedEnv={selectedEnv}
              notify={notify}
              copyText={copyText}
            />
          )}

          {section === "security" && (
            <SecurityAndSsoView
              orgId={selectedOrgId}
              planTier={activeOrg?.planTier ?? "SPARK"}
              twoFactorEnabled={profile.twoFactorEnabled}
              onProfileRefresh={loadProfile}
              onJumpToUpgrade={() => {
                setUpgradeTier("CITADEL");
                navigateSection("billing");
              }}
              notify={notify}
              copyText={copyText}
            />
          )}

          {section === "billing" && (
            <BillingAndQuotasView
              orgId={selectedOrgId}
              initialUpgradeTier={upgradeTier}
              initialInterval={upgradeInterval}
              notify={notify}
            />
          )}
        </main>
      </div>

      {/* Create Project Modal */}
      {newProjectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 backdrop-blur-xs">
          <form
            onSubmit={handleCreateProject}
            className="w-full max-w-md space-y-4 rounded-2xl border border-white/15 bg-[#09090c] p-6 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-white">
              Create Encrypted Project
            </h3>
            <div>
              <label className="block font-mono text-[10px] uppercase text-neutral-400">
                Project Slug Name
              </label>
              <input
                required
                autoFocus
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder="payments-core"
                className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] uppercase text-neutral-400">
                Description (Optional)
              </label>
              <input
                value={newProjectDesc}
                onChange={(e) => setNewProjectDesc(e.target.value)}
                placeholder="Core billing API & RDS cluster"
                className="noir-input mt-1 w-full rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewProjectModal(false)}
                className="rounded-lg px-3 py-2 text-xs text-neutral-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-neutral-950"
              >
                Create Project
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Workspace Modal */}
      {newOrgModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 backdrop-blur-xs">
          <form
            onSubmit={handleCreateOrg}
            className="w-full max-w-md space-y-4 rounded-2xl border border-white/15 bg-[#09090c] p-6 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-white">
              Create New Organization Workspace
            </h3>
            <input
              required
              autoFocus
              value={newOrgName}
              onChange={(e) => setNewOrgName(e.target.value)}
              placeholder="Kestrel Production"
              className="noir-input w-full rounded-lg px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewOrgModal(false)}
                className="rounded-lg px-3 py-2 text-xs text-neutral-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-neutral-950"
              >
                Create Workspace
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Emergency Project Kill Switch Modal */}
      {killSwitchModal && activeProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-rose-500/40 bg-[#0b0708] p-6 shadow-2xl">
            <div className="flex items-center gap-2 text-rose-400">
              <ShieldAlert className="h-5 w-5" />
              <h3 className="text-base font-semibold text-white">
                Execute Emergency Kill Switch?
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-neutral-300">
              This will immediately run{" "}
              <code className="font-mono text-white">pg_terminate_backend</code>{" "}
              and <code className="font-mono text-white">DROP ROLE</code> on
              every active PostgreSQL lease in{" "}
              <strong className="text-white">{activeProject.name}</strong> and
              revoke all live AI proxy handles.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setKillSwitchModal(false)}
                className="rounded-lg px-3 py-2 text-xs text-neutral-400 hover:text-white"
              >
                Abort
              </button>
              <button
                type="button"
                disabled={killing}
                onClick={handleConfirmKillSwitch}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {killing ? "Severing All Sessions..." : "Confirm Kill Switch"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
