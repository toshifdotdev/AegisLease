"use client";

import { useQuery } from "@tanstack/react-query";
import type { EnvironmentName, LeaseScope } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import { syncServerClock, useServerNow } from "@/lib/server-clock";
import type { AccessApprovalProgress, ConsoleSection, LeaseRecord } from "@/components/dashboard/types";
import { approvalProgressLabel } from "./access/approval-progress";
import { useConsole } from "./console-context";
import { canExtendLease, formatDuration, secondsLeft } from "./leases/lease-model";
import { sectionHref } from "./sections";

const REFRESH_MS = 30_000;
const LEASES_REFRESH_MS = 15_000;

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

type Person = { id: string; email: string; name: string };
interface RequestSummary extends AccessApprovalProgress {
  id: string; environment: EnvironmentName; leaseType: "POSTGRES_DYNAMIC" | "STATIC_ENV_BUNDLE"; scope: LeaseScope;
  requestedTtlSeconds: number; databaseTargetId?: string | null; reason?: string; requestedBy?: Person;
  approvedTtlSeconds?: number | null; reviewedBy?: Person | null; reviewNote?: string | null; expiresAt?: string | null;
}
/** One entry from GET /api/projects/:projectId/inbox. */
export type InboxApiItem = { id: string; severity: "critical" | "review" | "warning" | "info"; at: string | null } & (
  | { kind: "canary_trip"; canary: { id: string; keyName: string; environment: EnvironmentName; triggeredCount: number; lastAttackerIp: string | null; autoKillSwitch: boolean } }
  | { kind: "access_request"; reviewable: boolean; canApprove?: boolean; canDeny?: boolean; mine: boolean; request: RequestSummary }
  | { kind: "ready_to_claim"; request: RequestSummary }
  | { kind: "unconfirmed_revocation"; stalled?: boolean; requestedAt?: string | null; lease: { id: string; pgRoleName: string | null; issuedTo: string; environment: EnvironmentName; databaseTarget: { id: string; name: string } | null } }
  | { kind: "webhook_failing"; webhook: { id: string; url: string }; failedDeliveries: number; retrying: number; lastStatusCode: number | null; lastError: string | null }
  | { kind: "proxy_probing"; lease: { id: string; issuedTo: string | null } }
  | { kind: "proxy_limit"; lease: { id: string; issuedTo: string; expiresAt: string | null }; usedRequests: number; maxRequests: number; spentUsd: number; spendCapUsd: number }
  | { kind: "secret_drift"; driftCount: number; missing: Record<EnvironmentName, number> }
  | { kind: "drill_failed"; target: { id: string; name: string; environment: EnvironmentName | null; blocksLeases: boolean } }
  | { kind: "connector_offline"; connector: { id: string; name: string; targets: { id: string; name: string }[] } }
);

export function useInbox() {
  const { activeProject } = useConsole();
  return useQuery({
    queryKey: ["inbox", activeProject?.id],
    enabled: Boolean(activeProject),
    refetchInterval: REFRESH_MS,
    queryFn: () => apiFetch<{ items: InboxApiItem[]; canReview: boolean }>(`/api/projects/${activeProject!.id}/inbox`),
  });
}

export interface AttentionItem {
  id: string;
  kind: InboxApiItem["kind"] | "lease_expiring";
  severity: InboxApiItem["severity"];
  title: string;
  detail: string;
  at: string | null;
  /** Where to look closer. */
  section?: ConsoleSection;
  /** A specific view within the console section. */
  href?: string;
  /** Present when the viewer can approve or deny. */
  request?: RequestSummary & { canApprove: boolean; canDeny: boolean };
  /** Present when the viewer can collect an approved credential. */
  claim?: RequestSummary;
  /** The viewer's PostgreSQL lease may be extended through the existing controls. */
  expiringLease?: LeaseRecord;
  /** Present for an unconfirmed revocation the viewer can retry. */
  leaseId?: string;
  /** Present for a canary trip the viewer can mark handled. */
  canaryId?: string;
}

const accessText = (r: RequestSummary) =>
  r.leaseType === "STATIC_ENV_BUNDLE" ? "Environment bundle" : r.scope === "READ_WRITE" ? "Read & write" : "Read only";
const minutes = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : `${+(s / 3600).toFixed(1)} h`);
const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };

