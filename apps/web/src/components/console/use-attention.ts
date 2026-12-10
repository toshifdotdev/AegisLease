"use client";

import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { syncServerClock } from "@/lib/server-clock";
import type { AccessRequestRecord, CanaryRecord, LeaseRecord } from "@/components/dashboard/types";
import { useConsole } from "./console-context";

const REFRESH_MS = 30_000;
const LEASES_REFRESH_MS = 15_000;
const RECENT_TRIP_MS = 7 * 24 * 3600_000;

/** Leases for the selected project, newest first. Shared by every console view. */
export function useProjectLeases() {
  const { activeProject } = useConsole();
  return useQuery({
    queryKey: ["leases", activeProject?.id],
    enabled: Boolean(activeProject),
    refetchInterval: LEASES_REFRESH_MS,
    queryFn: async () => {
      const sentAt = Date.now();
      const res = await apiFetch<{ leases: LeaseRecord[]; serverTime?: string }>(`/api/projects/${activeProject!.id}/leases?limit=200`);
      syncServerClock(res.serverTime, sentAt, Date.now());
      return res.leases ?? [];
    },
  });
}

export interface AttentionItem {
  id: string;
  kind: "review" | "canary" | "cleanup";
  severity: "critical" | "warning" | "review";
  title: string;
  detail: string;
  at: string | null;
  request?: AccessRequestRecord;
}

/**
 * Everything that needs a person: access requests to review, canary keys that
 * were used in the last 7 days, and revocations the database hasn't confirmed.
 * A source that fails to load is skipped, so one outage doesn't empty the Inbox.
 */
export function useAttention() {
  const { activeProject, canManage, profile } = useConsole();
  const pid = activeProject?.id;

  const requests = useQuery({
    queryKey: ["access-requests", pid],
    enabled: Boolean(pid),
    refetchInterval: REFRESH_MS,
    queryFn: () => apiFetch<{ requests: AccessRequestRecord[] }>(`/api/projects/${pid}/access-requests`).then((r) => r.requests ?? []),
  });
  const canaries = useQuery({
    queryKey: ["canaries", pid],
    enabled: Boolean(pid),
    refetchInterval: REFRESH_MS,
    queryFn: () => apiFetch<{ canaries: CanaryRecord[] }>(`/api/projects/${pid}/canaries`).then((r) => r.canaries ?? []),
  });
  const leases = useProjectLeases();

  const now = Date.now();
  const items: AttentionItem[] = [];

  for (const c of canaries.data ?? []) {
    if (!c.triggeredCount || !c.lastTriggeredAt || now - Date.parse(c.lastTriggeredAt) > RECENT_TRIP_MS) continue;
    items.push({
      id: `canary-${c.id}`, kind: "canary", severity: "critical",
      title: `Canary key used in ${c.environment.name}`,
      detail: `${c.keyName}${c.lastAttackerIp ? ` from ${c.lastAttackerIp}` : ""}`,
      at: c.lastTriggeredAt,
    });
  }
  for (const r of requests.data ?? []) {
    if (r.status !== "PENDING") continue;
    const mine = r.requestedBy.id === profile.id;
    items.push({
      id: `request-${r.id}`, kind: "review", severity: "review",
      title: mine ? "Your access request is waiting for review" : `${r.requestedBy.name} is requesting access`,
      detail: `${r.scope === "READ_WRITE" ? "Read & write" : "Read only"} in ${r.environmentName} · ${Math.round(r.requestedTtlSeconds / 60)} min`,
      at: r.createdAt,
      request: canManage && !mine ? r : undefined,
    });
  }
  for (const l of leases.data ?? []) {
    if (l.verification?.state !== "PENDING") continue;
    items.push({
      id: `cleanup-${l.id}`, kind: "cleanup", severity: "warning",
      title: "Revocation not confirmed yet",
      detail: `${l.pgRoleName ?? l.id} in ${l.environment.name} · the database hasn't confirmed the login is gone`,
      at: l.verification.lastAttemptAt ?? l.verification.requestedAt,
    });
  }

  const order = { critical: 0, review: 1, warning: 2 } as const;
  items.sort((a, b) => order[a.severity] - order[b.severity] || Date.parse(b.at ?? "0") - Date.parse(a.at ?? "0"));

  return {
    items,
    pendingReviews: items.filter((i) => i.kind === "review" && i.request).length,
    recentTrips: items.filter((i) => i.kind === "canary").length,
    isLoading: requests.isLoading || canaries.isLoading || leases.isLoading,
  };
}

export const timeAgo = (iso: string | null) => {
  if (!iso) return "";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
