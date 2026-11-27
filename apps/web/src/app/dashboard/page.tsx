"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Shield,
  Lock,
  Database,
  Users,
  Activity,
  Plus,
  Eye,
  EyeOff,
  RotateCcw,
  KeyRound,
  ShieldAlert,
  Copy,
  Check,
  LogOut,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import type { EnvironmentName, LeaseScope, OrgRole } from "@aegislease/shared";
import {
  API_BASE_URL,
  apiFetch,
  clearStoredSession,
  getStoredSession,
} from "@/lib/api";
import { AegisLogoMark } from "@/components/aegis-logos";

interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  planTier: string;
  role: OrgRole;
}

interface UserProfile {
  id: string;
  email: string;
  name: string;
  organizations: OrgSummary[];
}

interface ProjectSummary {
  id: string;
  name: string;
  description: string | null;
  environments: Array<{
    id: string;
    name: EnvironmentName;
    maxLeaseTtlSeconds: number;
  }>;
}

interface SecretMetadata {
  id: string;
  key: string;
  currentVersion: number;
  updatedAt: string;
  versions: Array<{
    id: string;
    version: number;
    kekVersion: number;
    createdBy: string;
    createdAt: string;
  }>;
}

interface LeaseRecord {
  id: string;
  type: string;
  scope: LeaseScope;
  status: "ACTIVE" | "EXPIRED" | "REVOKED";
  pgRoleName: string | null;
  issuedTo: string;
  ttlSeconds: number;
  expiresAt: string;
  environment: { name: EnvironmentName };
}

interface AuditEntry {
  id: string;
  sequence: number;
  actor: string;
  action: string;
  prevHash: string;
  entryHash: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

type DashboardTab = "vault" | "leases" | "team" | "audit";

export default function DashboardPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [selectedEnv, setSelectedEnv] = useState<EnvironmentName>("dev");
  const [activeTab, setActiveTab] = useState<DashboardTab>("vault");

  // Vault state
  const [secrets, setSecrets] = useState<SecretMetadata[]>([]);
  const [revealedValues, setRevealedValues] = useState<Record<string, string>>(
    {}
  );
  const [newSecretKey, setNewSecretKey] = useState("");
  const [newSecretVal, setNewSecretVal] = useState("");

  // Project creation
  const [newProjectName, setNewProjectName] = useState("");

  // Leases & DB target state
  const [leases, setLeases] = useState<LeaseRecord[]>([]);
  const [dbTargetName, setDbTargetName] = useState("");
  const [dbAdminUrl, setDbAdminUrl] = useState("");
  const [leaseScope, setLeaseScope] = useState<LeaseScope>("READ_ONLY");
  const [leaseTtl, setLeaseTtl] = useState(1800);
  const [issuedCredentialBanner, setIssuedCredentialBanner] = useState<
    string | null
  >(null);

  // Scoped Proxy form
  const [proxySecretKey, setProxySecretKey] = useState("OPENAI_API_KEY");
  const [proxyUpstreamUrl, setProxyUpstreamUrl] = useState(
    "https://api.openai.com"
  );
  const [proxyMaxRequests, setProxyMaxRequests] = useState(100);

  // Team & CLI token state
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<OrgRole>("DEVELOPER");
  const [patName, setPatName] = useState("laptop-cli");
  const [createdPatRaw, setCreatedPatRaw] = useState<string | null>(null);

  // Audit & SSE state
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [chainReport, setChainReport] = useState<{
    valid: boolean;
    totalEntries: number;
    headHash: string;
    brokenAtSequence?: number;
  } | null>(null);

