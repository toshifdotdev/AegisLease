"use client";

import React, { useEffect, useState } from "react";
import { Play, ShieldAlert, RotateCw, Terminal, CheckCircle2 } from "lucide-react";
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

const PRESETS = [
  {
    tag: "SELECT",
    tone: "emerald",
    label: "Read customer MRR",
    sql: "SELECT id, company_name, plan_tier, mrr_usd\nFROM customers\nORDER BY mrr_usd DESC;",
  },
  {
    tag: "JOIN",
    tone: "sky",
    label: "Join invoices",
    sql: "SELECT c.company_name, p.invoice_code, p.status, p.amount_usd\nFROM payment_events p\nJOIN customers c ON c.id = p.customer_id;",
  },
  {
    tag: "DENIED",
    tone: "rose",
    label: "Attempt DELETE",
    sql: "DELETE FROM customers WHERE id = 1;",
  },
  {
    tag: "DENIED",
    tone: "rose",
    label: "Attempt DROP TABLE",
    sql: "DROP TABLE customers;",
  },
] as const;

export function LiveSqlSandbox() {
  const [lease, setLease] = useState<SandboxLease | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [revoked, setRevoked] = useState(false);
  const [sql, setSql] = useState<string>(PRESETS[0].sql);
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
      // Backend offline fallback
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
    const id = setInterval(tick, 400);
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

  const sqlLines = sql.split("\n");

  return (
    <div className="specular-card overflow-hidden rounded-2xl border border-white/[0.11] bg-[#09090d]">
      {/* Studio IDE Titlebar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-white/[0.02] px-5 py-3.5 font-mono text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-neutral-700" />
            <span className="h-2.5 w-2.5 rounded-full bg-neutral-700" />
            <span className="h-2.5 w-2.5 rounded-full bg-neutral-700" />
          </div>
          <span className="flex items-center gap-1.5 rounded-md border border-white/10 bg-black/60 px-2.5 py-1 text-neutral-200">
            <Terminal className="h-3 w-3 text-emerald-400" />
            postgres://sandbox:5433/demo
          </span>
          {lease ? (
            <span
              className={`rounded-md border px-2.5 py-1 font-semibold ${
                revoked || secondsLeft === 0
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-400"
                  : "border-emerald-400/40 bg-emerald-400/10 text-emerald-300"
              }`}
            >
              {lease.username} •{" "}
              {revoked
                ? "REVOKED"
                : secondsLeft === 0
                ? "EXPIRED"
                : `${secondsLeft}s TTL`}
            </span>
          ) : (
            <span className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-neutral-400">
              IDLE • NO ACTIVE ROLE
            </span>
          )}
        </div>

        {audit && (
          <div className="flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/[0.07] px-3 py-1 text-[10px] text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            <span>
              SHA-256 CHAIN:{" "}
              <strong>
                {audit.chainIntegrity.valid ? "VERIFIED" : "TAMPERED"}
              </strong>{" "}
              ({audit.chainIntegrity.totalVerifiedEntries} blocks)
            </span>
          </div>
        )}
      </div>

      {/* Live TTL Countdown Progress Hairline */}
      {lease && (
        <div className="h-0.5 w-full bg-neutral-900">
          <div
            className={`h-full transition-all duration-300 ${
              revoked || secondsLeft === 0
                ? "bg-rose-500"
                : secondsLeft <= 10
                ? "bg-amber-400"
                : "bg-emerald-400"
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}

      <div className="grid lg:grid-cols-12">
        {/* Left 8 Cols: IDE SQL Workbench */}
        <div className="space-y-4 border-b border-white/[0.08] p-5 sm:p-6 lg:col-span-8 lg:border-b-0 lg:border-r">
          {/* Control Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {!lease ? (
              <button
                type="button"
                onClick={handleIssueLease}
                disabled={loadingLease}
                className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-neutral-950 shadow-[0_0_24px_rgba(255,255,255,0.2)] transition hover:bg-neutral-200 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                {loadingLease
                  ? "Minting Ephemeral PG Role..."
                  : "Provision 45s Read-Only Role"}
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleIssueLease}
                  disabled={loadingLease}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-white/[0.1]"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Rotate New Role
                </button>
                <button
                  type="button"
                  onClick={handleKillSwitch}
                  disabled={killing || revoked || secondsLeft === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white shadow-[0_0_20px_rgba(225,29,72,0.35)] transition hover:bg-rose-500 disabled:opacity-35"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  {killing ? "Severing PID..." : "Trigger Kill Switch"}
                </button>
              </div>
            )}

            {/* Preset Query Pills */}
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() =>
                    lease ? handleExecuteQuery(p.sql) : setSql(p.sql)
                  }
                  className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono text-[10px] text-neutral-300 transition hover:border-white/25 hover:bg-white/[0.07] hover:text-white"
                >
                  <span
                    className={
                      p.tone === "emerald"
                        ? "font-bold text-emerald-400"
                        : p.tone === "sky"
                        ? "font-bold text-sky-400"
                        : "font-bold text-rose-400"
                    }
                  >
                    {p.tag}
                  </span>{" "}
                  · {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Crisp Rectangular Code Editor Frame (Zero pill clipping!) */}
          <div className="overflow-hidden rounded-xl border border-white/[0.12] bg-[#040407] shadow-inner">
            <div className="flex">
              {/* Line Number Gutter */}
              <div className="select-none border-r border-white/[0.06] bg-white/[0.02] px-3 py-3.5 text-right font-mono text-xs leading-relaxed text-neutral-600">
                {Array.from({ length: Math.max(3, sqlLines.length) }).map(
                  (_, i) => (
                    <div key={i}>{String(i + 1).padStart(2, "0")}</div>
                  )
                )}
              </div>

              <textarea
                value={sql}
                onChange={(e) => setSql(e.target.value)}
                rows={Math.max(3, sqlLines.length)}
                spellCheck={false}
                className="w-full resize-none bg-transparent px-4 py-3.5 font-mono text-xs leading-relaxed text-emerald-100 focus:outline-none"
              />
            </div>

            {/* Editor Status Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-white/[0.02] px-4 py-2.5">
              <div className="flex items-center gap-3 font-mono text-[11px] text-neutral-400">
                <span>statement_timeout = 5s</span>
                <span className="text-neutral-700">•</span>
                <span>connection_limit = 3</span>
                <span className="text-neutral-700">•</span>
                <span className="text-sky-400">GRANT SELECT ONLY</span>
              </div>

              <button
                type="button"
                onClick={() => handleExecuteQuery()}
                disabled={!lease || runningQuery}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-1.5 font-mono text-xs font-bold text-neutral-950 transition hover:bg-neutral-200 disabled:bg-neutral-900 disabled:text-neutral-600"
              >
                {runningQuery
                  ? "Running Query..."
                  : lease
                  ? "Execute SQL ↵"
                  : "Provision Role Above ↑"}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 font-mono text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* Query Results or Wire-Level Postgres Error */}
          {queryResult && (
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between font-mono text-[11px]">
                <span
                  className={
                    queryResult.allowed
                      ? "font-semibold text-emerald-400"
                      : "font-semibold text-rose-400"
                  }
                >
                  {queryResult.allowed
                    ? `✓ 200 OK — ${queryResult.rowCount ?? 0} ROWS RETURNED`
                    : `✕ POSTGRES WIRE REJECTED [SQLSTATE ${queryResult.pgErrorCode}]`}
                </span>
                <span className="rounded bg-white/5 px-2 py-0.5 text-neutral-400">
                  {queryResult.durationMs}ms
                </span>
              </div>

              {queryResult.allowed && queryResult.rows && queryResult.fields ? (
                <div className="overflow-x-auto rounded-xl border border-white/10">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="border-b border-white/10 bg-white/[0.04] text-[10px] uppercase tracking-wider text-neutral-400">
                      <tr>
                        {queryResult.fields.map((f) => (
                          <th key={f} className="px-3.5 py-2.5 font-semibold">
                            {f}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] bg-black/40">
                      {queryResult.rows.map((row, idx) => (
                        <tr key={idx} className="hover:bg-white/[0.02]">
                          {queryResult.fields!.map((f) => (
                            <td key={f} className="px-3.5 py-2.5 text-neutral-200">
                              {String(row[f] ?? "null")}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded-xl border border-rose-500/35 bg-rose-950/20 p-3.5 font-mono text-xs text-rose-300">
                  ERROR: {queryResult.message}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right 4 Cols: Live Hash-Chained Audit Ledger */}
        <div className="flex flex-col justify-between bg-black/30 p-5 sm:p-6 lg:col-span-4">
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-neutral-400">
                Tamper-Evident Ledger
              </span>
              <span className="rounded border border-white/10 bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-sky-300">
                prev → sha256
              </span>
            </div>

            <div className="mt-4 space-y-2.5">
              {audit?.recentEntries && audit.recentEntries.length > 0 ? (
                audit.recentEntries.slice(0, 5).map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-3 font-mono text-[11px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white">
                        #{entry.sequence} {entry.action}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-[10px] text-neutral-400">
                      {entry.actor} •{" "}
                      <span className="text-emerald-400/80">
                        {entry.entryHash.slice(0, 16)}…
                      </span>
                    </div>
                  </div>
                ))
              ) : (
                <div className="rounded-xl border border-dashed border-white/10 p-6 text-center font-mono text-xs text-neutral-500">
                  Provision a role on the left to stream live SHA-256 audit
                  blocks here.
                </div>
              )}
            </div>
          </div>

          {audit && (
            <div className="mt-4 rounded-lg border border-white/[0.07] bg-black/50 px-3 py-2 font-mono text-[10px] text-neutral-400">
              HEAD:{" "}
              <span className="text-neutral-200">
                {audit.chainIntegrity.headHash.slice(0, 26)}…
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