function describe(i: InboxApiItem, isAdmin: boolean): AttentionItem {
  const base = { id: i.id, kind: i.kind, severity: i.severity, at: i.at };
  switch (i.kind) {
    case "canary_trip":
      return { ...base, section: "canaries", canaryId: isAdmin ? i.canary.id : undefined, title: `Canary key used in ${i.canary.environment}`,
        detail: `${i.canary.keyName}${i.canary.lastAttackerIp ? ` from ${i.canary.lastAttackerIp}` : ""}${i.canary.autoKillSwitch ? " · kill switch ran" : ""}` };
    case "access_request": {
      const r = i.request;
      const canApprove = i.canApprove ?? i.reviewable;
      const canDeny = i.canDeny ?? i.reviewable;
      const progress = approvalProgressLabel(r);
      return { ...base, section: "jit", request: canApprove || canDeny ? { ...r, canApprove, canDeny } : undefined,
        title: i.mine ? "Your access request is waiting for review" : `${r.requestedBy?.name ?? "Someone"} is requesting access`,
        detail: `${accessText(r)} in ${r.environment} · ${minutes(r.requestedTtlSeconds)}${progress ? ` · ${progress}` : ""}` };
    }
    case "ready_to_claim": {
      const r = i.request;
      const shorter = r.approvedTtlSeconds && r.approvedTtlSeconds < r.requestedTtlSeconds ? ` (you asked for ${minutes(r.requestedTtlSeconds)})` : "";
      return { ...base, section: "jit", claim: r, title: "Your access request was approved",
        detail: `${accessText(r)} in ${r.environment} · ${minutes(r.approvedTtlSeconds ?? r.requestedTtlSeconds)}${shorter}${r.reviewedBy ? ` · by ${r.reviewedBy.name}` : ""}` };
    }
    case "unconfirmed_revocation":
      return { ...base, section: "leases", leaseId: i.lease.id,
        title: i.stalled ? "Revocation still not confirmed" : "Revocation not confirmed yet",
        detail: `${i.lease.pgRoleName ?? i.lease.id} on ${i.lease.databaseTarget?.name ?? i.lease.environment} · ` +
          (i.stalled ? "the login may still work, and admins were emailed" : "the database hasn't confirmed the login is gone") };
    case "webhook_failing":
      return { ...base, section: "webhooks", title: "Webhook deliveries are failing",
        detail: `${host(i.webhook.url)} · ${i.failedDeliveries} gave up in the last day${i.lastStatusCode ? ` (HTTP ${i.lastStatusCode})` : ""}` };
    case "proxy_probing":
      return { ...base, section: "proxy", title: "An agent may be probing",
        detail: `${i.lease.issuedTo ?? i.lease.id} had more than 20 requests refused by its rules in 10 minutes` };
    case "proxy_limit": {
      const bySpend = i.spendCapUsd > 0 && i.spentUsd / i.spendCapUsd >= i.usedRequests / Math.max(1, i.maxRequests);
      return { ...base, section: "proxy", title: "Agent proxy is close to its limit",
        detail: `${i.lease.issuedTo} · ${bySpend ? `$${i.spentUsd.toFixed(2)} of $${i.spendCapUsd.toFixed(2)} estimated` : `${i.usedRequests} of ${i.maxRequests} requests`}` };
    }
    case "drill_failed":
      return { ...base, section: "leases", title: "Revocation drill failed",
        detail: `${i.target.environment ? ` in ${i.target.environment}` : ""} · revoking access there may not work${i.target.blocksLeases ? ", so new leases are paused" : ""}` };
    case "connector_offline":
      return { ...base, href: `${sectionHref("leases")}?view=databases`, title: `Connector offline: ${i.connector.name}`,
        detail: `No poll for 5 minutes or more · ${i.connector.targets.map(({ name }) => name).join(", ")}` };
    case "secret_drift":
      return { ...base, section: "drift", title: `${i.driftCount} secret${i.driftCount === 1 ? " is" : "s are"} missing in some environments`,
        detail: (["prod", "staging", "dev"] as const).filter((e) => i.missing[e]).map((e) => `${i.missing[e]} missing in ${e}`).join(" · ") };
  }
}

/**
 * Everything that needs a person, from one server call: canary trips, access
 * requests, approved credentials to collect, unconfirmed revocations, failing
 * webhooks, proxy leases near their limits and secrets missing somewhere.
 */
export function useAttention() {
  const { profile, canManage } = useConsole();
  const inbox = useInbox();
  const leases = useProjectLeases();
  const now = useServerNow(5_000);
  // canReview is true for admins and owners, who also handle canary trips.
  const fromServer = (inbox.data?.items ?? []).map((i) => describe(i, inbox.data?.canReview === true));
  const ordered = [...(leases.data ?? [])].sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
  const expiring = ordered.flatMap((lease): AttentionItem[] => {
    const proxy = lease.type === "SCOPED_PROXY";
    const holder = lease.issuedTo === profile.email || lease.issuedTo === `jit:${profile.email}`;
    const mine = holder || (proxy && lease.createdByUserId === profile.id);
    const left = secondsLeft(lease, now);
    if (!mine || lease.status !== "ACTIVE" || !left || left > 300) return [];
    const target = proxy ? lease.issuedTo : lease.databaseTarget?.name ?? "Environment bundle";
    return [{
      id: `expiring:${lease.id}`, kind: "lease_expiring", severity: "warning", at: null,
      title: proxy ? "Your proxy token expires soon" : "Your lease expires soon",
      detail: `${target} · ${lease.environment.name} · ${formatDuration(left)} left`,
      section: proxy ? "proxy" : "leases",
      ...(lease.type === "POSTGRES_DYNAMIC" && (canManage || lease.createdByUserId === profile.id) && canExtendLease(lease, canManage) && { expiringLease: lease }),
    }];
  });
  const items = [...fromServer.filter((i) => i.severity !== "info"), ...expiring, ...fromServer.filter((i) => i.severity === "info")];
  return {
    items,
    /** Items that ask for action. Drift is informational and not counted. */
    actionable: items.filter((i) => i.severity !== "info"),
    pendingReviews: items.filter((i) => i.kind === "access_request" && i.request).length,
    recentTrips: items.filter((i) => i.kind === "canary_trip").length,
    isLoading: inbox.isLoading,
    isError: inbox.isError,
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