  const [toast, setToast] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  const notify = (kind: "ok" | "err", text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 4500);
  };

  const copyToClipboard = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedText(text);
    setTimeout(() => setCopiedText(null), 2000);
  };

  // 1. Load authenticated user profile
  useEffect(() => {
    if (!getStoredSession()) {
      router.replace("/login");
      return;
    }
    apiFetch<UserProfile>("/api/auth/me")
      .then((me) => {
        setProfile(me);
        if (me.organizations[0]) {
          setSelectedOrgId(me.organizations[0].id);
        }
      })
      .catch(() => {
        clearStoredSession();
        router.replace("/login");
      });
  }, [router]);

  // 2. Load projects for selected org
  const loadProjects = useCallback(async (orgId: string) => {
    if (!orgId) return;
    try {
      const res = await apiFetch<{ projects: ProjectSummary[] }>(
        `/api/orgs/${orgId}/projects`
      );
      setProjects(res.projects);
      setSelectedProjectId((prev) =>
        res.projects.some((p) => p.id === prev)
          ? prev
          : res.projects[0]?.id ?? ""
      );
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, []);

  useEffect(() => {
    if (selectedOrgId) {
      loadProjects(selectedOrgId);
    }
  }, [selectedOrgId, loadProjects]);

  // 3. Load secrets & leases when project/env changes
  const loadSecrets = useCallback(async () => {
    if (!selectedProjectId) {
      setSecrets([]);
      return;
    }
    try {
      const res = await apiFetch<{ secrets: SecretMetadata[] }>(
        `/api/projects/${selectedProjectId}/environments/${selectedEnv}/secrets`
      );
      setSecrets(res.secrets);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [selectedProjectId, selectedEnv]);

  const loadLeases = useCallback(async () => {
    if (!selectedProjectId) {
      setLeases([]);
      return;
    }
    try {
      const res = await apiFetch<{ leases: LeaseRecord[] }>(
        `/api/projects/${selectedProjectId}/leases`
      );
      setLeases(res.leases);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    loadSecrets();
    loadLeases();
  }, [loadSecrets, loadLeases]);

  // 4. Load audit logs + connect live SSE stream when on Audit tab
  useEffect(() => {
    if (!selectedOrgId || activeTab !== "audit") return;

    apiFetch<{ entries: AuditEntry[] }>(
      `/api/orgs/${selectedOrgId}/audit?limit=50`
    )
      .then((res) => setAuditLogs(res.entries))
      .catch(() => undefined);

    const session = getStoredSession();
    if (!session) return;

    const es = new EventSource(
      `${API_BASE_URL}/api/orgs/${selectedOrgId}/audit/stream?token=${encodeURIComponent(
        session.accessToken
      )}`
    );

    es.addEventListener("connected", () => setSseConnected(true));
    es.addEventListener("audit", (evt) => {
      try {
        const entry = JSON.parse((evt as MessageEvent).data) as AuditEntry;
        setAuditLogs((prev) => [entry, ...prev.filter((x) => x.id !== entry.id)]);
      } catch {
        // ignore
      }
    });
    es.onerror = () => setSseConnected(false);

    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [selectedOrgId, activeTab]);

  const activeOrg = profile?.organizations.find((o) => o.id === selectedOrgId);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim() || !selectedOrgId) return;
    try {
      const created = await apiFetch<ProjectSummary>("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          organizationId: selectedOrgId,
          name: newProjectName.trim(),
        }),
      });
      setNewProjectName("");
      await loadProjects(selectedOrgId);
      setSelectedProjectId(created.id);
      notify("ok", `Created project "${created.name}"`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleUpsertSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    try {
      await apiFetch("/api/secrets", {
        method: "POST",
        body: JSON.stringify({
          projectId: selectedProjectId,
          environment: selectedEnv,
          key: newSecretKey.trim(),
          value: newSecretVal,
        }),
      });
      setNewSecretKey("");
      setNewSecretVal("");
      setRevealedValues({});
      await loadSecrets();
      notify("ok", "Secret encrypted with AES-256-GCM envelope & saved");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleToggleReveal = async (secretId: string) => {
    if (revealedValues[secretId]) {
      setRevealedValues((prev) => {
        const next = { ...prev };
        delete next[secretId];
        return next;
      });
      return;
    }
    try {
      const res = await apiFetch<{ value: string }>(
        `/api/secrets/${secretId}/reveal`
      );
      setRevealedValues((prev) => ({ ...prev, [secretId]: res.value }));
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRollbackSecret = async (secretId: string, version: number) => {
    try {
      await apiFetch(`/api/secrets/${secretId}/rollback`, {
        method: "POST",
        body: JSON.stringify({ targetVersion: version }),
      });
      setRevealedValues({});
      await loadSecrets();
      notify("ok", `Rolled back secret pointer to v${version}`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRotateMasterKek = async () => {
    if (!selectedOrgId) return;
    try {
      const res = await apiFetch<{
        newKekVersion: number;
        rotatedSecretVersions: number;
        rotatedDatabaseTargets: number;
      }>(`/api/orgs/${selectedOrgId}/rotate-kek`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await loadSecrets();
      notify(
        "ok",
        `Rotated to Master KEK v${res.newKekVersion} (${res.rotatedSecretVersions} DEKs re-wrapped with 0 ciphertext decryptions)`
      );
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRegisterDbTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    try {
      await apiFetch(`/api/projects/${selectedProjectId}/db-targets`, {
        method: "POST",
        body: JSON.stringify({
          name: dbTargetName.trim(),
          adminConnectionUrl: dbAdminUrl.trim(),
        }),
      });
      setDbTargetName("");
      setDbAdminUrl("");
      notify("ok", "PostgreSQL target verified & encrypted in Vault");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleIssuePgLease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    try {
      const res = await apiFetch<{
        credentials: { connectionUrl: string; username: string; ttlSeconds: number };
      }>("/api/leases", {
        method: "POST",
        body: JSON.stringify({
          projectId: selectedProjectId,
          environment: selectedEnv,
          scope: leaseScope,
          ttlSeconds: leaseTtl,
        }),
      });
      setIssuedCredentialBanner(res.credentials.connectionUrl);
      await loadLeases();
      notify(
        "ok",
        `Provisioned dynamic role ${res.credentials.username} (${res.credentials.ttlSeconds}s TTL)`
      );
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleIssueProxyLease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    try {
      const res = await apiFetch<{
        proxy: { proxyBasePath: string; maxRequests: number };
      }>("/api/leases/scoped-proxy", {
        method: "POST",
        body: JSON.stringify({
          projectId: selectedProjectId,
          environment: selectedEnv,
          secretKey: proxySecretKey.trim(),
          upstreamBaseUrl: proxyUpstreamUrl.trim(),
          maxRequests: proxyMaxRequests,
          ttlSeconds: leaseTtl,
        }),
      });
      setIssuedCredentialBanner(`${API_BASE_URL}${res.proxy.proxyBasePath}`);
      await loadLeases();
      notify(
        "ok",
        `Issued Scoped Proxy Token (${res.proxy.maxRequests} Redis Lua request cap)`
      );
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRevokeLease = async (leaseId: string) => {
    try {
      await apiFetch(`/api/leases/${leaseId}/revoke`, {
        method: "POST",
        body: JSON.stringify({ reason: "dashboard_manual_revoke" }),
      });
      await loadLeases();
      notify("ok", "Lease revoked & active Postgres sessions terminated");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleKillSwitch = async () => {
    if (!selectedProjectId) return;
    try {
      const res = await apiFetch<{ revokedCount: number }>(
        `/api/projects/${selectedProjectId}/kill-switch`,
        {
          method: "POST",
          body: JSON.stringify({ reason: "dashboard_emergency_kill_switch" }),
        }
      );
      await loadLeases();
      notify(
        "ok",
        `Emergency Kill Switch executed: ${res.revokedCount} active leases terminated`
      );
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrgId) return;
    try {
      await apiFetch(`/api/orgs/${selectedOrgId}/members`, {
        method: "POST",
        body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
      });
      setInviteEmail("");
      notify("ok", `Added ${inviteEmail} as ${inviteRole}`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleCreatePat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrgId) return;
    try {
      const res = await apiFetch<{ rawToken: string }>(
        `/api/orgs/${selectedOrgId}/tokens`,
        {
          method: "POST",
          body: JSON.stringify({ name: patName.trim(), expiresInDays: 90 }),
        }
      );
      setCreatedPatRaw(res.rawToken);
      notify("ok", "CLI Personal Access Token generated (shown once!)");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleVerifyAuditChain = async () => {
    if (!selectedOrgId) return;
    try {
      const res = await apiFetch<{
        valid: boolean;
        totalEntries: number;
        headHash: string;
        brokenAtSequence?: number;
      }>(`/api/orgs/${selectedOrgId}/audit/verify`);
      setChainReport(res);
      notify(
        res.valid ? "ok" : "err",
        res.valid
          ? `Verified ${res.totalEntries} SHA-256 chained audit entries — 0 tampering`
          : `ALERT: Tampering detected at sequence #${res.brokenAtSequence}!`
      );
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleLogout = () => {
    clearStoredSession();
    router.push("/login");
  };

  return (
    <div className="min-h-screen bg-canvas">
      {/* Top Control Plane Header */}
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-4">
            <Link href="/" className="flex items-center gap-2.5">
              <AegisLogoMark className="h-5 w-5" />
              <span className="text-sm font-bold text-ink">AegisLease</span>
            </Link>

            {profile && profile.organizations.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  value={selectedOrgId}
                  onChange={(e) => setSelectedOrgId(e.target.value)}
                  className="rounded-btn border border-line bg-elevated px-2.5 py-1 text-xs font-medium text-ink focus:border-accent focus:outline-none"
                >
                  {profile.organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name} ({org.role})
                    </option>
                  ))}
                </select>
                {activeOrg && (
                  <span className="rounded border border-accent/40 bg-accentSoft px-2 py-0.5 font-mono text-[10px] font-bold text-accent">
                    {activeOrg.planTier} TIER
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-inkMuted sm:inline">
              {profile?.email}
            </span>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1 rounded-btn border border-line bg-elevated px-2.5 py-1 text-xs text-inkMuted hover:text-ink"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {toast && (
          <div
            className={`mb-5 rounded-btn border px-4 py-2.5 text-xs font-medium ${
              toast.kind === "ok"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                : "border-red-500/40 bg-red-500/10 text-red-400"
            }`}
          >
            {toast.text}
          </div>
        )}

        {/* Project Bar */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-card border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-inkMuted">
                Active Project
              </label>
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="mt-1 rounded-btn border border-line bg-elevated px-3 py-1.5 text-xs font-semibold text-ink"
              >
                {projects.length === 0 ? (
                  <option value="">No projects yet — create one →</option>
                ) : (
                  projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-inkMuted">
                Environment
              </label>
              <div className="mt-1 inline-flex rounded-btn border border-line bg-elevated p-0.5">
                {(["dev", "staging", "prod"] as EnvironmentName[]).map((env) => (
                  <button
                    key={env}
                    onClick={() => setSelectedEnv(env)}
                    className={`rounded px-3 py-1 font-mono text-xs font-semibold uppercase transition ${
                      selectedEnv === env
                        ? "bg-accent text-accentFg"
                        : "text-inkMuted hover:text-ink"
                    }`}
                  >
                    {env}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <form onSubmit={handleCreateProject} className="flex items-center gap-2">
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="new-project-slug"
              className="rounded-btn border border-line bg-elevated px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-btn bg-accent px-3 py-1.5 text-xs font-semibold text-accentFg hover:bg-accentHover"
            >
              <Plus className="h-3.5 w-3.5" />
              New Project
            </button>
          </form>
        </div>

        {/* Navigation Tabs */}
        <div className="mb-6 flex flex-wrap gap-2 border-b border-line pb-3">
          {[
            { id: "vault", label: "Vault & KEK Encryption", icon: Lock },
            { id: "leases", label: "Dynamic DB Leases & Proxy", icon: Database },
            { id: "team", label: "Team RBAC & CLI Tokens", icon: Users },
            { id: "audit", label: "Live SSE Audit Chain", icon: Activity },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as DashboardTab)}
              className={`inline-flex items-center gap-2 rounded-btn px-3.5 py-2 text-xs font-semibold transition ${
                activeTab === tab.id
                  ? "bg-accent text-accentFg"
                  : "border border-line bg-surface text-inkMuted hover:text-ink"
              }`}
            >
              <tab.icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          ))}
        </div>

        {/* TAB 1: VAULT & ENVELOPE ENCRYPTION */}
        {activeTab === "vault" && (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-4">
              <form
                onSubmit={handleUpsertSecret}
                className="space-y-3 rounded-card border border-line bg-surface p-5"
              >
                <h3 className="text-sm font-bold text-ink">
                  Store / Update Secret ({selectedEnv.toUpperCase()})
                </h3>
                <p className="text-xs text-inkMuted">
                  Updating an existing key creates a new immutable{" "}
                  <code className="font-mono">SecretVersion</code> so you can
                  roll back anytime.
                </p>
                <input
                  type="text"
                  required
                  value={newSecretKey}
                  onChange={(e) => setNewSecretKey(e.target.value.toUpperCase())}
                  placeholder="OPENAI_API_KEY"
                  className="w-full rounded-btn border border-line bg-elevated px-3 py-2 font-mono text-xs text-ink"
                />
                <textarea
                  required
                  rows={3}
                  value={newSecretVal}
                  onChange={(e) => setNewSecretVal(e.target.value)}
                  placeholder="sk-live-..."
                  className="w-full rounded-btn border border-line bg-codebg p-3 font-mono text-xs text-emerald-300"
                />
                <button
                  type="submit"
                  disabled={!selectedProjectId}
                  className="w-full rounded-btn bg-accent py-2 text-xs font-semibold text-accentFg hover:bg-accentHover disabled:opacity-40"
                >
                  Encrypt & Save Version
                </button>
              </form>

              <div className="rounded-card border border-line bg-surface p-5">
                <div className="flex items-center gap-2 text-sm font-bold text-ink">
                  <KeyRound className="h-4 w-4 text-accent" />
                  Zero-Re-Encryption KEK Rotation
                </div>
                <p className="mt-1 text-xs text-inkMuted">
                  Re-wraps every 256-bit DEK in this organization under a new
                  Master KEK version without decrypting secret ciphertexts
                  (Shield/Citadel tiers).
                </p>
                <button
                  onClick={handleRotateMasterKek}
                  className="mt-3 w-full rounded-btn border border-lineStrong bg-elevated py-2 text-xs font-semibold text-ink hover:border-accent"
                >
                  Rotate Organization Master KEK
                </button>
              </div>
            </div>

            <div className="rounded-card border border-line bg-surface p-5 lg:col-span-8">
              <h3 className="mb-4 text-sm font-bold text-ink">
                Encrypted Secrets in {selectedEnv.toUpperCase()} ({secrets.length}
                )
              </h3>
              {secrets.length === 0 ? (
                <p className="py-10 text-center text-xs text-inkMuted">
                  No secrets stored in this environment yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {secrets.map((sec) => (
                    <div
                      key={sec.id}
                      className="rounded-btn border border-line bg-elevated p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-ink">
                            {sec.key}
                          </span>
                          <span className="rounded bg-accentSoft px-2 py-0.5 font-mono text-[10px] font-semibold text-accent">
                            v{sec.currentVersion} active
                          </span>
                          <span className="font-mono text-[10px] text-inkMuted">
                            KEK v{sec.versions[0]?.kekVersion ?? 1}
                          </span>
                        </div>

                        <button
                          onClick={() => handleToggleReveal(sec.id)}
                          className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2.5 py-1 text-xs text-ink hover:border-accent"
                        >
                          {revealedValues[sec.id] ? (
                            <>
                              <EyeOff className="h-3 w-3" /> Hide
                            </>
                          ) : (
                            <>
                              <Eye className="h-3 w-3" /> Reveal
                            </>
                          )}
                        </button>
                      </div>

                      {revealedValues[sec.id] && (
                        <div className="mt-2 rounded bg-codebg p-2.5 font-mono text-xs text-emerald-300">
                          {revealedValues[sec.id]}
                        </div>
                      )}

                      {sec.versions.length > 1 && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-line pt-2">
                          <span className="text-[10px] text-inkMuted">
                            Versions:
                          </span>
                          {sec.versions.map((v) => (
                            <button
                              key={v.id}
                              disabled={v.version === sec.currentVersion}
                              onClick={() =>
                                handleRollbackSecret(sec.id, v.version)
                              }
                              className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2 py-0.5 font-mono text-[10px] text-ink disabled:opacity-40"
                              title={`Roll back active pointer to v${v.version}`}
                            >
                              <RotateCcw className="h-2.5 w-2.5" />v{v.version}{" "}
                              (KEK v{v.kekVersion})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: DYNAMIC LEASES, SCOPED PROXY & KILL SWITCH */}
        {activeTab === "leases" && (
          <div className="space-y-6">
            {issuedCredentialBanner && (
              <div className="rounded-card border border-accent bg-surface p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-accent">
                    Ephemeral Lease Credential Issued (Copy Now)
                  </span>
                  <button
                    onClick={() => copyToClipboard(issuedCredentialBanner)}
                    className="inline-flex items-center gap-1 rounded bg-accent px-2.5 py-1 text-xs font-semibold text-accentFg"
                  >
                    {copiedText === issuedCredentialBanner ? (
                      <>
                        <Check className="h-3 w-3" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="mt-2 overflow-x-auto rounded bg-codebg p-2.5 font-mono text-xs text-emerald-300">
                  {issuedCredentialBanner}
                </pre>
              </div>
            )}

            <div className="grid gap-5 lg:grid-cols-3">
              {/* Register DB Target */}
              <form
                onSubmit={handleRegisterDbTarget}
                className="space-y-3 rounded-card border border-line bg-surface p-5"
              >
                <h3 className="text-sm font-bold text-ink">
                  1. Connect Target PostgreSQL DB
                </h3>
                <input
                  type="text"
                  required
                  value={dbTargetName}
                  onChange={(e) => setDbTargetName(e.target.value)}
                  placeholder="staging-postgres"
                  className="w-full rounded-btn border border-line bg-elevated px-3 py-2 font-mono text-xs text-ink"
                />
                <input
                  type="text"
                  required
                  value={dbAdminUrl}
                  onChange={(e) => setDbAdminUrl(e.target.value)}
                  placeholder="postgresql://admin:pass@host:5432/db"
                  className="w-full rounded-btn border border-line bg-codebg px-3 py-2 font-mono text-xs text-emerald-300"
                />
                <button
                  type="submit"
                  disabled={!selectedProjectId}
                  className="w-full rounded-btn bg-accent py-2 text-xs font-semibold text-accentFg"
                >
                  Verify & Encrypt Admin URL
                </button>
              </form>

              {/* Issue Dynamic Postgres Lease */}
              <form
                onSubmit={handleIssuePgLease}
                className="space-y-3 rounded-card border border-line bg-surface p-5"
              >
                <h3 className="text-sm font-bold text-ink">
                  2. Issue Dynamic Postgres Role
                </h3>
                <select
                  value={leaseScope}
                  onChange={(e) => setLeaseScope(e.target.value as LeaseScope)}
                  className="w-full rounded-btn border border-line bg-elevated px-3 py-2 text-xs text-ink"
                >
                  <option value="READ_ONLY">READ_ONLY (SELECT only)</option>
                  <option value="READ_WRITE">
                    READ_WRITE (SELECT/INSERT/UPDATE/DELETE)
                  </option>
                </select>
                <select
                  value={leaseTtl}
                  onChange={(e) => setLeaseTtl(Number(e.target.value))}
                  className="w-full rounded-btn border border-line bg-elevated px-3 py-2 text-xs text-ink"
                >
                  <option value={60}>1 Minute TTL</option>
                  <option value={1800}>30 Minutes TTL</option>
                  <option value={3600}>1 Hour TTL</option>
                </select>
                <button
                  type="submit"
                  disabled={!selectedProjectId}
                  className="w-full rounded-btn bg-accent py-2 text-xs font-semibold text-accentFg"
                >
                  Provision Temporary Postgres User
                </button>
              </form>

              {/* Issue Scoped Proxy Lease */}
              <form
                onSubmit={handleIssueProxyLease}
                className="space-y-3 rounded-card border border-line bg-surface p-5"
              >
                <h3 className="text-sm font-bold text-ink">
                  3. Issue Scoped API Proxy Token
                </h3>
                <input
                  type="text"
                  required
                  value={proxySecretKey}
                  onChange={(e) =>
                    setProxySecretKey(e.target.value.toUpperCase())
                  }
                  placeholder="OPENAI_API_KEY"
                  className="w-full rounded-btn border border-line bg-elevated px-3 py-1.5 font-mono text-xs text-ink"
                />
                <input
                  type="url"
                  required
                  value={proxyUpstreamUrl}
                  onChange={(e) => setProxyUpstreamUrl(e.target.value)}
                  placeholder="https://api.openai.com"
                  className="w-full rounded-btn border border-line bg-elevated px-3 py-1.5 font-mono text-xs text-ink"
                />
                <input
                  type="number"
                  min={1}
                  value={proxyMaxRequests}
                  onChange={(e) => setProxyMaxRequests(Number(e.target.value))}
                  className="w-full rounded-btn border border-line bg-elevated px-3 py-1.5 font-mono text-xs text-ink"
                />
                <button
                  type="submit"
                  disabled={!selectedProjectId}
                  className="w-full rounded-btn bg-accent py-2 text-xs font-semibold text-accentFg"
                >
                  Issue lse_pxy_ Token (Lua Quota)
                </button>
              </form>
            </div>

            {/* Active & Historical Leases Table + Emergency Kill Switch */}
            <div className="rounded-card border border-line bg-surface p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-bold text-ink">
                  Project Credential Leases ({leases.length})
                </h3>
                <button
                  onClick={handleKillSwitch}
                  disabled={!selectedProjectId}
                  className="inline-flex items-center gap-1.5 rounded-btn bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-40"
                >
                  <ShieldAlert className="h-4 w-4" />
                  Emergency Project Kill Switch
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line text-[11px] uppercase text-inkMuted">
                    <tr>
                      <th className="py-2 pr-3">Type / PG Role</th>
                      <th className="py-2 pr-3">Env</th>
                      <th className="py-2 pr-3">Scope</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Expires At</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line font-mono">
                    {leases.map((l) => (
                      <tr key={l.id}>
                        <td className="py-2.5 pr-3 font-semibold text-ink">
                          {l.pgRoleName ?? l.type}
                        </td>
                        <td className="py-2.5 pr-3">{l.environment.name}</td>
                        <td className="py-2.5 pr-3">{l.scope}</td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                              l.status === "ACTIVE"
                                ? "bg-emerald-500/15 text-emerald-400"
                                : "bg-zinc-500/15 text-inkMuted"
                            }`}
                          >
                            {l.status}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-[11px] text-inkMuted">
                          {new Date(l.expiresAt).toLocaleTimeString()}
                        </td>
                        <td className="py-2.5 text-right">
                          {l.status === "ACTIVE" && (
                            <button
                              onClick={() => handleRevokeLease(l.id)}
                              className="rounded border border-red-500/40 px-2.5 py-1 text-[11px] text-red-400 hover:bg-red-500/10"
                            >
                              Revoke
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: TEAM RBAC & CLI PERSONAL ACCESS TOKENS */}
        {activeTab === "team" && (
          <div className="grid gap-6 lg:grid-cols-2">
            <form
              onSubmit={handleAddMember}
              className="space-y-3 rounded-card border border-line bg-surface p-5"
            >
              <h3 className="text-sm font-bold text-ink">
                Add Organization Teammate (RBAC)
              </h3>
              <p className="text-xs text-inkMuted">
                READER = read-only DB leases; DEVELOPER = dev/staging leases &
                secrets; ADMIN = prod secrets & Kill Switch.
              </p>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.com"
                className="w-full rounded-btn border border-line bg-elevated px-3 py-2 text-xs text-ink"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as OrgRole)}
                className="w-full rounded-btn border border-line bg-elevated px-3 py-2 text-xs text-ink"
              >
                <option value="READER">READER</option>
                <option value="DEVELOPER">DEVELOPER</option>
                <option value="ADMIN">ADMIN</option>
                <option value="OWNER">OWNER</option>
              </select>
              <button
                type="submit"
                className="w-full rounded-btn bg-accent py-2 text-xs font-semibold text-accentFg"
              >
                Grant Organization Role
              </button>
            </form>

            <div className="space-y-4 rounded-card border border-line bg-surface p-5">
              <form onSubmit={handleCreatePat} className="space-y-3">
                <h3 className="text-sm font-bold text-ink">
                  Generate CLI Personal Access Token (SHA-256 Hashed)
                </h3>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={patName}
                    onChange={(e) => setPatName(e.target.value)}
                    placeholder="macbook-cli"
                    className="w-full rounded-btn border border-line bg-elevated px-3 py-2 font-mono text-xs text-ink"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded-btn bg-accent px-4 py-2 text-xs font-semibold text-accentFg"
                  >
                    Create PAT
                  </button>
                </div>
              </form>

              {createdPatRaw && (
                <div className="space-y-2 rounded-btn border border-accent bg-elevated p-3">
                  <div className="flex items-center justify-between text-xs font-semibold text-accent">
                    <span>Copy CLI Token Now (Never Stored in Plaintext)</span>
                    <button
                      onClick={() => copyToClipboard(createdPatRaw)}
                      className="underline"
                    >
                      Copy
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded bg-codebg p-2 font-mono text-[11px] text-emerald-300">
                    {createdPatRaw}
                  </pre>
                </div>
              )}

              <div className="rounded-btn border border-line bg-codebg p-3 font-mono text-[11px] text-slate-300">
                <p className="text-slate-400"># Authenticate & run in RAM:</p>
                <p className="mt-1 text-emerald-400">
                  npx aegislease login --token{" "}
                  {createdPatRaw ?? "agl_pat_..."} --url {API_BASE_URL}
                </p>
                <p className="mt-1 text-sky-300">
                  npx aegislease run --project{" "}
                  {selectedProjectId || "<project-uuid>"} --env {selectedEnv}{" "}
                  --db -- npm run dev
                </p>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: LIVE SSE AUDIT STREAM & TAMPER-EVIDENT CHAIN VERIFIER */}
        {activeTab === "audit" && (
          <div className="rounded-card border border-line bg-surface p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-bold text-ink">
                  Tamper-Evident Organization Audit Log
                </h3>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                    sseConnected
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-zinc-500/15 text-inkMuted"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      sseConnected
                        ? "animate-pulse bg-emerald-400"
                        : "bg-zinc-500"
                    }`}
                  />
                  {sseConnected ? "LIVE SSE STREAMING" : "CONNECTING SSE..."}
                </span>
              </div>

              <button
                onClick={handleVerifyAuditChain}
                className="inline-flex items-center gap-1.5 rounded-btn bg-accent px-3.5 py-1.5 text-xs font-semibold text-accentFg"
              >
                Verify SHA-256 Hash Chain Integrity
              </button>
            </div>

            {chainReport && (
              <div
                className={`mb-4 flex items-center gap-2 rounded-btn border p-3 text-xs font-medium ${
                  chainReport.valid
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                    : "border-red-500/40 bg-red-500/10 text-red-400"
                }`}
              >
                {chainReport.valid ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    Mathematical Integrity Intact: Recomputed{" "}
                    {chainReport.totalEntries} sequential SHA-256 links from
                    GENESIS (head: {chainReport.headHash.slice(0, 20)}...)
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4" />
                    Tampering Detected at Sequence #
                    {chainReport.brokenAtSequence}!
                  </>
                )}
              </div>
            )}

            <div className="space-y-2">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="rounded-btn border border-line bg-elevated p-3 font-mono text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-ink">
                      #{log.sequence} • {log.action}
                    </span>
                    <span className="text-[11px] text-inkMuted">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-inkMuted">
                    actor: <span className="text-ink">{log.actor}</span> |
                    metadata: {JSON.stringify(log.metadata)}
                  </div>
                  <div className="mt-1 truncate text-[10px] text-accent">
                    prev: {log.prevHash.slice(0, 16)}... → hash:{" "}
                    {log.entryHash.slice(0, 28)}...
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
