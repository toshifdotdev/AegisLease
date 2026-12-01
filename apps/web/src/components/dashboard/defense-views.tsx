"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  XCircle,
  KeyRound,
  Flame,
  Copy,
  Trash2,
  ChevronDown,
  ChevronUp,
  Webhook,
} from "lucide-react";
import type { EnvironmentName, LeaseScope } from "@aegislease/shared";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import type {
  AccessRequestRecord,
  CanaryRecord,
  CopyFn,
  NotifyFn,
  ProjectSummary,
  WebhookDeliveryRecord,
  WebhookRecord,
} from "./types";

export function JitBreakGlassView({
  currentUserId,
  project,
  selectedEnv,
  notify,
  copyText,
}: {
  currentUserId: string;
  project: ProjectSummary | undefined;
  selectedEnv: EnvironmentName;
  notify: NotifyFn;
  copyText: CopyFn;
}) {
  const [requests, setRequests] = useState<AccessRequestRecord[]>([]);
  const [leaseType, setLeaseType] = useState<
    "POSTGRES_DYNAMIC" | "STATIC_ENV_BUNDLE"
  >("POSTGRES_DYNAMIC");
  const [scope, setScope] = useState<LeaseScope>("READ_ONLY");
  const [ttl, setTtl] = useState(1800);
  const [reason, setReason] = useState("");
  const [claimedSecret, setClaimedSecret] = useState<string | null>(null);

  const loadRequests = useCallback(async () => {
    if (!project) return;
    try {
      const res = await apiFetch<{ requests: AccessRequestRecord[] }>(
        `/api/projects/${project.id}/access-requests`
      );
      setRequests(res.requests ?? []);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [project, notify]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  if (!project) {
    return (
      <div className="console-panel rounded-2xl p-10 text-center text-xs text-neutral-400">
        Select a project to manage Just-In-Time break-glass approvals.
      </div>
    );
  }

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/access-requests", {
        method: "POST",
        body: JSON.stringify({
          projectId: project.id,
          environment: selectedEnv,
          leaseType,
          scope,
          requestedTtlSeconds: ttl,
          reason: reason.trim(),
        }),
      });
      setReason("");
      await loadRequests();
      notify("ok", "Submitted break-glass access request for approval");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleReview = async (
    requestId: string,
    decision: "APPROVED" | "DENIED"
  ) => {
    try {
      await apiFetch(`/api/access-requests/${requestId}/review`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      await loadRequests();
      notify(
        "ok",
        decision === "APPROVED"
          ? "Approved & parked encrypted credential in Redis for 1-time claim"
          : "Access request denied"
      );
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleClaim = async (requestId: string) => {
    try {
      const res = await apiFetch<Record<string, unknown>>(
        `/api/access-requests/${requestId}/claim`,
        { method: "POST" }
      );
      setClaimedSecret(JSON.stringify(res, null, 2));
      notify("ok", "Claimed & shredded break-glass credential from Redis");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      {claimedSecret && (
        <div className="specular-card rounded-2xl border border-white/30 bg-[#08080b] p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-semibold text-white">
              Break-Glass Credential Claimed via Atomic GETDEL (Shown Once)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => copyText(claimedSecret, "JIT Credential")}
                className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950"
              >
                Copy JSON
              </button>
              <button
                type="button"
                onClick={() => setClaimedSecret(null)}
                className="text-xs text-neutral-400 hover:text-white"
              >
                Dismiss
              </button>
            </div>
          </div>
          <pre className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-black/70 p-3.5 font-mono text-xs text-neutral-100">
            {claimedSecret}
          </pre>
        </div>
      )}

      <form
        onSubmit={handleSubmitRequest}
        className="console-panel space-y-4 rounded-2xl p-5"
      >
        <div>
          <h3 className="text-sm font-semibold text-white">
            Request Just-In-Time Break-Glass Access ({selectedEnv.toUpperCase()})
          </h3>
          <p className="text-xs text-neutral-400">
            Eliminate standing production access. Upon approval, AegisLease
            auto-mints the lease and parks the encrypted secret in Redis for
            single-use <code className="font-mono">GETDEL</code> retrieval.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-12">
          <select
            value={leaseType}
            onChange={(e) =>
              setLeaseType(
                e.target.value as "POSTGRES_DYNAMIC" | "STATIC_ENV_BUNDLE"
              )
            }
            className="noir-input rounded-lg px-3 py-2 text-xs sm:col-span-3"
          >
            <option value="POSTGRES_DYNAMIC" className="bg-black">
              Dynamic PostgreSQL
            </option>
            <option value="STATIC_ENV_BUNDLE" className="bg-black">
              Env Secret Bundle
            </option>
          </select>

          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as LeaseScope)}
            className="noir-input rounded-lg px-3 py-2 text-xs sm:col-span-2"
          >
            <option value="READ_ONLY" className="bg-black">
              READ_ONLY
            </option>
            <option value="READ_WRITE" className="bg-black">
              READ_WRITE
            </option>
          </select>

          <select
            value={ttl}
            onChange={(e) => setTtl(Number(e.target.value))}
            className="noir-input rounded-lg px-3 py-2 text-xs sm:col-span-2"
          >
            <option value={900} className="bg-black">
              15m TTL
            </option>
            <option value={1800} className="bg-black">
              30m TTL
            </option>
            <option value={3600} className="bg-black">
              1h TTL
            </option>
          </select>

          <input
            required
            minLength={5}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Incident ticket / justification (e.g. INC-402 checkout latency)"
            className="noir-input rounded-lg px-3 py-2 text-xs sm:col-span-5"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="rounded-xl bg-white px-5 py-2 text-xs font-semibold text-neutral-950 hover:bg-neutral-200"
          >
            Submit Break-Glass Request
          </button>
        </div>
      </form>

      <div className="console-panel overflow-hidden rounded-2xl">
        <div className="border-b border-white/[0.08] px-5 py-3.5 font-mono text-xs text-neutral-300">
          Approval Queue ({requests.length})
        </div>
        {requests.length === 0 ? (
          <div className="py-12 text-center font-mono text-xs text-neutral-500">
            No break-glass requests submitted yet.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {requests.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                    <span className="font-semibold text-white">
                      {r.requestedBy.email}
                    </span>
                    <span className="rounded border border-white/15 bg-white/[0.04] px-2 py-0.5 text-[10px] text-neutral-300">
                      {r.environmentName.toUpperCase()} · {r.leaseType} ·{" "}
                      {r.scope}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                        r.status === "APPROVED"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : r.status === "DENIED"
                            ? "bg-rose-500/15 text-rose-300"
                            : "bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {r.status}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-400">
                    Reason: <span className="text-neutral-200">{r.reason}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {r.status === "PENDING" && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleReview(r.id, "APPROVED")}
                        className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-neutral-200"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReview(r.id, "DENIED")}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Deny
                      </button>
                    </>
                  )}

                  {r.status === "APPROVED" &&
                    r.requestedBy.id === currentUserId && (
                      <button
                        type="button"
                        onClick={() => handleClaim(r.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-400/10 px-3 py-1.5 font-mono text-xs font-semibold text-emerald-300 hover:bg-emerald-400/20"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Claim Credential (1x)
                      </button>
                    )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function CanariesAndTrapsView({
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
  const [canaries, setCanaries] = useState<CanaryRecord[]>([]);
  const [keyName, setKeyName] = useState("AWS_INTERNAL_CANARY_URL");
  const [autoKillSwitch, setAutoKillSwitch] = useState(true);
  const [latestTrapUrl, setLatestTrapUrl] = useState<string | null>(null);

  const loadCanaries = useCallback(async () => {
    if (!project) return;
    try {
      const res = await apiFetch<{ canaries: CanaryRecord[] }>(
        `/api/projects/${project.id}/canaries`
      );
      setCanaries(res.canaries ?? []);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [project, notify]);

  useEffect(() => {
    loadCanaries();
  }, [loadCanaries]);

  if (!project) {
    return (
      <div className="console-panel rounded-2xl p-10 text-center text-xs text-neutral-400">
        Select a project to plant Canary Honey-Secrets.
      </div>
    );
  }

  const handlePlantCanary = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ canaryUrl: string }>("/api/canaries", {
        method: "POST",
        body: JSON.stringify({
          projectId: project.id,
          environment: selectedEnv,
          keyName: keyName.trim().toUpperCase(),
          autoKillSwitch,
        }),
      });
      setLatestTrapUrl(res.canaryUrl);
      await loadCanaries();
      notify(
        "ok",
        `Planted canary ${keyName.trim().toUpperCase()} inside ${selectedEnv} vault`
      );
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      {latestTrapUrl && (
        <div className="specular-card rounded-2xl border border-white/25 bg-[#08080b] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs font-semibold text-white">
              Decoy Tripwire Planted — Simulate Intrusion Probe:
            </span>
            <button
              type="button"
              onClick={() => copyText(`curl -i "${latestTrapUrl}"`, "Probe cmd")}
              className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950"
            >
              Copy Test Curl
            </button>
          </div>
          <pre className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-black/70 p-3 font-mono text-xs text-neutral-200">
            {`curl -i "${latestTrapUrl}"`}
          </pre>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        <form
          onSubmit={handlePlantCanary}
          className="console-panel space-y-4 rounded-2xl p-5 lg:col-span-8"
        >
          <div>
            <h3 className="text-sm font-semibold text-white">
              Plant Canary Honey-Secret in {selectedEnv.toUpperCase()}
            </h3>
            <p className="text-xs text-neutral-400">
              Injects a realistic cloud endpoint directly into your encrypted
              vault. Any external request to it returns an IAM{" "}
              <code className="font-mono">403 AccessDeniedException</code> decoy
              while severing active project leases.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              required
              value={keyName}
              onChange={(e) => setKeyName(e.target.value.toUpperCase())}
              className="noir-input min-w-[240px] flex-1 rounded-lg px-3 py-2 font-mono text-xs"
            />
            <label className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-neutral-200">
              <input
                type="checkbox"
                checked={autoKillSwitch}
                onChange={(e) => setAutoKillSwitch(e.target.checked)}
                className="accent-white"
              />
              <span>Auto-fire Project Kill Switch</span>
            </label>
            <button
              type="submit"
              className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-neutral-950 hover:bg-neutral-200"
            >
              Plant Canary
            </button>
          </div>
        </form>

        <div className="console-panel flex flex-col justify-between rounded-2xl p-5 lg:col-span-4">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Flame className="h-4 w-4" />
              <span>Honey-Burn Share Links</span>
            </div>
            <p className="mt-1 text-xs text-neutral-400">
              Mint one-time burn links armed as intrusion canaries for chat or
              contractor honeypots.
            </p>
          </div>
          <Link
            href="/burn"
            className="mt-4 inline-block rounded-xl border border-white/15 bg-white/[0.05] py-2 text-center text-xs font-semibold text-white transition hover:bg-white hover:text-black"
          >
            Open Honey-Burn Generator →
          </Link>
        </div>
      </div>

      <div className="console-panel overflow-hidden rounded-2xl">
        <div className="border-b border-white/[0.08] px-5 py-3.5 font-mono text-xs text-neutral-300">
          Armed Canary Sensors ({canaries.length})
        </div>
        {canaries.length === 0 ? (
          <div className="py-12 text-center font-mono text-xs text-neutral-500">
            No canary honey-secrets planted yet.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {canaries.map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 font-mono text-xs tabular-nums"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">{c.keyName}</span>
                    <span className="rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-neutral-400">
                      {c.environment?.name}
                    </span>
                    <span className="text-[10px] text-neutral-500">
                      {c.tokenPrefix}…
                    </span>
                  </div>
                  {c.lastAttackerIp && (
                    <div className="mt-1 text-[11px] text-rose-300">
                      Last probe: {c.lastAttackerIp} ({c.lastUserAgent})
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <span
                    className={`rounded-md border px-2.5 py-1 text-[10px] font-semibold ${
                      c.triggeredCount > 0
                        ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    }`}
                  >
                    {c.triggeredCount > 0
                      ? `TRIGGERED ${c.triggeredCount}x`
                      : "ARMED · QUIET"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function SignedWebhooksView({
  project,
  notify,
  copyText,
}: {
  project: ProjectSummary | undefined;
  notify: NotifyFn;
  copyText: CopyFn;
}) {
  const [webhooks, setWebhooks] = useState<WebhookRecord[]>([]);
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryRecord[]>([]);

  const loadWebhooks = useCallback(async () => {
    if (!project) return;
    try {
      const res = await apiFetch<{ webhooks: WebhookRecord[] }>(
        `/api/projects/${project.id}/webhooks`
      );
      setWebhooks(res.webhooks ?? []);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [project, notify]);

  useEffect(() => {
    loadWebhooks();
  }, [loadWebhooks]);

  if (!project) {
    return (
      <div className="console-panel rounded-2xl p-10 text-center text-xs text-neutral-400">
        Select a project to configure signed outbound webhooks.
      </div>
    );
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ signingSecret: string }>(
        `/api/projects/${project.id}/webhooks`,
        {
          method: "POST",
          body: JSON.stringify({
            url: url.trim(),
            description: description.trim() || undefined,
            events: [
              "SECRET_ROTATED",
              "LEASE_REVOKED",
              "KILL_SWITCH_TRIGGERED",
              "CANARY_TRIGGERED",
              "DB_TARGET_ROTATED",
            ],
          }),
        }
      );
      setUrl("");
      setDescription("");
      setCreatedSecret(res.signingSecret);
      await loadWebhooks();
      notify("ok", "Registered HMAC-SHA256 webhook endpoint");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleToggleDeliveries = async (webhookId: string) => {
    if (expandedId === webhookId) {
      setExpandedId(null);
      return;
    }
    try {
      const res = await apiFetch<{ deliveries: WebhookDeliveryRecord[] }>(
        `/api/projects/${project.id}/webhooks/${webhookId}/deliveries`
      );
      setDeliveries(res.deliveries ?? []);
      setExpandedId(webhookId);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleDelete = async (webhookId: string) => {
    try {
      await apiFetch(`/api/projects/${project.id}/webhooks/${webhookId}`, {
        method: "DELETE",
      });
      await loadWebhooks();
      notify("ok", "Deleted webhook endpoint");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      {createdSecret && (
        <div className="specular-card rounded-2xl border border-white/30 bg-[#08080b] p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-semibold text-white">
              HMAC-SHA256 Webhook Signing Secret (X-Aegis-Signature) — Shown Once
            </span>
            <button
              type="button"
              onClick={() => copyText(createdSecret, "whsec_")}
              className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Secret
            </button>
          </div>
          <pre className="mt-3 rounded-xl border border-white/10 bg-black/70 p-3 font-mono text-xs text-neutral-100">
            {createdSecret}
          </pre>
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="console-panel space-y-4 rounded-2xl p-5"
      >
        <div>
          <h3 className="text-sm font-semibold text-white">
            Register Signed Outbound Webhook
          </h3>
          <p className="text-xs text-neutral-400">
            Payloads are signed with <code className="font-mono">HMAC-SHA256</code>{" "}
            and retried up to 5 times via BullMQ exponential backoff.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-12">
          <input
            required
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://ops.company.com/webhooks/aegislease"
            className="noir-input rounded-lg px-3 py-2 font-mono text-xs sm:col-span-6"
          />
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Incident SIEM & alert webhook bridge"
            className="noir-input rounded-lg px-3 py-2 text-xs sm:col-span-4"
          />
          <button
            type="submit"
            className="rounded-xl bg-white py-2 text-xs font-semibold text-neutral-950 hover:bg-neutral-200 sm:col-span-2"
          >
            Add Endpoint
          </button>
        </div>
      </form>

      <div className="console-panel overflow-hidden rounded-2xl">
        <div className="border-b border-white/[0.08] px-5 py-3.5 font-mono text-xs text-neutral-300">
          Configured Endpoints ({webhooks.length})
        </div>

        {webhooks.length === 0 ? (
          <div className="py-12 text-center font-mono text-xs text-neutral-500">
            No outbound webhooks registered for this project.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {webhooks.map((w) => (
              <div key={w.id} className="px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 font-mono text-xs">
                      <Webhook className="h-3.5 w-3.5 text-neutral-400" />
                      <span className="font-semibold text-white">{w.url}</span>
                      {w.lastStatusCode && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] ${
                            w.lastStatusCode < 300
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-rose-500/15 text-rose-300"
                          }`}
                        >
                          HTTP {w.lastStatusCode}
                        </span>
                      )}
                    </div>
                    {w.description && (
                      <p className="mt-1 text-xs text-neutral-400">
                        {w.description}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleDeliveries(w.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.03] px-2.5 py-1.5 font-mono text-[11px] text-neutral-200 hover:text-white"
                    >
                      <span>Deliveries</span>
                      {expandedId === w.id ? (
                        <ChevronUp className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(w.id)}
                      className="rounded-lg border border-white/10 p-1.5 text-neutral-400 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {expandedId === w.id && (
                  <div className="mt-3 rounded-xl border border-white/[0.08] bg-black/50 p-3 font-mono text-[11px] tabular-nums">
                    {deliveries.length === 0 ? (
                      <div className="text-neutral-500">
                        No webhook deliveries recorded yet.
                      </div>
                    ) : (
                      deliveries.slice(0, 8).map((d) => (
                        <div
                          key={d.id}
                          className="flex flex-wrap justify-between border-b border-white/[0.05] py-1.5 last:border-0"
                        >
                          <span className="text-white">{d.event}</span>
                          <span className="text-neutral-400">
                            attempt {d.attempt}/{d.maxAttempts} ·{" "}
                            <strong
                              className={
                                d.ok ? "text-emerald-400" : "text-rose-400"
                              }
                            >
                              {d.statusCode ?? d.error ?? "PENDING"}
                            </strong>
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
