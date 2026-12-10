"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check } from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import type {
  DriftComparisonReport,
  NotifyFn,
  ProjectSummary,
} from "./types";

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
        <div className="flex items-center justify-between border-b border-white/8 px-5 py-3.5">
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
              <thead className="border-b border-white/8 bg-white/2 text-[10px] uppercase tracking-wider text-neutral-400">
                <tr>
                  <th className="px-5 py-3">Secret Key</th>
                  <th className="px-5 py-3">DEV</th>
                  <th className="px-5 py-3">STAGING</th>
                  <th className="px-5 py-3">PROD</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {report.matrix.map((row) => (
                  <tr key={row.key} className="hover:bg-white/1.5">
                    <td className="px-5 py-3 font-semibold text-white">
                      {row.key}
                    </td>
                    {(["dev", "staging", "prod"] as const).map((envName) => {
                      const cell = row[envName];
                      return (
                        <td key={envName} className="px-5 py-3">
                          {cell.exists ? (
                            <span className="inline-flex items-center gap-1 rounded-sm border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] text-neutral-200">
                              <Check className="h-3 w-3 text-emerald-400" />
                              v{cell.version}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onJumpToVaultEnv(envName)}
                              className="inline-flex items-center gap-1 rounded-sm border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300 hover:bg-amber-500/20"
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
