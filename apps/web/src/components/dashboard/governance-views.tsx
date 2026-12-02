"use client";

import React, { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { AnimatedPrice } from "@/components/motion-primitives";
import {
  CheckCircle2,
  XCircle,
  Download,
  Copy,
  Trash2,
  KeyRound,
  ShieldCheck,
  Laptop,
  Building2,
  CreditCard,
  ExternalLink,
  Check,
  Send,
} from "lucide-react";
import type {
  BillingInterval,
  EnvironmentName,
  OrgRole,
  PaidPlanTier,
  PlanTier,
} from "@aegislease/shared";
import {
  API_BASE_URL,
  apiFetch,
  apiFetchText,
  getStoredSession,
} from "@/lib/api";
import type {
  AuditEntry,
  AuditIntegrityReport,
  BillingSummary,
  CliApiTokenRecord,
  CopyFn,
  DeviceSessionRecord,
  NotifyFn,
  OrgInviteRecord,
  OrgMemberRecord,
  ProjectSummary,
  SamlConfigStatus,
  ScimTokenRecord,
  ServiceTokenRecord,
} from "./types";

export function AuditAndSiemView({
  orgId,
  notify,
}: {
  orgId: string;
  notify: NotifyFn;
}) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [report, setReport] = useState<AuditIntegrityReport | null>(null);
  const [retentionDays, setRetentionDays] = useState(365);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (!orgId) return;
    apiFetch<{ entries: AuditEntry[] }>(`/api/orgs/${orgId}/audit?limit=60`)
      .then((res) => setEntries(res.entries ?? []))
      .catch(() => undefined);

    const session = getStoredSession();
    if (!session) return;

    const es = new EventSource(
      `${API_BASE_URL}/api/orgs/${orgId}/audit/stream?token=${encodeURIComponent(
        session.accessToken
      )}`
    );
    es.addEventListener("connected", () => setSseConnected(true));
    es.addEventListener("audit", (evt) => {
      try {
        const entry = JSON.parse((evt as MessageEvent).data) as AuditEntry;
        setEntries((prev) => [entry, ...prev.filter((e) => e.id !== entry.id)]);
      } catch {
        // ignore
      }
    });
    es.onerror = () => setSseConnected(false);

    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [orgId]);

  const handleVerifyChain = async () => {
    setVerifying(true);
    try {
      const res = await apiFetch<AuditIntegrityReport>(
        `/api/orgs/${orgId}/audit/verify`
      );
      setReport(res);
      notify(
        res.valid ? "ok" : "err",
        res.valid
          ? `Verified ${res.totalEntries} SHA-256 blocks from GENESIS`
          : `Chain tampered at sequence #${res.brokenAtSequence}`
      );
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setVerifying(false);
    }
  };

  const handleSaveRetention = async () => {
    try {
      await apiFetch(`/api/orgs/${orgId}/audit/retention`, {
        method: "PATCH",
        body: JSON.stringify({ auditRetentionDays: retentionDays }),
      });
      notify("ok", `Audit retention policy set to ${retentionDays} days`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleExportSiem = async (format: "jsonl" | "cef") => {
    try {
      const body = await apiFetchText(
        `/api/orgs/${orgId}/audit/export?format=${format}`
      );
      const blob = new Blob([body], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `aegislease-audit-${orgId.slice(0, 8)}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      notify("ok", `Downloaded ${format.toUpperCase()} SIEM archive`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="console-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[11px] ${
              sseConnected
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                : "border-white/10 bg-white/[0.03] text-neutral-400"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                sseConnected ? "animate-pulse bg-emerald-400" : "bg-neutral-500"
              }`}
            />
            {sseConnected ? "LIVE SSE STREAM" : "SSE STANDBY"}
          </span>

          <button
            type="button"
            onClick={handleVerifyChain}
            disabled={verifying}
            className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-neutral-950 hover:bg-neutral-200 disabled:opacity-50"
          >
            {verifying ? "Recomputing SHA-256..." : "Verify Full SHA-256 Chain"}
          </button>

          <button
            type="button"
            onClick={() => handleExportSiem("jsonl")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.03] px-3 py-2 font-mono text-xs text-neutral-200 hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
            JSONL
          </button>
          <button
            type="button"
            onClick={() => handleExportSiem("cef")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.03] px-3 py-2 font-mono text-xs text-neutral-200 hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
            ArcSight CEF
          </button>
        </div>

        <div className="flex items-center gap-2 font-mono text-xs">
          <span className="text-neutral-400">Retention (days):</span>
          <input
            type="number"
            min={7}
            max={3650}
            value={retentionDays}
            onChange={(e) => setRetentionDays(Number(e.target.value))}
            className="noir-input w-20 rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
          />
          <button
            type="button"
            onClick={handleSaveRetention}
            className="rounded-lg border border-white/15 bg-white/[0.05] px-3 py-1.5 text-xs text-white hover:bg-white/[0.12]"
          >
            Save
          </button>
        </div>
      </div>

      {report && (
        <div
          className={`rounded-2xl border p-4 font-mono text-xs tabular-nums ${
            report.valid
              ? "border-emerald-500/35 bg-emerald-500/[0.07] text-emerald-200"
              : "border-rose-500/40 bg-rose-500/10 text-rose-200"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold">
              {report.valid ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : (
                <XCircle className="h-4 w-4 text-rose-400" />
              )}
              {report.valid
                ? `MATHEMATICALLY VERIFIED · ${report.totalEntries} HASH-CHAINED BLOCKS`
                : `INTEGRITY FAILURE AT SEQUENCE #${report.brokenAtSequence} (${report.reason})`}
            </span>
            <span className="text-[11px] opacity-80">
              HEAD: {report.headHash.slice(0, 28)}…
            </span>
          </div>
        </div>
      )}

      <div className="console-panel overflow-hidden rounded-2xl">
        <div className="border-b border-white/[0.08] px-5 py-3.5 font-mono text-xs text-neutral-300 tabular-nums">
          Immutable Organization Ledger ({entries.length} recent blocks)
        </div>
        <div className="divide-y divide-white/[0.06]">
          {entries.map((e) => (
            <div
              key={e.id}
              className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 font-mono text-xs tabular-nums hover:bg-white/[0.015]"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-neutral-500">#{e.sequence}</span>
                  <span className="font-semibold text-white">{e.action}</span>
                  <span className="text-neutral-400">by {e.actor}</span>
                </div>
                <div className="mt-1 text-[10px] text-neutral-500">
                  prev:{e.prevHash.slice(0, 14)}… → hash:
                  <span className="text-neutral-300">
                    {e.entryHash.slice(0, 18)}…
                  </span>
                </div>
              </div>
              <span className="text-[11px] text-neutral-400">
                {new Date(e.createdAt).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function TeamAndTokensView({
  orgId,
  project,
  selectedEnv,
  notify,
  copyText,
}: {
  orgId: string;
  project: ProjectSummary | undefined;
  selectedEnv: EnvironmentName;
  notify: NotifyFn;
  copyText: CopyFn;
}) {
  const [members, setMembers] = useState<OrgMemberRecord[]>([]);
  const [invites, setInvites] = useState<OrgInviteRecord[]>([]);
  const [cliTokens, setCliTokens] = useState<CliApiTokenRecord[]>([]);
  const [serviceTokens, setServiceTokens] = useState<ServiceTokenRecord[]>([]);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<OrgRole>("DEVELOPER");
  const [acceptToken, setAcceptToken] = useState("");

  const [patName, setPatName] = useState("workstation-cli");
  const [stName, setStName] = useState("github-actions-deploy");
  const [stAllowDb, setStAllowDb] = useState(true);
  const [mintedRawToken, setMintedRawToken] = useState<{
    label: string;
    token: string;
  } | null>(null);

  const loadAll = useCallback(async () => {
    if (!orgId) return;
    try {
      const [mRes, iRes, tRes] = await Promise.all([
        apiFetch<{ members: OrgMemberRecord[] }>(`/api/orgs/${orgId}/members`),
        apiFetch<{ invites: OrgInviteRecord[] }>(
          `/api/orgs/${orgId}/invites`
        ).catch(() => ({ invites: [] })),
        apiFetch<{ tokens: CliApiTokenRecord[] }>(
          `/api/orgs/${orgId}/tokens`
        ).catch(() => ({ tokens: [] })),
      ]);
      setMembers(mRes.members ?? []);
      setInvites(iRes.invites ?? []);
      setCliTokens(tRes.tokens ?? []);

      if (project) {
        const stRes = await apiFetch<{ serviceTokens: ServiceTokenRecord[] }>(
          `/api/projects/${project.id}/service-tokens`
        ).catch(() => ({ serviceTokens: [] }));
        setServiceTokens(stRes.serviceTokens ?? []);
      }
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [orgId, project, notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/orgs/${orgId}/invites`, {
        method: "POST",
        body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
      });
      setInviteEmail("");
      await loadAll();
      notify("ok", `Dispatched ${inviteRole} invite to ${inviteEmail}`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/orgs/invites/accept", {
        method: "POST",
        body: JSON.stringify({ token: acceptToken.trim() }),
      });
      setAcceptToken("");
      notify("ok", "Invitation accepted. Reload console to switch workspace.");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleChangeRole = async (userId: string, role: OrgRole) => {
    try {
      await apiFetch(`/api/orgs/${orgId}/members/${userId}`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      });
      await loadAll();
      notify("ok", `Updated member role to ${role}`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    try {
      await apiFetch(`/api/orgs/${orgId}/members/${userId}`, {
        method: "DELETE",
      });
      await loadAll();
      notify("ok", "Removed member & revoked all active sessions/PATs");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleCreatePat = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ rawToken: string }>(
        `/api/orgs/${orgId}/tokens`,
        {
          method: "POST",
          body: JSON.stringify({ name: patName.trim(), expiresInDays: 90 }),
        }
      );
      setMintedRawToken({
        label: "CLI Personal Access Token (agl_pat_...)",
        token: res.rawToken,
      });
      await loadAll();
      notify("ok", "Minted CLI Personal Access Token");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRevokePat = async (tokenId: string) => {
    try {
      await apiFetch(`/api/orgs/${orgId}/tokens/${tokenId}`, {
        method: "DELETE",
      });
      await loadAll();
      notify("ok", "Revoked CLI token in PostgreSQL & O(1) Redis cache");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleCreateServiceToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    try {
      const res = await apiFetch<{ rawToken: string }>(
        `/api/projects/${project.id}/service-tokens`,
        {
          method: "POST",
          body: JSON.stringify({
            name: stName.trim(),
            environment: selectedEnv,
            allowDynamicDb: stAllowDb,
            expiresInDays: 90,
          }),
        }
      );
      setMintedRawToken({
        label: `CI/CD Service Token locked to ${project.name}/${selectedEnv} (agl_st_...)`,
        token: res.rawToken,
      });
      await loadAll();
      notify("ok", "Minted environment-locked CI/CD Service Token");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRevokeServiceToken = async (tokenId: string) => {
    if (!project) return;
    try {
      await apiFetch(`/api/projects/${project.id}/service-tokens/${tokenId}`, {
        method: "DELETE",
      });
      await loadAll();
      notify("ok", "Revoked CI/CD service token");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      {mintedRawToken && (
        <div className="specular-card rounded-2xl border border-white/30 bg-[#08080b] p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-semibold text-white">
              {mintedRawToken.label} · Copy Now (Never Stored in Plaintext)
            </span>
            <button
              type="button"
              onClick={() => copyText(mintedRawToken.token, "Token")}
              className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Token
            </button>
          </div>
          <pre className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-black/70 p-3 font-mono text-xs text-neutral-100">
            {mintedRawToken.token}
          </pre>
        </div>
      )}

      {/* Team Invites & Members */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="console-panel space-y-4 rounded-2xl p-5 lg:col-span-7">
          <h3 className="text-sm font-semibold text-white">
            Workspace Members ({members.length})
          </h3>
          <form onSubmit={handleSendInvite} className="flex flex-wrap gap-2">
            <input
              required
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="teammate@company.com"
              className="noir-input min-w-[180px] flex-1 rounded-lg px-3 py-2 text-xs"
            />
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as OrgRole)}
              className="noir-input rounded-lg px-3 py-2 text-xs"
            >
              <option value="ADMIN" className="bg-black">
                ADMIN
              </option>
              <option value="DEVELOPER" className="bg-black">
                DEVELOPER
              </option>
              <option value="READER" className="bg-black">
                READER
              </option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-neutral-950"
            >
              <Send className="h-3.5 w-3.5" />
              Invite
            </button>
          </form>

          <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-black/40">
            {members.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <div className="font-medium text-white">{m.name}</div>
                  <div className="font-mono text-[11px] text-neutral-400">
                    {m.email}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={m.role}
                    onChange={(e) =>
                      handleChangeRole(m.userId, e.target.value as OrgRole)
                    }
                    className="noir-input rounded px-2 py-1 font-mono text-[11px]"
                  >
                    <option value="OWNER" className="bg-black">
                      OWNER
                    </option>
                    <option value="ADMIN" className="bg-black">
                      ADMIN
                    </option>
                    <option value="DEVELOPER" className="bg-black">
                      DEVELOPER
                    </option>
                    <option value="READER" className="bg-black">
                      READER
                    </option>
                  </select>
                  {m.role !== "OWNER" && (
                    <button
                      type="button"
                      onClick={() => handleRemoveMember(m.userId)}
                      className="text-neutral-400 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {invites.filter((i) => !i.acceptedAt && !i.revokedAt).length > 0 && (
            <div className="space-y-1.5 pt-2">
              <div className="font-mono text-[10px] uppercase text-neutral-500">
                Pending Invitations
              </div>
              {invites
                .filter((i) => !i.acceptedAt && !i.revokedAt)
                .map((inv) => (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between rounded-lg border border-white/[0.06] px-3 py-1.5 font-mono text-xs text-neutral-300"
                  >
                    <span>
                      {inv.email} ({inv.role})
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(
                          `/api/orgs/${orgId}/invites/${inv.id}`,
                          { method: "DELETE" }
                        );
                        await loadAll();
                      }}
                      className="text-[11px] text-neutral-400 hover:text-rose-400"
                    >
                      Revoke
                    </button>
                  </div>
                ))}
            </div>
          )}

          <form onSubmit={handleAcceptInvite} className="flex gap-2 pt-2">
            <input
              value={acceptToken}
              onChange={(e) => setAcceptToken(e.target.value)}
              placeholder="Have an invite token? Paste agl_inv_..."
              className="noir-input flex-1 rounded-lg px-3 py-1.5 font-mono text-xs"
            />
            <button
              type="submit"
              disabled={!acceptToken.trim()}
              className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-white disabled:opacity-40"
            >
              Join
            </button>
          </form>
        </div>

        {/* CLI PATs & CI/CD Service Tokens */}
        <div className="space-y-5 lg:col-span-5">
          <div className="console-panel space-y-3.5 rounded-2xl p-5">
            <h3 className="text-sm font-semibold text-white">
              CLI Personal Access Tokens (agl_pat_)
            </h3>
            <form onSubmit={handleCreatePat} className="flex gap-2">
              <input
                required
                value={patName}
                onChange={(e) => setPatName(e.target.value)}
                className="noir-input flex-1 rounded-lg px-3 py-2 font-mono text-xs"
              />
              <button
                type="submit"
                className="rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-neutral-950"
              >
                Mint PAT
              </button>
            </form>
            {cliTokens.map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-black/40 px-3 py-2 font-mono text-xs"
              >
                <div>
                  <span className="text-white">{t.name}</span>
                  <span className="ml-2 text-[10px] text-neutral-500">
                    {t.tokenPrefix}…
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleRevokePat(t.id)}
                  className="text-neutral-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          {project && (
            <div className="console-panel space-y-3.5 rounded-2xl p-5">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  CI/CD Service Tokens ({project.name} / {selectedEnv})
                </h3>
                <p className="text-[11px] text-neutral-400">
                  Read-only <code className="font-mono">agl_st_</code> tokens
                  locked strictly to 1 project &amp; 1 environment.
                </p>
              </div>

              <form onSubmit={handleCreateServiceToken} className="space-y-2.5">
                <input
                  required
                  value={stName}
                  onChange={(e) => setStName(e.target.value)}
                  className="noir-input w-full rounded-lg px-3 py-2 font-mono text-xs"
                />
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs text-neutral-300">
                    <input
                      type="checkbox"
                      checked={stAllowDb}
                      onChange={(e) => setStAllowDb(e.target.checked)}
                      className="accent-white"
                    />
                    <span>Allow dynamic PostgreSQL lease</span>
                  </label>
                  <button
                    type="submit"
                    className="rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950"
                  >
                    Mint CI Token
                  </button>
                </div>
              </form>

              {serviceTokens.map((st) => (
                <div
                  key={st.id}
                  className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-black/40 px-3 py-2 font-mono text-xs"
                >
                  <div>
                    <span className="text-white">{st.name}</span>
                    <span className="ml-2 text-[10px] text-neutral-400">
                      [{st.environmentName}]
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRevokeServiceToken(st.id)}
                    className="text-neutral-400 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function SecurityAndSsoView({
  orgId,
  planTier,
  twoFactorEnabled,
  onProfileRefresh,
  onJumpToUpgrade,
  notify,
  copyText,
}: {
  orgId: string;
  planTier: PlanTier;
  twoFactorEnabled: boolean;
  onProfileRefresh: () => Promise<void>;
  onJumpToUpgrade: () => void;
  notify: NotifyFn;
  copyText: CopyFn;
}) {
  const [sessions, setSessions] = useState<DeviceSessionRecord[]>([]);
  const [saml, setSaml] = useState<SamlConfigStatus | null>(null);
  const [scimTokens, setScimTokens] = useState<ScimTokenRecord[]>([]);

  // 2FA Enrollment
  const [enrollData, setEnrollData] = useState<{
    secret: string;
    otpauthUrl: string;
  } | null>(null);
  const [confirmCode, setConfirmCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disablePassword, setDisablePassword] = useState("");

  // SAML Config
  const [idpEntityId, setIdpEntityId] = useState("");
  const [ssoUrl, setSsoUrl] = useState("");
  const [certificate, setCertificate] = useState("");
  const [newScimRaw, setNewScimRaw] = useState<string | null>(null);

  const loadSecurity = useCallback(async () => {
    try {
      const [sesRes, samlRes, scimRes] = await Promise.all([
        apiFetch<{ sessions: DeviceSessionRecord[] }>("/api/auth/sessions"),
        apiFetch<SamlConfigStatus>(`/api/orgs/${orgId}/saml/config`).catch(
          () => null
        ),
        apiFetch<{ tokens: ScimTokenRecord[] }>(
          `/api/orgs/${orgId}/scim/tokens`
        ).catch(() => ({ tokens: [] })),
      ]);
      setSessions(sesRes.sessions ?? []);
      setSaml(samlRes);
      if (samlRes?.idpEntityId) setIdpEntityId(samlRes.idpEntityId);
      if (samlRes?.ssoUrl) setSsoUrl(samlRes.ssoUrl);
      setScimTokens(scimRes.tokens ?? []);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [orgId, notify]);

  useEffect(() => {
    loadSecurity();
  }, [loadSecurity]);

  const handleStartEnroll = async () => {
    try {
      const res = await apiFetch<{ secret: string; otpauthUrl: string }>(
        "/api/auth/2fa/enroll",
        { method: "POST" }
      );
      setEnrollData(res);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleConfirmEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ recoveryCodes: string[] }>(
        "/api/auth/2fa/confirm",
        {
          method: "POST",
          body: JSON.stringify({ code: confirmCode.trim() }),
        }
      );
      setRecoveryCodes(res.recoveryCodes);
      setEnrollData(null);
      setConfirmCode("");
      await onProfileRefresh();
      notify("ok", "TOTP Two-Factor Authentication enabled");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/auth/2fa/disable", {
        method: "POST",
        body: JSON.stringify({ password: disablePassword }),
      });
      setDisablePassword("");
      await onProfileRefresh();
      notify("ok", "Two-factor authentication disabled");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleSaveSaml = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/orgs/${orgId}/saml/config`, {
        method: "POST",
        body: JSON.stringify({
          idpEntityId: idpEntityId.trim(),
          ssoUrl: ssoUrl.trim(),
          certificate: certificate.trim(),
        }),
      });
      setCertificate("");
      await loadSecurity();
      notify("ok", "Configured W3C XML-DSig SAML 2.0 Identity Provider");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleMintScim = async () => {
    try {
      const res = await apiFetch<{ rawToken: string }>(
        `/api/orgs/${orgId}/scim/tokens`,
        { method: "POST" }
      );
      setNewScimRaw(res.rawToken);
      await loadSecurity();
      notify("ok", "Minted RFC 7644 SCIM 2.0 bearer token");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      {recoveryCodes && (
        <div className="specular-card rounded-2xl border border-white/35 bg-[#08080b] p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-semibold text-white">
              Save Your 8 Single-Use Backup Recovery Codes Now
            </span>
            <button
              type="button"
              onClick={() => copyText(recoveryCodes.join("\n"), "Recovery codes")}
              className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950"
            >
              Copy All Codes
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs text-neutral-100 sm:grid-cols-4">
            {recoveryCodes.map((c) => (
              <div
                key={c}
                className="rounded border border-white/10 bg-black/60 px-2.5 py-1.5 text-center"
              >
                {c}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* TOTP 2FA + Active Sessions */}
        <div className="space-y-5 lg:col-span-6">
          <div className="console-panel space-y-4 rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-white" />
                <h3 className="text-sm font-semibold text-white">
                  Authenticator 2FA (RFC 6238 TOTP)
                </h3>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                  twoFactorEnabled
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-white/[0.06] text-neutral-400"
                }`}
              >
                {twoFactorEnabled ? "ENABLED" : "NOT ENROLLED"}
              </span>
            </div>

            {!twoFactorEnabled ? (
              !enrollData ? (
                <button
                  type="button"
                  onClick={handleStartEnroll}
                  className="w-full rounded-xl bg-white py-2.5 text-xs font-semibold text-neutral-950 hover:bg-neutral-200"
                >
                  Enroll Authenticator App
                </button>
              ) : (
                <form onSubmit={handleConfirmEnroll} className="space-y-3">
                  <div className="rounded-xl border border-white/10 bg-black/60 p-3 font-mono text-xs">
                    <div className="text-[10px] text-neutral-500">
                      BASE32 SECRET (ANY RFC 6238 TOTP AUTHENTICATOR APP):
                    </div>
                    <div className="mt-1 break-all font-semibold text-white">
                      {enrollData.secret}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      required
                      maxLength={6}
                      value={confirmCode}
                      onChange={(e) =>
                        setConfirmCode(e.target.value.replace(/\D/g, ""))
                      }
                      placeholder="6-digit code"
                      className="noir-input flex-1 rounded-lg px-3 py-2 font-mono text-xs tracking-widest"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-neutral-950"
                    >
                      Verify & Activate
                    </button>
                  </div>
                </form>
              )
            ) : (
              <form onSubmit={handleDisable2fa} className="flex gap-2">
                <input
                  required
                  type="password"
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  placeholder="Confirm account password to disable"
                  className="noir-input flex-1 rounded-lg px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300 hover:bg-rose-500/20"
                >
                  Disable 2FA
                </button>
              </form>
            )}
          </div>

          <div className="console-panel space-y-3.5 rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Laptop className="h-4 w-4 text-white" />
                <h3 className="text-sm font-semibold text-white">
                  Active Device Sessions ({sessions.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch("/api/auth/sessions/revoke-all", {
                    method: "POST",
                  });
                  await loadSecurity();
                  notify("ok", "Revoked all refresh sessions");
                }}
                className="font-mono text-[11px] text-rose-300 hover:text-rose-200"
              >
                Revoke All
              </button>
            </div>

            <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-black/40">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 font-mono text-xs"
                >
                  <div className="truncate">
                    <div className="truncate text-white">
                      {s.userAgent?.slice(0, 42) || "Authenticated Client"}
                    </div>
                    <div className="text-[10px] text-neutral-500">
                      IP: {s.ipAddress ?? "local"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/auth/sessions/${s.id}`, {
                        method: "DELETE",
                      });
                      await loadSecurity();
                    }}
                    className="text-[11px] text-neutral-400 hover:text-rose-400"
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Enterprise SAML 2.0 + SCIM 2.0 (Citadel Plan Gate) */}
        <div className="space-y-5 lg:col-span-6">
          {planTier !== "CITADEL" ? (
            <div className="featured-shield-card flex h-full flex-col justify-between rounded-2xl border border-white/30 p-6">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/[0.06] px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-white">
                  <Building2 className="h-3 w-3" />
                  Citadel Enterprise Gate
                </div>
                <h3 className="mt-4 text-lg font-semibold text-white">
                  Enterprise SAML 2.0 SSO &amp; SCIM 2.0 Provisioning
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-neutral-300">
                  Your current workspace is on{" "}
                  <strong className="text-white">{planTier}</strong> (Google
                  &amp; GitHub OAuth + TOTP 2FA are included). Upgrade to{" "}
                  <strong className="text-white">Citadel</strong> to unlock
                  custom W3C XML-DSig SAML 2.0 federation and automated RFC 7644
                  SCIM 2.0 user lifecycle offboarding.
                </p>
                <ul className="mt-5 space-y-2 text-xs text-neutral-300">
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-white" />
                    <span>SP-initiated SAML 2.0 with replay-guarded assertions</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-white" />
                    <span>Automated SCIM 2.0 joiner/leaver session &amp; PAT revocation</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-white" />
                    <span>External KMS auto-unseal &amp; 10-year audit retention</span>
                  </li>
                </ul>
              </div>
              <button
                type="button"
                onClick={onJumpToUpgrade}
                className="mt-6 w-full rounded-xl bg-white py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
              >
                Upgrade Workspace to Citadel →
              </button>
            </div>
          ) : (
            <>
              <form
                onSubmit={handleSaveSaml}
                className="console-panel space-y-3.5 rounded-2xl p-5"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-white" />
                    <h3 className="text-sm font-semibold text-white">
                      Enterprise SAML 2.0 SSO
                    </h3>
                  </div>
                  <span className="font-mono text-[10px] text-neutral-400">
                    {saml?.configured ? "CONFIGURED" : "UNCONFIGURED"}
                  </span>
                </div>

                {saml && (
                  <div className="rounded-xl border border-white/[0.07] bg-black/50 p-3 font-mono text-[10px] text-neutral-400">
                    <div>SP Entity ID: {saml.spEntityId}</div>
                    <div className="mt-1">ACS URL: {saml.acsUrl}</div>
                  </div>
                )}

                <input
                  required
                  value={idpEntityId}
                  onChange={(e) => setIdpEntityId(e.target.value)}
                  placeholder="IdP Issuer / Entity ID (https://idp.company.internal/metadata)"
                  className="noir-input w-full rounded-lg px-3 py-2 font-mono text-xs"
                />
                <input
                  required
                  value={ssoUrl}
                  onChange={(e) => setSsoUrl(e.target.value)}
                  placeholder="IdP HTTP-Redirect SSO URL (https://...)"
                  className="noir-input w-full rounded-lg px-3 py-2 font-mono text-xs"
                />
                <textarea
                  required
                  rows={3}
                  value={certificate}
                  onChange={(e) => setCertificate(e.target.value)}
                  placeholder="-----BEGIN CERTIFICATE----- ..."
                  className="noir-input w-full rounded-lg p-3 font-mono text-xs"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="flex-1 rounded-xl bg-white py-2 text-xs font-semibold text-neutral-950"
                  >
                    Save SAML 2.0 Provider
                  </button>
                  {saml?.configured && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/orgs/${orgId}/saml/config`, {
                          method: "DELETE",
                        });
                        await loadSecurity();
                        notify("ok", "Removed SAML configuration");
                      }}
                      className="rounded-xl border border-white/15 px-3 py-2 text-xs text-neutral-300 hover:text-rose-300"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </form>

              <div className="console-panel space-y-3.5 rounded-2xl p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      SCIM 2.0 Directory Provisioning
                    </h3>
                    <p className="font-mono text-[10px] text-neutral-500">
                      Base URL: {API_BASE_URL}/scim/v2
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleMintScim}
                    className="rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950"
                  >
                    Mint SCIM Token
                  </button>
                </div>

                {newScimRaw && (
                  <div className="flex items-center justify-between rounded-lg border border-white/25 bg-black/70 px-3 py-2 font-mono text-xs text-white">
                    <span className="truncate pr-2">{newScimRaw}</span>
                    <button
                      type="button"
                      onClick={() => copyText(newScimRaw, "SCIM Token")}
                      className="shrink-0 underline"
                    >
                      Copy
                    </button>
                  </div>
                )}

                {scimTokens.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-black/40 px-3 py-2 font-mono text-xs"
                  >
                    <span className="text-neutral-200">{t.tokenPrefix}…</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(
                          `/api/orgs/${orgId}/scim/tokens/${t.id}`,
                          { method: "DELETE" }
                        );
                        await loadSecurity();
                        notify("ok", "Revoked SCIM bearer token");
                      }}
                      className="text-neutral-400 hover:text-rose-400"
                    >
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function BillingAndQuotasView({
  orgId,
  initialUpgradeTier,
  initialInterval,
  notify,
}: {
  orgId: string;
  initialUpgradeTier?: PaidPlanTier | null;
  initialInterval?: BillingInterval;
  notify: NotifyFn;
}) {
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [interval, setIntervalState] = useState<BillingInterval>(
    initialInterval ?? "annual"
  );
  const [busyTier, setBusyTier] = useState<string | null>(null);
  const [openingPortal, setOpeningPortal] = useState(false);

  const loadBilling = useCallback(async () => {
    if (!orgId) return;
    try {
      const res = await apiFetch<BillingSummary>(`/api/orgs/${orgId}/billing`);
      setSummary(res);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [orgId, notify]);

  useEffect(() => {
    loadBilling();
  }, [loadBilling]);

  const handleCheckout = async (tier: PaidPlanTier) => {
    setBusyTier(tier);
    try {
      const res = await apiFetch<{ checkoutUrl: string }>(
        `/api/orgs/${orgId}/billing/checkout`,
        {
          method: "POST",
          body: JSON.stringify({ tier, interval }),
        }
      );
      window.location.href = res.checkoutUrl;
    } catch (err) {
      notify("err", (err as Error).message);
      setBusyTier(null);
    }
  };

  const handlePortal = async () => {
    setOpeningPortal(true);
    try {
      const res = await apiFetch<{ portalUrl: string }>(
        `/api/orgs/${orgId}/billing/portal`,
        { method: "POST" }
      );
      window.location.href = res.portalUrl;
    } catch (err) {
      notify("err", (err as Error).message);
      setOpeningPortal(false);
    }
  };

  if (!summary) {
    return (
      <div className="console-panel rounded-2xl p-10 text-center font-mono text-xs text-neutral-400">
        Loading workspace billing &amp; quota telemetry...
      </div>
    );
  }

  const paidTiers: PaidPlanTier[] = ["WARD", "SHIELD", "CITADEL"];

  return (
    <div className="space-y-6">
      {/* Current Subscription & Usage Telemetry */}
      <div className="console-panel rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div>
            <div className="flex items-center gap-2.5">
              <CreditCard className="h-4 w-4 text-white" />
              <h3 className="text-base font-semibold text-white">
                {summary.organizationName} · {summary.planTier} Plan
              </h3>
              <span className="rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 font-mono text-[10px] uppercase text-neutral-200">
                {summary.subscriptionStatus}
              </span>
            </div>
            <p className="mt-1 text-xs text-neutral-400">
              Merchant of Record billing powered by{" "}
              <strong className="text-neutral-200">Dodo Payments</strong> (
              {summary.environment}).
            </p>
          </div>

          {summary.hasCustomerPortal && (
            <button
              type="button"
              onClick={handlePortal}
              disabled={openingPortal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-neutral-950 hover:bg-neutral-200"
            >
              <span>
                {openingPortal
                  ? "Opening Portal..."
                  : "Manage Invoices & Subscription"}
              </span>
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-4">
          {[
            {
              label: "RBAC Seats",
              used: summary.usage.seatsUsed,
              max: summary.quotas.maxSeats,
            },
            {
              label: "Encrypted Projects",
              used: summary.usage.projectsUsed,
              max: summary.quotas.maxProjects,
            },
            {
              label: "PostgreSQL Targets",
              used: summary.usage.dbTargetsUsed,
              max: summary.quotas.maxDbTargets,
            },
            {
              label: "Active Leases",
              used: summary.usage.activeLeases,
              max: 999,
              unbounded: true,
            },
          ].map((m) => {
            const pct = Math.min(100, Math.round((m.used / m.max) * 100));
            return (
              <div
                key={m.label}
                className="rounded-xl border border-white/[0.07] bg-black/40 p-4 tabular-nums"
              >
                <div className="font-mono text-[10px] uppercase text-neutral-500">
                  {m.label}
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-white">
                  {m.used}{" "}
                  {!m.unbounded && (
                    <span className="text-xs font-normal text-neutral-500">
                      / {m.max >= 1000 ? "∞" : m.max}
                    </span>
                  )}
                </div>
                {!m.unbounded && (
                  <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-white"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Upgrade Plan Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-white">
            Workspace Tier Allocations
          </h3>
          <p className="text-xs text-neutral-400">
            Upgrades reconcile automatically via signed Standard Webhooks.
          </p>
        </div>

        <div className="relative inline-flex items-center rounded-xl border border-white/[0.14] bg-[#09090b] p-1">
          <button
            type="button"
            onClick={() => setIntervalState("monthly")}
            className={`relative z-10 rounded-lg px-3.5 py-1 text-xs font-semibold transition-colors ${
              interval === "monthly"
                ? "text-neutral-950"
                : "text-neutral-400 hover:text-white"
            }`}
          >
            {interval === "monthly" && (
              <motion.span
                layoutId="console-billing-pill"
                transition={{ type: "spring", stiffness: 440, damping: 32 }}
                className="absolute inset-0 -z-10 rounded-lg bg-white"
              />
            )}
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setIntervalState("annual")}
            className={`relative z-10 rounded-lg px-3.5 py-1 text-xs font-semibold transition-colors ${
              interval === "annual"
                ? "text-neutral-950"
                : "text-neutral-400 hover:text-white"
            }`}
          >
            {interval === "annual" && (
              <motion.span
                layoutId="console-billing-pill"
                transition={{ type: "spring", stiffness: 440, damping: 32 }}
                className="absolute inset-0 -z-10 rounded-lg bg-white"
              />
            )}
            Annual (-20%)
          </button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        {paidTiers.map((tierKey) => {
          const p = summary.pricing[tierKey];
          const q = summary.allQuotas[tierKey];
          const price =
            interval === "annual"
              ? p.annualMonthlyEquivalentUsd
              : p.monthlyUsd;
          const isCurrent = summary.planTier === tierKey;
          const isHighlighted =
            initialUpgradeTier === tierKey || tierKey === "SHIELD";

          return (
            <div
              key={tierKey}
              className={`flex flex-col justify-between rounded-2xl border p-6 ${
                isHighlighted
                  ? "featured-shield-card border-white/35"
                  : "console-panel"
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-base font-semibold text-white">
                    {tierKey}
                  </span>
                  {tierKey === "SHIELD" && (
                    <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[10px] font-bold text-neutral-950">
                      RECOMMENDED
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-neutral-400">{p.tagline}</p>

                <div className="mt-4 flex items-baseline gap-1 border-b border-white/[0.08] pb-4 tabular-nums">
                  <AnimatedPrice
                    value={price}
                    className="text-3xl font-bold text-white"
                  />
                  <span className="text-xs text-neutral-400">
                    / workspace / mo
                  </span>
                </div>

                <ul className="mt-4 space-y-2 text-xs text-neutral-300">
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-white" />
                    <span>
                      Up to {q.maxSeats >= 1000 ? "Unlimited" : q.maxSeats} team
                      seats
                    </span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-white" />
                    <span>
                      {q.maxProjects >= 1000 ? "Unlimited" : q.maxProjects}{" "}
                      projects · {q.maxDbTargets >= 100 ? "Unlimited" : q.maxDbTargets}{" "}
                      DB targets
                    </span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-white" />
                    <span>
                      AI Proxy Firewall &amp; MCP:{" "}
                      {q.allowScopedProxy ? "Included" : "None"}
                    </span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-white" />
                    <span>
                      Tenant Master KEK Rotation:{" "}
                      {q.allowKekRotation ? "Included" : "Shield+"}
                    </span>
                  </li>
                </ul>
              </div>

              <button
                type="button"
                disabled={isCurrent || busyTier !== null}
                onClick={() => handleCheckout(tierKey)}
                className={`mt-6 w-full rounded-xl py-2.5 text-xs font-semibold transition ${
                  isCurrent
                    ? "border border-white/15 bg-white/[0.04] text-neutral-400"
                    : "bg-white text-neutral-950 hover:bg-neutral-200"
                }`}
              >
                {isCurrent
                  ? "Current Active Tier"
                  : busyTier === tierKey
                    ? "Redirecting to Dodo Checkout..."
                    : `Upgrade to ${tierKey} →`}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
