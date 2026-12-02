"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Search,
  Plus,
  Upload,
  Download,
  Eye,
  EyeOff,
  Copy,
  Trash2,
  RotateCcw,
  KeyRound,
  Folder,
  Tag,
  UserCog,
  Check,
  AlertTriangle,
} from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { apiFetch, apiFetchText } from "@/lib/api";
import type {
  CopyFn,
  DriftComparisonReport,
  NotifyFn,
  PersonalOverrideRecord,
  ProjectSummary,
  SecretMetadata,
} from "./types";

export function VaultExplorerView({
  orgId,
  project,
  selectedEnv,
  notify,
  copyText,
  onReloadProjects,
}: {
  orgId: string;
  project: ProjectSummary | undefined;
  selectedEnv: EnvironmentName;
  notify: NotifyFn;
  copyText: CopyFn;
  onReloadProjects: () => Promise<void>;
}) {
  const [secrets, setSecrets] = useState<SecretMetadata[]>([]);
  const [overrides, setOverrides] = useState<PersonalOverrideRecord[]>([]);
  const [search, setSearch] = useState("");
  const [folderFilter, setFolderFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, string>>({});

  // Create / Rotate secret form
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [folder, setFolder] = useState("");
  const [tagsInput, setTagsInput] = useState("");

  // Drawers
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkContent, setBulkContent] = useState("");
  const [bulkOverwrite, setBulkOverwrite] = useState(true);

  const [showOverridePanel, setShowOverridePanel] = useState(false);
  const [overrideKey, setOverrideKey] = useState("");
  const [overrideValue, setOverrideValue] = useState("");

  const [ttlPolicyInput, setTtlPolicyInput] = useState<number>(3600);
  const [rotatingKek, setRotatingKek] = useState(false);

  const currentEnvMeta = project?.environments.find(
    (e) => e.name === selectedEnv
  );

  useEffect(() => {
    if (currentEnvMeta) {
      setTtlPolicyInput(currentEnvMeta.maxLeaseTtlSeconds);
    }
  }, [currentEnvMeta]);

  const loadSecrets = useCallback(async () => {
    if (!project) {
      setSecrets([]);
      return;
    }
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("search", search.trim());
      if (folderFilter.trim()) qs.set("folder", folderFilter.trim());
      if (tagFilter.trim()) qs.set("tag", tagFilter.trim());
      const suffix = qs.toString() ? `?${qs.toString()}` : "";

      const [secRes, ovrRes] = await Promise.all([
        apiFetch<{ secrets: SecretMetadata[] }>(
          `/api/projects/${project.id}/environments/${selectedEnv}/secrets${suffix}`
        ),
        apiFetch<PersonalOverrideRecord[]>(
          `/api/projects/${project.id}/environments/${selectedEnv}/personal-overrides`
        ).catch(() => [] as PersonalOverrideRecord[]),
      ]);

      setSecrets(secRes.secrets ?? []);
      setOverrides(Array.isArray(ovrRes) ? ovrRes : []);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [project, selectedEnv, search, folderFilter, tagFilter, notify]);

  useEffect(() => {
    loadSecrets();
  }, [loadSecrets]);

  if (!project) {
    return (
      <div className="console-panel rounded-2xl p-10 text-center">
        <p className="text-sm text-neutral-300">
          Create your first project from the left sidebar to begin storing
          envelope-encrypted secrets.
        </p>
      </div>
    );
  }

  const handleUpsert = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const tags = tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      await apiFetch("/api/secrets", {
        method: "POST",
        body: JSON.stringify({
          projectId: project.id,
          environment: selectedEnv,
          key: key.trim().toUpperCase(),
          value,
          folder: folder.trim() || undefined,
          tags: tags.length > 0 ? tags : undefined,
        }),
      });
      setKey("");
      setValue("");
      setFolder("");
      setTagsInput("");
      setRevealed({});
      await loadSecrets();
      notify("ok", `Encrypted & stored ${key.trim().toUpperCase()}`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ importedCount: number; skippedCount: number }>(
        "/api/secrets/bulk-import",
        {
          method: "POST",
          body: JSON.stringify({
            projectId: project.id,
            environment: selectedEnv,
            dotenvContent: bulkContent,
            overwrite: bulkOverwrite,
          }),
        }
      );
      setBulkContent("");
      setShowBulkModal(false);
      await loadSecrets();
      notify(
        "ok",
        `Bulk imported ${res.importedCount} secrets (${res.skippedCount} skipped)`
      );
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleExport = async (format: "dotenv" | "json") => {
    try {
      const content = await apiFetchText(
        `/api/projects/${project.id}/environments/${selectedEnv}/export?format=${format}`
      );
      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download =
        format === "dotenv"
          ? `${project.name}.${selectedEnv}.env`
          : `${project.name}.${selectedEnv}.secrets.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify("ok", `Exported ${selectedEnv} secrets as ${format.toUpperCase()}`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleReveal = async (secretId: string) => {
    if (revealed[secretId] !== undefined) {
      setRevealed((prev) => {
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
      setRevealed((prev) => ({ ...prev, [secretId]: res.value }));
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRollback = async (secretId: string, targetVersion: number) => {
    try {
      await apiFetch(`/api/secrets/${secretId}/rollback`, {
        method: "POST",
        body: JSON.stringify({ targetVersion }),
      });
      setRevealed({});
      await loadSecrets();
      notify("ok", `Rolled back secret to v${targetVersion}`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleDeleteSecret = async (secretId: string, secretKey: string) => {
    try {
      await apiFetch(`/api/secrets/${secretId}`, { method: "DELETE" });
      await loadSecrets();
      notify("ok", `Deleted ${secretKey} from ${selectedEnv}`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/secrets/personal-overrides", {
        method: "POST",
        body: JSON.stringify({
          projectId: project.id,
          environment: selectedEnv,
          key: overrideKey.trim().toUpperCase(),
          value: overrideValue,
        }),
      });
      setOverrideKey("");
      setOverrideValue("");
      await loadSecrets();
      notify("ok", "Personal developer override saved");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleDeleteOverride = async (overrideId: string) => {
    try {
      await apiFetch(`/api/secrets/personal-overrides/${overrideId}`, {
        method: "DELETE",
      });
      await loadSecrets();
      notify("ok", "Personal override removed");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleUpdateEnvTtl = async () => {
    try {
      await apiFetch(
        `/api/projects/${project.id}/environments/${selectedEnv}`,
        {
          method: "PATCH",
          body: JSON.stringify({ maxLeaseTtlSeconds: ttlPolicyInput }),
        }
      );
      await onReloadProjects();
      notify("ok", `Updated ${selectedEnv} max lease TTL to ${ttlPolicyInput}s`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRotateOrgKek = async () => {
    setRotatingKek(true);
    try {
      const res = await apiFetch<{
        newKekVersion: number;
        rewrappedSecretVersions: number;
      }>(`/api/orgs/${orgId}/rotate-kek`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await loadSecrets();
      notify(
        "ok",
        `Rotated Tenant KEK → v${res.newKekVersion} (${res.rewrappedSecretVersions} DEKs re-wrapped, 0 ciphertexts decrypted)`
      );
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setRotatingKek(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action & Search Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-neutral-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter UPPER_SNAKE_CASE keys..."
              className="noir-input w-full rounded-lg py-2 pl-8 pr-3 font-mono text-xs"
            />
          </div>
          <input
            value={folderFilter}
            onChange={(e) => setFolderFilter(e.target.value)}
            placeholder="Folder (e.g. payments)"
            className="noir-input w-40 rounded-lg px-3 py-2 font-mono text-xs"
          />
          <input
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            placeholder="Tag (e.g. pci)"
            className="noir-input w-32 rounded-lg px-3 py-2 font-mono text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowOverridePanel((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.03] px-3 py-2 text-xs text-neutral-200 transition hover:bg-white/[0.07]"
          >
            <UserCog className="h-3.5 w-3.5" />
            <span>My Overrides ({overrides.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setShowBulkModal((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.03] px-3 py-2 text-xs text-neutral-200 transition hover:bg-white/[0.07]"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import .env</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport("dotenv")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.03] px-3 py-2 text-xs text-neutral-200 transition hover:bg-white/[0.07]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export .env</span>
          </button>
          <button
            type="button"
            onClick={handleRotateOrgKek}
            disabled={rotatingKek}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/[0.06] px-3 py-2 font-mono text-xs font-medium text-white transition hover:bg-white hover:text-black disabled:opacity-50"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>{rotatingKek ? "Re-wrapping..." : "Rotate Tenant KEK"}</span>
          </button>
        </div>
      </div>

      {/* Bulk .env Import Drawer */}
      {showBulkModal && (
        <form
          onSubmit={handleBulkImport}
          className="console-panel space-y-4 rounded-2xl p-5"
        >
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-white">
              Bulk Import <code className="font-mono">.env</code> into{" "}
              <span className="uppercase">{selectedEnv}</span>
            </div>
            <label className="flex items-center gap-2 text-xs text-neutral-300">
              <input
                type="checkbox"
                checked={bulkOverwrite}
                onChange={(e) => setBulkOverwrite(e.target.checked)}
                className="accent-white"
              />
              <span>Overwrite existing keys (creates new version)</span>
            </label>
          </div>
          <textarea
            required
            rows={5}
            value={bulkContent}
            onChange={(e) => setBulkContent(e.target.value)}
            placeholder={
              "# Comments and quotes are parsed cleanly\nDATABASE_HOST=db.internal\nAPI_URL=https://${DATABASE_HOST}:5432"
            }
            spellCheck={false}
            className="noir-input w-full rounded-xl p-3.5 font-mono text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowBulkModal(false)}
              className="rounded-lg px-3 py-1.5 text-xs text-neutral-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-white px-4 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-neutral-200"
            >
              Encrypt & Import All
            </button>
          </div>
        </form>
      )}

      {/* Personal Developer Overrides Drawer */}
      {showOverridePanel && (
        <div className="console-panel space-y-4 rounded-2xl p-5">
          <div>
            <div className="text-xs font-semibold text-white">
              Personal Developer Overrides ({selectedEnv})
            </div>
            <p className="mt-0.5 text-[11px] text-neutral-400">
              Overrides apply exclusively to your own{" "}
              <code className="font-mono text-neutral-200">
                npx aegislease run
              </code>{" "}
              bundles without mutating shared team values.
            </p>
          </div>

          <form onSubmit={handleSaveOverride} className="grid gap-2.5 sm:grid-cols-12">
            <input
              required
              value={overrideKey}
              onChange={(e) => setOverrideKey(e.target.value.toUpperCase())}
              placeholder="PAYMENT_GATEWAY_KEY"
              className="noir-input rounded-lg px-3 py-2 font-mono text-xs sm:col-span-4"
            />
            <input
              required
              value={overrideValue}
              onChange={(e) => setOverrideValue(e.target.value)}
              placeholder="local_sandbox_override_..."
              className="noir-input rounded-lg px-3 py-2 font-mono text-xs sm:col-span-6"
            />
            <button
              type="submit"
              className="rounded-lg bg-white px-3 py-2 text-xs font-semibold text-neutral-950 hover:bg-neutral-200 sm:col-span-2"
            >
              Save Override
            </button>
          </form>

          {overrides.length > 0 && (
            <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-black/40">
              {overrides.map((ovr) => (
                <div
                  key={ovr.id}
                  className="flex items-center justify-between px-3.5 py-2 font-mono text-xs"
                >
                  <span className="text-white">{ovr.key}</span>
                  <button
                    type="button"
                    onClick={() => handleDeleteOverride(ovr.id)}
                    className="text-neutral-400 hover:text-rose-400"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Upsert / Rotate Secret Bar */}
      <form
        onSubmit={handleUpsert}
        className="console-panel rounded-2xl p-5"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] uppercase tracking-wider text-neutral-400">
            Store or Rotate Secret in{" "}
            <strong className="text-white">{selectedEnv.toUpperCase()}</strong>{" "}
            · supports <code className="text-neutral-200">{"${OTHER_KEY}"}</code>{" "}
            interpolation
          </span>
          <div className="flex items-center gap-2 font-mono text-[11px]">
            <span className="text-neutral-500">Max Lease TTL (s):</span>
            <input
              type="number"
              min={10}
              max={604800}
              value={ttlPolicyInput}
              onChange={(e) => setTtlPolicyInput(Number(e.target.value))}
              className="noir-input w-24 rounded px-2 py-1 text-xs tabular-nums"
            />
            <button
              type="button"
              onClick={handleUpdateEnvTtl}
              className="rounded border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[11px] text-white hover:bg-white/[0.12]"
            >
              Save Policy
            </button>
          </div>
        </div>

        <div className="grid gap-2.5 lg:grid-cols-12">
          <input
            required
            value={key}
            onChange={(e) => setKey(e.target.value.toUpperCase())}
            placeholder="LLM_GATEWAY_KEY"
            className="noir-input rounded-lg px-3 py-2 font-mono text-xs lg:col-span-3"
          />
          <input
            required
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Plaintext value (encrypted before DB write)"
            className="noir-input rounded-lg px-3 py-2 font-mono text-xs lg:col-span-4"
          />
          <input
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            placeholder="Folder (optional)"
            className="noir-input rounded-lg px-3 py-2 font-mono text-xs lg:col-span-2"
          />
          <input
            value={tagsInput}
            onChange={(e) => setTagsInput(e.target.value)}
            placeholder="tags,comma"
            className="noir-input rounded-lg px-3 py-2 font-mono text-xs lg:col-span-2"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200 lg:col-span-1"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Save</span>
          </button>
        </div>
      </form>

      {/* Secrets Table */}
      <div className="console-panel overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <span className="font-mono text-xs text-neutral-300 tabular-nums">
            {loading
              ? "Decrypting metadata..."
              : `${secrets.length} envelope-encrypted secrets in ${project.name} / ${selectedEnv}`}
          </span>
          <button
            type="button"
            onClick={() => handleExport("json")}
            className="font-mono text-[11px] text-neutral-400 hover:text-white"
          >
            Export JSON →
          </button>
        </div>

        {secrets.length === 0 ? (
          <div className="py-12 text-center font-mono text-xs text-neutral-500">
            No secrets stored in {selectedEnv.toUpperCase()} yet. Add one above
            or bulk-import a .env file.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {secrets.map((sec) => {
              const plain = revealed[sec.id];
              const headVer = sec.versions?.[0];
              return (
                <div
                  key={sec.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 transition hover:bg-white/[0.015]"
                >
                  <div className="min-w-[220px] flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-white">
                        {sec.key}
                      </span>
                      <span className="rounded border border-white/[0.12] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-neutral-300 tabular-nums">
                        v{sec.currentVersion}
                      </span>
                      {headVer && (
                        <span className="font-mono text-[10px] text-neutral-500 tabular-nums">
                          KEK v{headVer.kekVersion}
                        </span>
                      )}
                      {sec.folder && (
                        <span className="inline-flex items-center gap-1 rounded bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-neutral-300">
                          <Folder className="h-2.5 w-2.5" />
                          {sec.folder}
                        </span>
                      )}
                      {sec.tags?.map((tg) => (
                        <span
                          key={tg}
                          className="inline-flex items-center gap-1 rounded border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-neutral-400"
                        >
                          <Tag className="h-2.5 w-2.5" />
                          {tg}
                        </span>
                      ))}
                    </div>

                    <div className="mt-1.5 font-mono text-xs">
                      {plain !== undefined ? (
                        <span className="break-all rounded bg-white/[0.06] px-2 py-0.5 text-neutral-100">
                          {plain}
                        </span>
                      ) : (
                        <span className="select-none tracking-widest text-neutral-600">
                          ••••••••••••••••••••••••
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleReveal(sec.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-neutral-300 transition hover:border-white/25 hover:text-white"
                      title="Audited reveal"
                    >
                      {plain !== undefined ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      <span>{plain !== undefined ? "Hide" : "Reveal"}</span>
                    </button>

                    {plain !== undefined && (
                      <button
                        type="button"
                        onClick={() => copyText(plain, sec.key)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-neutral-300 hover:text-white"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {sec.currentVersion > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          handleRollback(sec.id, sec.currentVersion - 1)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono text-[11px] text-neutral-300 hover:text-white"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>v{sec.currentVersion - 1}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDeleteSecret(sec.id, sec.key)}
                      className="inline-flex items-center rounded-lg border border-white/10 bg-white/[0.02] p-1.5 text-neutral-400 transition hover:border-rose-500/40 hover:text-rose-400"
                      title="Delete secret"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function DriftMatrixView({
  project,
  notify,
  onJumpToVaultEnv,
}: {
  project: ProjectSummary | undefined;
  notify: NotifyFn;
  onJumpToVaultEnv: (env: EnvironmentName) => void;
}) {
  const [report, setReport] = useState<DriftComparisonReport | null>(null);
  const [loading, setLoading] = useState(false);

  const loadDrift = useCallback(async () => {
    if (!project) return;
    setLoading(true);
    try {
      const res = await apiFetch<DriftComparisonReport>(
        `/api/projects/${project.id}/secrets/compare`
      );
      setReport(res);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [project, notify]);

  useEffect(() => {
    loadDrift();
  }, [loadDrift]);

  if (!project) {
    return (
      <div className="console-panel rounded-2xl p-10 text-center text-xs text-neutral-400">
        Select a project first to inspect cross-environment secret drift.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {report && (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="console-panel rounded-2xl p-5 tabular-nums">
            <div className="font-mono text-[11px] uppercase text-neutral-500">
              Total Unique Keys
            </div>
            <div className="mt-1 text-2xl font-semibold text-white">
              {report.totalUniqueKeys}
            </div>
          </div>
          <div className="console-panel rounded-2xl p-5 tabular-nums">
            <div className="font-mono text-[11px] uppercase text-neutral-500">
              Synced Across All Envs
            </div>
            <div className="mt-1 text-2xl font-semibold text-emerald-400">
              {report.inSyncCount}
            </div>
          </div>
          <div className="console-panel rounded-2xl p-5 tabular-nums">
            <div className="font-mono text-[11px] uppercase text-neutral-500">
              Drifted Keys (Missing Env)
            </div>
            <div
              className={`mt-1 text-2xl font-semibold ${
                report.driftCount > 0 ? "text-amber-400" : "text-white"
              }`}
            >
              {report.driftCount}
            </div>
          </div>
        </div>
      )}

      <div className="console-panel overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <span className="font-mono text-xs text-neutral-300">
            Zero-Plaintext Structural Drift Matrix ({project.name})
          </span>
          <button
            type="button"
            onClick={loadDrift}
            className="font-mono text-xs text-neutral-400 hover:text-white"
          >
            {loading ? "Scanning..." : "Refresh Matrix"}
          </button>
        </div>

        {!report || report.matrix.length === 0 ? (
          <div className="py-12 text-center font-mono text-xs text-neutral-500">
            Add secrets to dev, staging, or prod to compare structural parity.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-xs tabular-nums">
              <thead className="border-b border-white/[0.08] bg-white/[0.02] text-[10px] uppercase tracking-wider text-neutral-400">
                <tr>
                  <th className="px-5 py-3">Secret Key</th>
                  <th className="px-5 py-3">DEV</th>
                  <th className="px-5 py-3">STAGING</th>
                  <th className="px-5 py-3">PROD</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {report.matrix.map((row) => (
                  <tr key={row.key} className="hover:bg-white/[0.015]">
                    <td className="px-5 py-3 font-semibold text-white">
                      {row.key}
                    </td>
                    {(["dev", "staging", "prod"] as const).map((envName) => {
                      const cell = row[envName];
                      return (
                        <td key={envName} className="px-5 py-3">
                          {cell.exists ? (
                            <span className="inline-flex items-center gap-1 rounded border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[11px] text-neutral-200">
                              <Check className="h-3 w-3 text-emerald-400" />
                              v{cell.version}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onJumpToVaultEnv(envName)}
                              className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300 hover:bg-amber-500/20"
                            >
                              <AlertTriangle className="h-3 w-3" />
                              Missing (+ Add)
                            </button>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-5 py-3">
                      {row.presentInAll ? (
                        <span className="text-[11px] text-emerald-400">
                          SYNCED
                        </span>
                      ) : (
                        <span className="text-[11px] text-amber-400">
                          DRIFT DETECTED
                        </span>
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
