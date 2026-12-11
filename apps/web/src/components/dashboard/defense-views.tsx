"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Copy, Trash2, ChevronDown, ChevronUp, Webhook } from "lucide-react";
import { apiFetch } from "@/lib/api";
import type { CopyFn, NotifyFn, ProjectSummary, WebhookDeliveryRecord, WebhookRecord } from "./types";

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
              HMAC-SHA256 Webhook Signing Secret (X-Aegis-Signature) · Shown Once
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
        <div className="border-b border-white/8 px-5 py-3.5 font-mono text-xs text-neutral-300">
          Configured Endpoints ({webhooks.length})
        </div>

        {webhooks.length === 0 ? (
          <div className="py-12 text-center font-mono text-xs text-neutral-500">
            No outbound webhooks registered for this project.
          </div>
        ) : (
          <div className="divide-y divide-white/6">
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
                      className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/3 px-2.5 py-1.5 font-mono text-[11px] text-neutral-200 hover:text-white"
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
                  <div className="mt-3 rounded-xl border border-white/8 bg-black/50 p-3 font-mono text-[11px] tabular-nums">
                    {deliveries.length === 0 ? (
                      <div className="text-neutral-500">
                        No webhook deliveries recorded yet.
                      </div>
                    ) : (
                      deliveries.slice(0, 8).map((d) => (
                        <div
                          key={d.id}
                          className="flex flex-wrap justify-between border-b border-white/5 py-1.5 last:border-0"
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
