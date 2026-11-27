"use client";

import React, { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useDesign } from "@/components/design-provider";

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
    label: "Read customer MRR",
    sql: "SELECT id, company_name, plan_tier, mrr_usd FROM customers ORDER BY mrr_usd DESC;",
  },
  {
    tag: "JOIN",
    label: "Join invoices",
    sql: "SELECT c.company_name, p.invoice_code, p.status, p.amount_usd FROM payment_events p JOIN customers c ON c.id = p.customer_id;",
  },
  {
    tag: "DENIED",
    label: "Attempt DELETE",
    sql: "DELETE FROM customers WHERE id = 1;",
  },
  {
    tag: "DENIED",
    label: "Attempt DROP TABLE",
    sql: "DROP TABLE customers;",
  },
];

export function LiveSqlSandbox() {
  const { design } = useDesign();
  const [lease, setLease] = useState<SandboxLease | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [revoked, setRevoked] = useState(false);
  const [sql, setSql] = useState(PRESETS[0]!.sql);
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

  return (
    <div
      className={`overflow-hidden rounded-card border bg-surface ${
        design === "blueprint"
          ? "border-lineStrong"
          : design === "monochrome" || design === "bento"
          ? "specular-card border-line"
          : "border-line shadow-sm"
      }`}
    >
      {/* Top Instrument Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3 font-mono text-[11px]">
        <div className="flex items-center gap-3">
          <span className="font-semibold uppercase tracking-wider text-ink">
            postgres://sandbox:5433/demo
          </span>
          <span className="text-inkFaint">/</span>
          <span className="text-inkMuted">
            {lease
              ? `ROLE ${lease.username} (${
                  revoked
                    ? "REVOKED"
                    : secondsLeft === 0
                    ? "EXPIRED"
                    : `${secondsLeft}s`
                })`
              : "NO ACTIVE LEASE"}
          </span>
        </div>

        {audit && (
          <div className="flex items-center gap-2 text-inkMuted">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                audit.chainIntegrity.valid ? "bg-emerald-500" : "bg-red-500"
              }`}
            />
            <span>
              SHA-256 AUDIT CHAIN:{" "}
              <strong className="text-ink">
                {audit.chainIntegrity.valid ? "INTACT" : "BROKEN"}
              </strong>{" "}
              ({audit.chainIntegrity.totalVerifiedEntries})
            </span>
          </div>
        )}
      </div>

      {/* TTL Progress Hairline */}
      {lease && (
        <div className="h-0.5 w-full bg-elevated">
          <div
            className={`h-full transition-all duration-300 ${
              revoked || secondsLeft === 0 ? "bg-red-500" : "bg-accent"
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}

      <div className="grid lg:grid-cols-12">
        {/* SQL Console Column */}
        <div className="space-y-4 border-b border-line p-5 lg:col-span-8 lg:border-b-0 lg:border-r">
          {/* Action Control Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {!lease ? (
              <button
                onClick={handleIssueLease}
                disabled={loadingLease}
                className="rounded-btn bg-accent px-4 py-2 text-xs font-semibold text-accentFg transition hover:bg-accentHover disabled:opacity-50"
              >
                {loadingLease
                  ? "Provisioning PostgreSQL Role..."
                  : "Provision 45s Read-Only Role"}
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleIssueLease}
                  disabled={loadingLease}
                  className="rounded-btn border border-line bg-elevated px-3 py-1.5 text-xs font-medium text-ink transition hover:border-lineStrong"
                >
                  Rotate New Role
                </button>
                <button
                  onClick={handleKillSwitch}
                  disabled={killing || revoked || secondsLeft === 0}
                  className="rounded-btn border border-red-500/40 bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-red-700 disabled:opacity-35"
                >
                  {killing ? "Terminating PID..." : "Trigger Kill Switch"}
                </button>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  onClick={() =>
                    lease ? handleExecuteQuery(p.sql) : setSql(p.sql)
                  }
                  className="rounded-btn border border-line bg-elevated px-2.5 py-1 font-mono text-[10px] text-inkMuted transition hover:border-lineStrong hover:text-ink"
                >
                  <span
                    className={
                      p.tag === "DENIED" ? "text-red-500" : "text-ink"
                    }
                  >
                    {p.tag}
                  </span>{" "}
                  · {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* SQL Editor Box */}
          <div className="overflow-hidden rounded-btn border border-line bg-codebg">
            <textarea
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              rows={3}
              spellCheck={false}
              className="w-full resize-none bg-transparent p-3.5 font-mono text-xs leading-relaxed text-neutral-100 focus:outline-none"
            />
            <div className="flex items-center justify-between border-t border-white/10 px-3.5 py-2">
              <span className="font-mono text-[10px] text-neutral-400">
                statement_timeout = 5s • connection_limit = 3
              </span>
              <button
                onClick={() => handleExecuteQuery()}
                disabled={!lease || runningQuery}
                className="rounded-btn bg-white px-3.5 py-1 font-mono text-[11px] font-semibold text-neutral-950 transition hover:bg-neutral-200 disabled:opacity-35"
              >
                {runningQuery
                  ? "Executing..."
                  : lease
                  ? "Execute SQL ↵"
                  : "Provision Role First"}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="border-l-2 border-red-500 bg-red-500/10 px-3 py-2 font-mono text-xs text-red-500">
              {errorMsg}
            </div>
          )}

          {/* Result Table or Wire Rejection */}
          {queryResult && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between font-mono text-[11px]">
                <span
                  className={
                    queryResult.allowed
                      ? "font-semibold text-emerald-500"
                      : "font-semibold text-red-500"
                  }
                >
                  {queryResult.allowed
                    ? `200 OK — ${queryResult.rowCount ?? 0} ROWS RETURNED`
                    : `WIRE REJECTED [${queryResult.pgErrorCode}]`}
                </span>
                <span className="text-inkMuted">{queryResult.durationMs}ms</span>
              </div>

              {queryResult.allowed && queryResult.rows && queryResult.fields ? (
                <div className="overflow-x-auto border border-line">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="border-b border-line bg-elevated text-[10px] uppercase tracking-wider text-inkMuted">
                      <tr>
                        {queryResult.fields.map((f) => (
                          <th key={f} className="px-3 py-2 font-medium">
                            {f}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line bg-surface">
                      {queryResult.rows.map((row, idx) => (
                        <tr key={idx}>
                          {queryResult.fields!.map((f) => (
                            <td key={f} className="px-3 py-2 text-ink">
                              {String(row[f] ?? "null")}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="border border-red-500/30 bg-codebg p-3 font-mono text-xs text-red-400">
                  ERROR: {queryResult.message}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Hash-Chained Audit Ledger */}
        <div className="flex flex-col justify-between p-5 lg:col-span-4">
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-inkMuted">
                Hash-Chained Ledger
              </span>
              <span className="font-mono text-[10px] text-inkFaint">
                prev → sha256
              </span>
            </div>

            <div className="mt-3 divide-y divide-line border-t border-line">
              {audit?.recentEntries && audit.recentEntries.length > 0 ? (
                audit.recentEntries.slice(0, 6).map((entry) => (
                  <div key={entry.id} className="py-2.5 font-mono text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-ink">
                        #{entry.sequence} {entry.action}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-inkMuted">
                      {entry.actor} • {entry.entryHash.slice(0, 18)}…
                    </div>
                  </div>
                ))
              ) : (
                <p className="py-8 font-mono text-xs text-inkMuted">
                  Awaiting first sandbox lease event…
                </p>
              )}
            </div>
          </div>

          {audit && (
            <div className="mt-4 border-t border-line pt-3 font-mono text-[10px] text-inkMuted">
              HEAD: {audit.chainIntegrity.headHash.slice(0, 28)}…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
