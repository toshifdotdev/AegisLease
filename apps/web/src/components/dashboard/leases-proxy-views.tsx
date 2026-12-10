"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Database,
  Play,
  RotateCw,
  Copy,
  HeartPulse,
  Clock,
  XCircle,
  Cpu,
  Plus,
  Trash2,
} from "lucide-react";
import type { EnvironmentName, LeaseScope } from "@aegislease/shared";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import { NoirSelect } from "@/components/noir-select";
import type {
  AgentIdentityRecord,
  AgentUsageReport,
  CopyFn,
  LeaseRecord,
  NotifyFn,
  ProjectSummary,
} from "./types";

function formatRemaining(expiresAt: string, nowMs: number): string {
  const sec = Math.max(
    0,
    Math.ceil((new Date(expiresAt).getTime() - nowMs) / 1000)
  );
  if (sec <= 0) return "00:00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
  }
  return `${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
}

export function LeasesAndTargetsView({
  project,
  selectedEnv,
  initialTargetId,
  canManageTargets,
  notify,
  copyText,
  onReloadProjects,
}: {
  project: ProjectSummary | undefined;
  selectedEnv: EnvironmentName;
  initialTargetId?: string;
  canManageTargets: boolean;
  notify: NotifyFn;
  copyText: CopyFn;
  onReloadProjects: () => Promise<void>;
}) {
  const leaseLoad = useRef(0);
  const [revoking, setRevoking] = useState<string[]>([]);
  const [confirmRevoke, setConfirmRevoke] = useState("");
  const [leases, setLeases] = useState<LeaseRecord[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [issuedBanner, setIssuedBanner] = useState<{
    title: string;
    value: string;
  } | null>(null);

  // Register DB Target form
  const [targetName, setTargetName] = useState("");
  const [targetEnvironment, setTargetEnvironment] = useState("");
  const [adminUrl, setAdminUrl] = useState("");
  const [defaultSchema, setDefaultSchema] = useState("public");
  const [rotatingTargetId, setRotatingTargetId] = useState<string | null>(null);
  const [targetAssignments, setTargetAssignments] = useState<Record<string, string>>({});
  const [assigningTargetId, setAssigningTargetId] = useState<string | null>(null);

  // Issue Dynamic Lease form
  const [scope, setScope] = useState<LeaseScope>("READ_ONLY");
  const [ttlSeconds, setTtlSeconds] = useState(1800);
  const [selectedTargetId, setSelectedTargetId] = useState(initialTargetId ?? "");
  const [heartbeatSec, setHeartbeatSec] = useState("");

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const loadLeases = useCallback(async () => {
    if (!project) return;
    const request = ++leaseLoad.current;
    try {
      const res = await apiFetch<{ leases: LeaseRecord[] }>(
        `/api/projects/${project.id}/leases`
      );
      if (request === leaseLoad.current) setLeases(res.leases ?? []);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [project, notify]);

  useEffect(() => {
    loadLeases();
  }, [loadLeases]);

  if (!project) {
    return (
      <div className="console-panel rounded-2xl p-10 text-center text-xs text-neutral-400">
        Create or select a project to broker dynamic PostgreSQL credentials.
      </div>
    );
  }

  const targets = project.databaseTargets ?? [];
  const eligibleTargets = targets.filter((target) =>
    !target.isSandbox && !target.disconnectRequestedAt && target.environmentName === selectedEnv
  );
  const activeTargetId = eligibleTargets.some((target) => target.id === selectedTargetId) ? selectedTargetId : "";
  const environmentOptions = project.environments.map(({ name }) => ({ value: name, label: name }));

  const handleRegisterTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!environmentOptions.some(({ value }) => value === targetEnvironment)) return;
    try {
      await apiFetch(`/api/projects/${project.id}/db-targets`, {
        method: "POST",
        body: JSON.stringify({
          name: targetName.trim(),
          environment: targetEnvironment,
          adminConnectionUrl: adminUrl.trim(),
          defaultSchema: defaultSchema.trim() || "public",
        }),
      });
      setTargetName("");
      setTargetEnvironment("");
      setAdminUrl("");
      await onReloadProjects();
      notify("ok", "PostgreSQL target encrypted & registered");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleAssignEnvironment = async (targetId: string) => {
    const environment = targetAssignments[targetId];
    if (!environment) return;
    setAssigningTargetId(targetId);
    try {
      await apiFetch(`/api/projects/${project.id}/db-targets/${targetId}/assign-environment`, {
        method: "POST",
        body: JSON.stringify({ environment }),
      });
      await onReloadProjects();
      notify("ok", `PostgreSQL target assigned to ${environment}`);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setAssigningTargetId(null);
    }
  };

  const handleRotateTargetRoot = async (targetId: string, name: string) => {
    setRotatingTargetId(targetId);
    try {
      await apiFetch(
        `/api/projects/${project.id}/db-targets/${targetId}/rotate`,
        { method: "POST" }
      );
      await onReloadProjects();
      notify(
        "ok",
        `Verified root rotation succeeded on "${name}" (ALTER ROLE + probe SELECT 1)`
      );
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setRotatingTargetId(null);
    }
  };

  const handleIssuePgLease = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const hb = heartbeatSec.trim() ? Number(heartbeatSec) : undefined;
      const res = await apiFetch<{
        credentials: { connectionUrl: string; username: string };
      }>("/api/leases", {
        method: "POST",
        body: JSON.stringify({
          projectId: project.id,
          environment: selectedEnv,
          type: "POSTGRES_DYNAMIC",
          scope,
          ttlSeconds,
          databaseTargetId: activeTargetId || undefined,
          heartbeatIntervalSeconds: hb,
        }),
      });
      setIssuedBanner({
        title: `Dynamic PostgreSQL Role (${res.credentials.username}) · Shown Once`,
        value: res.credentials.connectionUrl,
      });
      await loadLeases();
      notify("ok", "Provisioned ephemeral PostgreSQL role");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleIssueEnvBundle = async () => {
    try {
      const res = await apiFetch<{ bundle: Record<string, string> }>(
        "/api/leases/env-bundle",
        {
          method: "POST",
          body: JSON.stringify({
            projectId: project.id,
            environment: selectedEnv,
            ttlSeconds,
            interpolate: true,
            includePersonalOverrides: true,
          }),
        }
      );
      const formatted = Object.entries(res.bundle)
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
        .join("\n");
      setIssuedBanner({
        title: `Interpolated ${selectedEnv.toUpperCase()} Bundle Lease · Shown Once`,
        value: formatted || "# Empty bundle",
      });
      await loadLeases();
      notify("ok", "Minted interpolated static bundle lease");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleHeartbeat = async (leaseId: string) => {
    try {
      await apiFetch(`/api/leases/${leaseId}/heartbeat`, { method: "POST" });
      await loadLeases();
      notify("ok", "Dead-Man's Switch heartbeat recorded");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRenew = async (leaseId: string) => {
    try {
      await apiFetch(`/api/leases/${leaseId}/renew`, {
        method: "POST",
        body: JSON.stringify({ additionalSeconds: 1800 }),
      });
      await loadLeases();
      notify("ok", "Extended lease TTL +30m (ALTER ROLE VALID UNTIL)");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRevoke = async (lease: LeaseRecord) => {
    if (revoking.includes(lease.id)) return;
    setConfirmRevoke("");
    setRevoking(ids => [...ids, lease.id]);
    try {
      const result = await apiFetch<{ verification?: LeaseRecord["verification"] }>(
        `/api/leases/${lease.id}/revoke`, {
          method: "POST",
          body: JSON.stringify({ reason: "console_manual_revoke" }),
        }
      );
      const evidence = result.verification;
      if (evidence?.state === "CONFIRMED") {
        notify("ok", "PostgreSQL confirmed role removal and zero open sessions.");
      } else if (evidence?.state === "PENDING") {
        notify("err", "Cleanup is pending. Access may still be open.");
      } else {
        notify("ok", "Revocation request processed. Check the lease status below.");
      }
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      await loadLeases();
      setRevoking(ids => ids.filter(id => id !== lease.id));
    }
  };

  return (
    <div className="space-y-6">
      {issuedBanner && (
        <div className="specular-card rounded-2xl border border-white/30 bg-[#08080b] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs font-semibold text-white">
              {issuedBanner.title}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => copyText(issuedBanner.value, "credential")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Copy</span>
              </button>
              <button
                type="button"
                onClick={() => setIssuedBanner(null)}
                className="text-xs text-neutral-400 hover:text-white"
              >
                Dismiss
              </button>
            </div>
          </div>
          <pre className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-black/70 p-3.5 font-mono text-xs text-neutral-100">
            {issuedBanner.value}
          </pre>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left 6 Cols: Registered DB Targets + Verified Rotation */}
        <div className="console-panel space-y-4 rounded-2xl p-5 lg:col-span-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-white">
                PostgreSQL Targets ({targets.length})
              </h3>
              <p className="text-xs text-neutral-400">
                Admin DSNs are envelope-encrypted; rotate root credentials with
                automatic probe verification.
              </p>
            </div>
          </div>

          {canManageTargets && <form onSubmit={handleRegisterTarget} className="space-y-2.5">
            <div className="grid grid-cols-3 gap-2">
              <input
                required
                value={targetName}
                onChange={(e) => setTargetName(e.target.value)}
                placeholder="rds-primary"
                className="noir-input col-span-2 rounded-lg px-3 py-2 font-mono text-xs"
              />
              <input
                value={defaultSchema}
                onChange={(e) => setDefaultSchema(e.target.value)}
                placeholder="public"
                className="noir-input rounded-lg px-3 py-2 font-mono text-xs"
              />
            </div>
            <input
              required
              value={adminUrl}
              onChange={(e) => setAdminUrl(e.target.value)}
              placeholder="postgresql://admin:pass@localhost:5433/app_db"
              className="noir-input w-full rounded-lg px-3 py-2 font-mono text-xs"
            />
            <NoirSelect
              ariaLabel="Environment for the new PostgreSQL target"
              value={targetEnvironment}
              onChange={setTargetEnvironment}
              options={environmentOptions}
              placeholder="Select target environment"
            />
            <button
              type="submit"
              disabled={!targetEnvironment}
              className="w-full rounded-lg border border-white/15 bg-white/5 py-2 text-xs font-semibold text-white transition hover:bg-white hover:text-black disabled:opacity-50"
            >
              Encrypt & Register PostgreSQL Target
            </button>
          </form>}

          {targets.length > 0 && (
            <div className="divide-y divide-white/6 rounded-xl border border-white/8 bg-black/40">
              {targets.map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 font-mono text-xs"
                >
                  <div>
                    <span className="font-semibold text-white">{t.name}</span>
                    <span className="ml-2 text-[10px] text-neutral-500">
                      {t.environmentName ?? "Unassigned"} · {t.defaultSchema}
                      {t.disconnectRequestedAt && " · Disconnecting"}
                    </span>
                  </div>
                  {canManageTargets && !t.isSandbox && !t.disconnectRequestedAt && <button
                    type="button"
                    disabled={rotatingTargetId === t.id}
                    onClick={() => handleRotateTargetRoot(t.id, t.name)}
                    className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/4 px-2.5 py-1 text-[11px] text-neutral-200 hover:bg-white hover:text-black disabled:opacity-50"
                  >
                    <RotateCw
                      className={`h-3 w-3 ${
                        rotatingTargetId === t.id ? "animate-spin" : ""
                      }`}
                    />
                    <span>Verify & Rotate Root</span>
                  </button>}
                  {canManageTargets && !t.isSandbox && !t.disconnectRequestedAt && !t.environmentName && (
                    <div className="flex w-full items-center gap-2">
                      <NoirSelect
                        ariaLabel={`Environment for ${t.name}`}
                        value={targetAssignments[t.id] ?? ""}
                        onChange={(environment) => setTargetAssignments((current) => ({ ...current, [t.id]: environment }))}
                        options={environmentOptions}
                        placeholder="Select environment to assign"
                      />
                      <button type="button" disabled={!targetAssignments[t.id] || assigningTargetId !== null}
                        onClick={() => handleAssignEnvironment(t.id)}
                        className="rounded-md border border-white/15 px-2.5 py-1 text-neutral-200 disabled:opacity-50">
                        Assign environment
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right 6 Cols: Mint Ephemeral Lease */}
        <form
          onSubmit={handleIssuePgLease}
          className="console-panel flex flex-col justify-between space-y-4 rounded-2xl p-5 lg:col-span-6"
        >
          <div>
            <h3 className="text-sm font-semibold text-white">
              Mint Short-Lived Credential Lease ({selectedEnv.toUpperCase()})
            </h3>
            <p className="text-xs text-neutral-400">
              Creates a temporary <code className="font-mono">lease_*</code> SQL
              role with <code className="font-mono">VALID UNTIL</code> and
              scheduled BullMQ PID reaper.
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-neutral-400">
                  Privilege Scope
                </label>
                <NoirSelect
                  mono
                  value={scope}
                  onChange={(v) => setScope(v as LeaseScope)}
                  options={[
                    { value: "READ_ONLY", label: "READ_ONLY (SELECT)" },
                    { value: "READ_WRITE", label: "READ_WRITE (DML)" },
                  ]}
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-neutral-400">
                  Lease TTL
                </label>
                <NoirSelect
                  value={String(ttlSeconds)}
                  onChange={(v) => setTtlSeconds(Number(v))}
                  options={[
                    { value: "300", label: "5 Minutes" },
                    { value: "1800", label: "30 Minutes" },
                    { value: "3600", label: "1 Hour" },
                    { value: "14400", label: "4 Hours" },
                  ]}
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-neutral-400">
                  Database Target
                </label>
                <NoirSelect
                  mono
                  value={activeTargetId}
                  onChange={(v) => setSelectedTargetId(v)}
                  options={[
                    { value: "", label: eligibleTargets.length ? `Default for ${selectedEnv}` : `No target assigned to ${selectedEnv}` },
                    ...eligibleTargets.map((t) => ({
                      value: t.id,
                      label: t.name,
                      badge: t.defaultSchema,
                    })),
                  ]}
                />
              </div>

              <div>
                <label className="block font-mono text-[10px] uppercase text-neutral-400">
                  Dead-Man Heartbeat (s, optional)
                </label>
                <input
                  type="number"
                  min={5}
                  max={3600}
                  value={heartbeatSec}
                  onChange={(e) => setHeartbeatSec(e.target.value)}
                  placeholder="e.g. 60"
                  className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="submit"
              disabled={!eligibleTargets.length}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-white py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Provision Dynamic SQL Role</span>
            </button>
            <button
              type="button"
              onClick={handleIssueEnvBundle}
              className="rounded-lg border border-white/15 bg-white/4 px-3.5 py-2.5 text-xs font-medium text-white hover:bg-white/9"
            >
              Mint Env Bundle
            </button>
          </div>
        </form>
      </div>

      {/* Live Lease Ledger */}
      <div className="console-panel overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-white/8 px-5 py-3.5">
          <span className="font-mono text-xs text-neutral-300 tabular-nums">
            Active & Historical Credential Leases ({leases.length})
          </span>
          <button
            type="button"
            onClick={loadLeases}
            className="font-mono text-xs text-neutral-400 hover:text-white"
          >
            Refresh
          </button>
        </div>

        {leases.length === 0 ? (
          <div className="py-12 text-center font-mono text-xs text-neutral-500">
            No leases minted yet on this project.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-xs tabular-nums">
              <thead className="border-b border-white/8 bg-white/2 text-[10px] uppercase tracking-wider text-neutral-400">
                <tr>
                  <th className="px-5 py-3">Type / Role</th>
                  <th className="px-5 py-3">Env · Scope</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Countdown</th>
                  <th className="px-5 py-3 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {leases.map((l) => (
                  <tr key={l.id} className="hover:bg-white/1.5">
                    <td className="px-5 py-3">
                      <div className="font-semibold text-white">
                        {l.pgRoleName ?? l.type}
                      </div>
                      <div className="text-[10px] text-neutral-500">
                        {l.issuedTo}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-neutral-300">
                      {l.environment?.name} · {l.scope}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                          l.status === "ACTIVE"
                            ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                            : l.status === "REVOKED"
                              ? "border-rose-500/35 bg-rose-500/10 text-rose-300"
                              : "border-white/10 bg-white/3 text-neutral-400"
                        }`}
                      >
                        {l.verification?.state === "PENDING" ? "Cleanup pending" : l.status}
                      </span>
                      {l.verification?.state === "PENDING" && (
                        <div className="mt-2 text-amber-200">
                          Role unconfirmed · Sessions unknown
                          {l.verification.lastAttemptAt && <div>Last attempt {new Date(l.verification.lastAttemptAt).toISOString()}</div>}
                        </div>
                      )}
                      {l.verification?.state === "CONFIRMED" && (
                        <div className="mt-2 text-emerald-200">
                          Role removed · 0 open sessions
                          {l.verification.verifiedAt && <div>Verified {new Date(l.verification.verifiedAt).toISOString()}</div>}
                        </div>
                      )}
                      {l.verification?.state === "UNKNOWN" && <div className="mt-2">No database confirmation recorded</div>}
                    </td>
                    <td className="px-5 py-3 text-neutral-200">
                      {l.status === "ACTIVE"
                        ? formatRemaining(l.expiresAt, nowMs)
                        : l.revocationReason ?? "—"}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {l.verification?.state === "PENDING" && (
                        <button type="button" disabled={revoking.includes(l.id)}
                          className="rounded-sm border border-white/15 px-2 py-1"
                          onClick={() => void handleRevoke(l)}>
                          {revoking.includes(l.id) ? "Retrying…" : "Retry cleanup"}
                        </button>
                      )}
                      {l.status === "ACTIVE" && (
                        <div className="inline-flex items-center gap-1.5">
                          {l.heartbeatIntervalSeconds && (
                            <button
                              type="button"
                              onClick={() => handleHeartbeat(l.id)}
                              className="inline-flex items-center gap-1 rounded-sm border border-white/12 bg-white/4 px-2 py-1 text-[10px] text-neutral-200 hover:text-white"
                              title="Send Dead-Man's Switch heartbeat"
                            >
                              <HeartPulse className="h-3 w-3" />
                              Ping
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRenew(l.id)}
                            className="inline-flex items-center gap-1 rounded-sm border border-white/12 bg-white/4 px-2 py-1 text-[10px] text-neutral-200 hover:text-white"
                          >
                            <Clock className="h-3 w-3" />
                            +30m
                          </button>
                          <button
                            type="button"
                            disabled={revoking.includes(l.id)}
                            onClick={() => confirmRevoke === l.id ? void handleRevoke(l) : setConfirmRevoke(l.id)}
                            className="inline-flex items-center gap-1 rounded-sm border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-300 hover:bg-rose-500/20"
                          >
                            <XCircle className="h-3 w-3" />
                            {confirmRevoke === l.id ? "Confirm revoke" : "Revoke"}
                          </button>
                          {confirmRevoke === l.id && (
                            <button type="button" onClick={() => setConfirmRevoke("")}>Cancel</button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function AiProxyAndAgentsView({
  project,
  selectedEnv,
  notify,
  copyText,
}: {
  project: ProjectSummary | undefined;
  selectedEnv: EnvironmentName;
  notify: NotifyFn;
  copyText: CopyFn;
}) {
  const [agents, setAgents] = useState<AgentIdentityRecord[]>([]);
  const [usageReport, setUsageReport] = useState<AgentUsageReport | null>(null);
  const [agentName, setAgentName] = useState("");
  const [agentDesc, setAgentDesc] = useState("");

  // Scoped proxy form
  const [secretKey, setSecretKey] = useState("LLM_GATEWAY_KEY");
  const [upstreamBaseUrl, setUpstreamBaseUrl] = useState(
    "https://llm-gateway.example.com"
  );
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [allowedPath, setAllowedPath] = useState("/v1/chat/completions");
  const [maxRequests, setMaxRequests] = useState(250);
  const [maxRpm, setMaxRpm] = useState(60);
  const [costPerReq, setCostPerReq] = useState("0.02");
  const [spendCap, setSpendCap] = useState("5.00");
  const [methods, setMethods] = useState<string[]>(["GET", "POST"]);
  const [mintedProxy, setMintedProxy] = useState<{
    proxyToken: string;
    proxyBaseUrl: string;
    tokenHeader: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    if (!project) return;
    try {
      const [agRes, usgRes] = await Promise.all([
        apiFetch<{ agents: AgentIdentityRecord[] }>(
          `/api/projects/${project.id}/agents`
        ),
        apiFetch<AgentUsageReport>(`/api/projects/${project.id}/agent-usage`),
      ]);
      setAgents(agRes.agents ?? []);
      setUsageReport(usgRes);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [project, notify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!project) {
    return (
      <div className="console-panel rounded-2xl p-10 text-center text-xs text-neutral-400">
        Select a project to configure AI-agent firewall proxies and MCP tools.
      </div>
    );
  }

  const toggleMethod = (verb: string) => {
    setMethods((prev) =>
      prev.includes(verb)
        ? prev.length > 1
          ? prev.filter((m) => m !== verb)
          : prev
        : [...prev, verb]
    );
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/projects/${project.id}/agents`, {
        method: "POST",
        body: JSON.stringify({
          name: agentName.trim(),
          description: agentDesc.trim() || undefined,
        }),
      });
      setAgentName("");
      setAgentDesc("");
      await loadData();
      notify("ok", "Registered autonomous agent identity");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRevokeAgent = async (agentId: string) => {
    try {
      await apiFetch(`/api/projects/${project.id}/agents/${agentId}`, {
        method: "DELETE",
      });
      await loadData();
      notify("ok", "Revoked agent identity & active proxy leases");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleMintProxy = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{
        proxy: { proxyToken: string; proxyUrlPath: string; tokenHeader: string };
      }>("/api/leases/scoped-proxy", {
        method: "POST",
        body: JSON.stringify({
          projectId: project.id,
          environment: selectedEnv,
          secretKey: secretKey.trim().toUpperCase(),
          upstreamBaseUrl: upstreamBaseUrl.trim(),
          allowedMethods: methods,
          allowedPathPrefixes: allowedPath
            .split(",")
            .map((p) => p.trim())
            .filter(Boolean),
          maxRequests,
          maxRequestsPerMinute: maxRpm,
          costPerRequestUsd: Number(costPerReq) || undefined,
          spendCapUsd: Number(spendCap) || undefined,
          agentId: selectedAgentId || undefined,
          ttlSeconds: 3600,
        }),
      });
      setMintedProxy({
        proxyToken: res.proxy.proxyToken,
        proxyBaseUrl: `${API_BASE_URL}${res.proxy.proxyUrlPath}`,
        tokenHeader: res.proxy.tokenHeader,
      });
      await loadData();
      notify("ok", "Proxy token created");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        aegislease: {
          command: "npx",
          args: ["-y", "@aegislease/mcp-server"],
          env: {
            AEGIS_API_URL: API_BASE_URL,
            AEGIS_API_TOKEN: "agl_pat_<YOUR_TOKEN>",
            AEGIS_PROJECT_ID: project.id,
          },
        },
      },
    },
    null,
    2
  );

  return (
    <div className="space-y-6">
      {mintedProxy && (
        <div className="specular-card rounded-2xl border border-white/30 bg-[#08080b] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs font-semibold text-white">
              Proxy token ready. The real {secretKey} stays in the vault. Copy the token now; it is shown once.
            </span>
            <button
              type="button"
              onClick={() => copyText(mintedProxy.proxyToken, "Proxy token")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy token
            </button>
          </div>
          <pre className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-black/70 p-3.5 font-mono text-xs text-neutral-100">
            {`curl -X POST "${mintedProxy.proxyBaseUrl}/v1/chat/completions" \\\n  -H "${mintedProxy.tokenHeader}: ${mintedProxy.proxyToken}" \\\n  -H "Content-Type: application/json"`}
          </pre>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Mint Policy-Aware AI Proxy */}
        <form
          onSubmit={handleMintProxy}
          className="console-panel space-y-4 rounded-2xl p-5 lg:col-span-7"
        >
          <div>
            <h3 className="text-sm font-semibold text-white">
              Mint Policy-Aware AI / Contractor API Proxy ({selectedEnv})
            </h3>
            <p className="text-xs text-neutral-400">
              Checked in one Redis Lua call before every request: allowed
              methods, allowed paths, requests per minute, total requests and
              an estimated spend limit (requests × your price per call).
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block font-mono text-[10px] uppercase text-neutral-400">
                Vault Secret Key
              </label>
              <input
                required
                value={secretKey}
                onChange={(e) => setSecretKey(e.target.value.toUpperCase())}
                className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label className="block font-mono text-[10px] uppercase text-neutral-400">
                Upstream Base Origin
              </label>
              <input
                required
                value={upstreamBaseUrl}
                onChange={(e) => setUpstreamBaseUrl(e.target.value)}
                className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label className="block font-mono text-[10px] uppercase text-neutral-400">
                Allowed Path Prefixes
              </label>
              <input
                required
                value={allowedPath}
                onChange={(e) => setAllowedPath(e.target.value)}
                className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block font-mono text-[10px] uppercase text-neutral-400">
                Bind to Agent Identity
              </label>
              <NoirSelect
                mono
                value={selectedAgentId}
                onChange={(v) => setSelectedAgentId(v)}
                options={[
                  { value: "", label: "Unbound / Ad-hoc" },
                  ...agents
                    .filter((a) => !a.revokedAt)
                    .map((a) => ({
                      value: a.id,
                      label: a.name,
                    })),
                ]}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-mono text-[10px] uppercase text-neutral-400">
                  Max Calls
                </label>
                <input
                  type="number"
                  value={maxRequests}
                  onChange={(e) => setMaxRequests(Number(e.target.value))}
                  className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-neutral-400">
                  Max RPM
                </label>
                <input
                  type="number"
                  value={maxRpm}
                  onChange={(e) => setMaxRpm(Number(e.target.value))}
                  className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-mono text-[10px] uppercase text-neutral-400">
                  $/Call Est
                </label>
                <input
                  value={costPerReq}
                  onChange={(e) => setCostPerReq(e.target.value)}
                  className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-neutral-400">
                  Est. limit ($)
                </label>
                <input
                  value={spendCap}
                  onChange={(e) => setSpendCap(e.target.value)}
                  className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(["GET", "POST", "PUT", "PATCH", "DELETE"] as const).map((verb) => (
              <button
                key={verb}
                type="button"
                onClick={() => toggleMethod(verb)}
                className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold transition ${
                  methods.includes(verb)
                    ? "bg-white text-neutral-950"
                    : "border border-white/10 bg-white/3 text-neutral-400"
                }`}
              >
                {verb}
              </button>
            ))}
          </div>

          <button
            type="submit"
            className="w-full rounded-xl bg-white py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
          >
            Create proxy token
          </button>
        </form>

        {/* Agent Identity Registry + MCP Snippet */}
        <div className="space-y-5 lg:col-span-5">
          <div className="console-panel space-y-3.5 rounded-2xl p-5">
            <h3 className="text-sm font-semibold text-white">
              Agent Identity Registry
            </h3>
            <form onSubmit={handleCreateAgent} className="flex gap-2">
              <input
                required
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="autonomous-deploy-agent"
                className="noir-input flex-1 rounded-lg px-3 py-2 font-mono text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-neutral-950"
              >
                <Plus className="h-3.5 w-3.5" />
                Register
              </button>
            </form>

            {agents.length > 0 && (
              <div className="divide-y divide-white/6 rounded-xl border border-white/8 bg-black/40">
                {agents.map((ag) => (
                  <div
                    key={ag.id}
                    className="flex items-center justify-between px-3.5 py-2 font-mono text-xs"
                  >
                    <span
                      className={
                        ag.revokedAt
                          ? "text-neutral-500 line-through"
                          : "text-white"
                      }
                    >
                      {ag.name}
                    </span>
                    {!ag.revokedAt ? (
                      <button
                        type="button"
                        onClick={() => handleRevokeAgent(ag.id)}
                        className="text-neutral-400 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <span className="text-[10px] text-rose-400">REVOKED</span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {usageReport && usageReport.agents.length > 0 && (
              <div className="pt-1 font-mono text-[11px] text-neutral-400 tabular-nums">
                {usageReport.agents.map((u) => (
                  <div
                    key={u.name}
                    className="flex justify-between py-0.5 text-neutral-300"
                  >
                    <span>{u.name}</span>
                    <span>
                      {u.totalUsed} calls used · {u.activeLeases} active
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="console-panel space-y-3 rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Cpu className="h-4 w-4" />
                <span>MCP Agent Server Config</span>
              </div>
              <button
                type="button"
                onClick={() => copyText(mcpSnippet, "mcp.json")}
                className="font-mono text-[11px] text-neutral-300 hover:text-white"
              >
                Copy JSON
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl border border-white/8 bg-black/60 p-3 font-mono text-[10px] leading-relaxed text-neutral-300">
              {mcpSnippet}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
