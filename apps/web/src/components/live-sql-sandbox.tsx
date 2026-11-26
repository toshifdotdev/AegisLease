"use client";

import React, { useEffect, useState } from "react";
import {
  Database,
  Play,
  ShieldAlert,
  Clock,
  CheckCircle2,
  XCircle,
  Link2,
  RefreshCw,
} from "lucide-react";
import { apiFetch } from "@/lib/api";

interface SandboxLease {
  leaseId: string;
  scope: "READ_ONLY";
  username: string;
  password: string;
  connectionUrl: string;
  ttlSeconds: number;
  expiresAt: string;
  sampleQueries: string[];
}

interface QueryResult {
  allowed: boolean;
  command?: string;
  rowCount?: number;
  fields?: string[];
  rows?: Array<Record<string, unknown>>;
  pgErrorCode?: string;
  message?: string;
  durationMs: number;
}

interface SandboxAuditResponse {
  chainIntegrity: {
    valid: boolean;
    totalVerifiedEntries: number;
    headHash: string;
  };
  recentEntries: Array<{
    id: string;
    sequence: number;
    actor: string;
    action: string;
    entryHash: string;
    createdAt: string;
  }>;
}

export function LiveSqlSandbox() {
  const [lease, setLease] = useState<SandboxLease | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [revoked, setRevoked] = useState(false);
  const [sql, setSql] = useState(
    "SELECT id, company_name, plan_tier, mrr_usd FROM customers ORDER BY mrr_usd DESC;"
  );
  const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
  const [audit, setAudit] = useState<SandboxAuditResponse | null>(null);
  const [loadingLease, setLoadingLease] = useState(false);
  const [runningQuery, setRunningQuery] = useState(false);
  const [killing, setKilling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshAudit = async () => {
    try {
      const data = await apiFetch<SandboxAuditResponse>("/api/sandbox/audit", {
        skipAuth: true,
      });
      setAudit(data);
    } catch {
      // API may not be running during offline preview
    }
  };

  useEffect(() => {
    refreshAudit();
  }, []);

  useEffect(() => {
    if (!lease || revoked) return;
    const tick = () => {
      const diff = Math.max(
        0,
        Math.ceil((new Date(lease.expiresAt).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(diff);
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [lease, revoked]);

  const handleIssueLease = async () => {
    setLoadingLease(true);
    setErrorMsg(null);
    setQueryResult(null);
    try {
      const created = await apiFetch<SandboxLease>("/api/sandbox/lease", {
        method: "POST",
        body: JSON.stringify({ ttlSeconds: 45 }),
        skipAuth: true,
      });
      setLease(created);
      setRevoked(false);
      setSecondsLeft(created.ttlSeconds);
      await refreshAudit();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoadingLease(false);
    }
  };

  const handleExecuteQuery = async (overrideSql?: string) => {
    if (!lease) return;
    const targetSql = overrideSql ?? sql;
    if (overrideSql) setSql(overrideSql);

    setRunningQuery(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch<QueryResult>("/api/sandbox/query", {
        method: "POST",
        body: JSON.stringify({
          leaseId: lease.leaseId,
          username: lease.username,
          password: lease.password,
          sql: targetSql,
        }),
        skipAuth: true,
      });
      setQueryResult(res);
      await refreshAudit();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setRunningQuery(false);
    }
  };

  const handleKillSwitch = async () => {
    if (!lease) return;
    setKilling(true);
    setErrorMsg(null);
    try {
      await apiFetch(`/api/sandbox/leases/${lease.leaseId}/kill`, {
        method: "POST",
        skipAuth: true,
      });
      setRevoked(true);
      setSecondsLeft(0);
      await refreshAudit();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setKilling(false);
    }
  };

  const progressPct =
    lease && !revoked
      ? Math.min(100, Math.max(0, (secondsLeft / lease.ttlSeconds) * 100))
      : 0;

  return (
    <div className="rounded-card border border-lineStrong bg-surface shadow-xl">
      {/* Sandbox Top Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <Database className="h-4 w-4 text-accent" />
          <span className="text-sm font-semibold text-ink">
            Zero-Login PostgreSQL Ephemeral Lease Sandbox
          </span>
          <span className="rounded border border-line bg-elevated px-2 py-0.5 font-mono text-[11px] text-inkMuted">
            postgres:16 (:5433)
          </span>
        </div>

        {audit && (
          <div className="flex items-center gap-2 font-mono text-[11px]">
            <span
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium ${
                audit.chainIntegrity.valid
                  ? "bg-emerald-500/15 text-emerald-500"
                  : "bg-red-500/15 text-red-500"
              }`}
            >
              <Link2 className="h-3 w-3" />
              SHA-256 Chain:{" "}
              {audit.chainIntegrity.valid ? "VERIFIED" : "TAMPERED"} (
              {audit.chainIntegrity.totalVerifiedEntries} events)
            </span>
          </div>
        )}
      </div>

      <div className="grid gap-0 lg:grid-cols-12">
        {/* Left Control & SQL Runner */}
        <div className="space-y-4 border-b border-line p-5 lg:col-span-8 lg:border-b-0 lg:border-r">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-btn border border-line bg-elevated p-3.5">
            {!lease ? (
              <div className="flex flex-1 flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-ink">
                    Step 1: Provision a real temporary PostgreSQL role
                  </p>
                  <p className="text-xs text-inkMuted">
                    Runs <code className="font-mono">CREATE ROLE lease_... VALID UNTIL</code>{" "}
                    with <code className="font-mono">SELECT</code>-only grants.
                  </p>
                </div>
                <button
                  onClick={handleIssueLease}
                  disabled={loadingLease}
                  className="inline-flex items-center gap-2 rounded-btn bg-accent px-4 py-2 text-xs font-semibold text-accentFg transition hover:bg-accentHover disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {loadingLease
                    ? "Provisioning Role..."
                    : "Issue 45s Read-Only DB Lease"}
                </button>
              </div>
            ) : (
              <div className="w-full space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        revoked || secondsLeft === 0
                          ? "bg-red-500"
                          : "animate-pulse bg-emerald-500"
                      }`}
                    />
                    <span className="font-mono text-xs font-semibold text-ink">
                      ROLE: {lease.username}
                    </span>
                    <span className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-inkMuted">
                      {revoked
                        ? "KILLED"
                        : secondsLeft === 0
                        ? "TTL EXPIRED"
                        : `${secondsLeft}s TTL LEFT`}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleIssueLease}
                      disabled={loadingLease}
                      className="inline-flex items-center gap-1 rounded-btn border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink transition hover:border-lineStrong"
                    >
                      <RefreshCw className="h-3 w-3" />
                      New Lease
                    </button>
                    <button
                      onClick={handleKillSwitch}
                      disabled={killing || revoked || secondsLeft === 0}
                      className="inline-flex items-center gap-1.5 rounded-btn bg-red-600 px-3 py-1 text-xs font-semibold text-white transition hover:bg-red-700 disabled:opacity-40"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      {killing ? "Revoking..." : "Emergency Kill Switch"}
                    </button>
                  </div>
                </div>

                {/* Live Countdown Progress Bar */}
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
                  <div
                    className={`h-full transition-all duration-500 ${
                      secondsLeft <= 10 ? "bg-amber-500" : "bg-emerald-500"
                    }`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Preset Query Chips */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-inkMuted">
                Presets:
              </span>
              {[
                {
                  label: "1. SELECT customers (Allowed)",
                  q: "SELECT id, company_name, plan_tier, mrr_usd FROM customers ORDER BY mrr_usd DESC;",
                },
                {
                  label: "2. JOIN invoices (Allowed)",
                  q: "SELECT c.company_name, p.invoice_code, p.status, p.amount_usd FROM payment_events p JOIN customers c ON c.id = p.customer_id;",
                },
                {
                  label: "3. Try DELETE (Denied by Role!)",
                  q: "DELETE FROM customers WHERE id = 1;",
                },
                {
                  label: "4. Try DROP TABLE (Denied!)",
                  q: "DROP TABLE customers;",
                },
              ].map((preset) => (
                <button
                  key={preset.label}
                  onClick={() =>
                    lease ? handleExecuteQuery(preset.q) : setSql(preset.q)
                  }
                  className="rounded border border-line bg-elevated px-2.5 py-1 font-mono text-[11px] text-ink transition hover:border-accent"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <textarea
                value={sql}
                onChange={(e) => setSql(e.target.value)}
                rows={3}
                className="w-full rounded-btn border border-line bg-codebg p-3 font-mono text-xs text-emerald-300 focus:border-accent focus:outline-none"
              />
              <button
                onClick={() => handleExecuteQuery()}
                disabled={!lease || runningQuery}
                className="mt-2 inline-flex items-center gap-1.5 rounded-btn bg-accent px-4 py-1.5 text-xs font-semibold text-accentFg transition hover:bg-accentHover disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" />
                {runningQuery
                  ? "Running on Postgres..."
                  : lease
                  ? `Run SQL as ${lease.username}`
                  : "Issue Lease First to Run SQL"}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-btn border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400">
              {errorMsg}
            </div>
          )}

          {/* Query Execution Output */}
          {queryResult && (
            <div className="rounded-btn border border-line bg-elevated p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  {queryResult.allowed ? (
                    <span className="inline-flex items-center gap-1 text-emerald-500">
                      <CheckCircle2 className="h-4 w-4" />
                      POSTGRESQL ALLOWED ({queryResult.rowCount ?? 0} rows)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-red-500">
                      <XCircle className="h-4 w-4" />
                      POSTGRESQL REJECTED ({queryResult.pgErrorCode})
                    </span>
                  )}
                </div>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-inkMuted">
                  <Clock className="h-3 w-3" />
                  {queryResult.durationMs}ms
                </span>
              </div>

              {queryResult.allowed && queryResult.rows && queryResult.fields ? (
                <div className="overflow-x-auto rounded border border-line bg-surface">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="border-b border-line bg-elevated text-[11px] text-inkMuted">
                      <tr>
                        {queryResult.fields.map((f) => (
                          <th key={f} className="px-3 py-1.5">
                            {f}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {queryResult.rows.map((row, idx) => (
                        <tr key={idx}>
                          {queryResult.fields!.map((f) => (
                            <td key={f} className="px-3 py-1.5 text-ink">
                              {String(row[f] ?? "NULL")}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded bg-codebg p-2.5 font-mono text-xs text-red-400">
                  {queryResult.message}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Right Live Sandbox Audit Hash Chain */}
        <div className="flex flex-col justify-between p-5 lg:col-span-4">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-inkMuted">
              Live Sandbox Audit Chain
            </h4>
            <p className="mt-1 text-xs text-inkMuted">
              Every role creation, query, expiry, and kill-switch action is
              hash-chained with <code className="font-mono">SHA-256</code>.
            </p>

            <div className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
              {audit?.recentEntries && audit.recentEntries.length > 0 ? (
                audit.recentEntries.slice(0, 8).map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded border border-line bg-elevated p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="font-semibold text-ink">
                        #{entry.sequence} {entry.action}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-mono text-[10px] text-inkMuted">
                      actor: {entry.actor}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10px] text-accent">
                      sha256: {entry.entryHash.slice(0, 24)}...
                    </div>
                  </div>
                ))
              ) : (
                <p className="py-6 text-center text-xs text-inkMuted">
                  Issue a sandbox lease to generate live hash-chained audit
                  events.
                </p>
              )}
            </div>
          </div>

          {audit && (
            <div className="mt-4 rounded border border-line bg-elevated p-2.5 font-mono text-[10px] text-inkMuted">
              HEAD HASH: {audit.chainIntegrity.headHash.slice(0, 32)}...
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
