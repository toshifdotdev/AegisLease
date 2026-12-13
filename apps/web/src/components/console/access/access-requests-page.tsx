"use client";

import { EmptyMark } from "../empty-mark";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@heroui/react";
import { CircleCheck, CircleX, Clock3, Send } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useServerNow } from "@/lib/server-clock";
import type { AccessRequestRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { CredentialDialog, type ShownCredential } from "../credential-dialog";
import { isLive, timeAgo } from "../leases/lease-model";
import { PageHeader } from "../section-page";
import { EnvDot, Holder, Segmented, Tag } from "../ui";
import { useProjectLeases } from "../use-attention";
import { approvalProgressLabel } from "./approval-progress";
import { EmergencyApproversDialog } from "./emergency-approvers-dialog";
import { ClaimButton, minutes, ReviewControls } from "./review-controls";

type Filter = "PENDING" | "APPROVED" | "DENIED" | "ALL";
const th = "px-4 py-2.5 text-left text-xs font-medium text-console-ink-3";
const td = "px-4 py-3 align-top";

/**
 * Access requests: ask for more than your role allows, review other people's
 * requests, and collect what was approved for you.
 */
export function AccessRequestsPage() {
  const { activeProject, activeOrg, profile, canManage, openRequestAccess } = useConsole();
  const now = useServerNow(30_000);
  const leases = useProjectLeases();
  const requests = useQuery({
    queryKey: ["access-requests", activeProject?.id],
    enabled: Boolean(activeProject),
    refetchInterval: 30_000,
    queryFn: () => apiFetch<{ requests: AccessRequestRecord[]; namedApproversRequired?: boolean }>(`/api/projects/${activeProject!.id}/access-requests?limit=200`),
  });
  const [filter, setFilter] = useState<Filter>("PENDING");
  const [mineOnly, setMineOnly] = useState(false);
  const [credential, setCredential] = useState<ShownCredential | null>(null);
  const [approversOpen, setApproversOpen] = useState(false);

  const all = requests.data?.requests ?? [];
  const count = (s: Filter) => all.filter((r) => s === "ALL" || r.status === s).length;
  const shown = all.filter((r) => (filter === "ALL" || r.status === filter) && (!mineOnly || r.requestedBy.id === profile.id));
  // Approved credentials can be collected only while their lease is still running.
  const liveLeases = useMemo(() => new Set((leases.data ?? []).filter(isLive).map((l) => l.id)), [leases.data]);
  const targetName = (id: string | null) => activeProject?.databaseTargets?.find((t) => t.id === id)?.name;
  const owner = activeOrg?.role === "OWNER";

  if (!activeProject) {
    return (
      <>
        <PageHeader id="jit" />
        <p className="rounded-xl border border-dashed border-console-line-strong px-6 py-14 text-center text-console-ink-3">Create or pick a project to request or review access.</p>
      </>
    );
  }

  return (
    <>
      <PageHeader id="jit" actions={<div className="flex flex-wrap items-center gap-2">
        {canManage && <Button size="sm" variant="secondary" onPress={() => setApproversOpen(true)}>Emergency approvers</Button>}
        <Button size="sm" variant="primary" onPress={() => openRequestAccess()}><Send className="h-3.5 w-3.5" />Request access</Button>
      </div>} />

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented label="Request status" value={filter} onChange={setFilter} options={[
          { id: "PENDING", label: "Waiting", count: count("PENDING") },
          { id: "APPROVED", label: "Approved", count: count("APPROVED") },
          { id: "DENIED", label: "Denied", count: count("DENIED") },
          { id: "ALL", label: "All", count: all.length },
        ]} />
        <label className="flex cursor-pointer items-center gap-2 text-console-ink-2">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} className="h-4 w-4 accent-[var(--al-accent)]" />
          Only my requests
        </label>
        {requests.data?.namedApproversRequired ? <span className="text-xs text-console-ink-3">Only named emergency approvers can approve.</span>
          : !canManage && <span className="ml-auto text-xs text-console-ink-3">Workspace admins review requests.</span>}
      </div>

      <div className="overflow-hidden console-card">
        {requests.isLoading ? (
          <div className="space-y-px" role="status" aria-label="Loading requests">{[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse bg-white/[0.02]" />)}</div>
        ) : requests.isError ? (
          <p role="alert" className="px-4 py-10 text-center text-console-ink-2">Requests could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void requests.refetch()}>Try again</button></p>
        ) : shown.length === 0 ? (
          <div className="px-6 py-9 text-center text-console-ink-3">
            <EmptyMark kind="reviews" />
            {filter === "PENDING" ? "Nothing is waiting for review." : "No requests match these filters."}
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table role="table" className="w-full border-collapse text-[13px] max-sm:block" aria-label="Access requests">
              <thead role="rowgroup" className="max-sm:sr-only">
                <tr role="row" className="border-b border-console-line">
                  <th role="columnheader" scope="col" className={th}>Requested by</th>
                  <th role="columnheader" scope="col" className={th}>Access</th>
                  <th role="columnheader" scope="col" className={`${th} hidden max-sm:table-cell lg:table-cell`}>Reason</th>
                  <th role="columnheader" scope="col" className={th}>Status</th>
                  <th role="columnheader" scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody role="rowgroup" className="max-sm:block max-sm:space-y-2 max-sm:p-2">
                {shown.map((r) => {
                  const mine = r.requestedBy.id === profile.id;
                  // The server decides; the fallback mirrors its rule for an API without these fields.
                  const canApprove = r.status === "PENDING" && (r.canApprove ?? (canManage && (!mine || owner)));
                  const canDeny = r.status === "PENDING" && (r.canDeny ?? (canManage && (!mine || owner)));
                  const claimable = r.status === "APPROVED" && mine && !r.claimedAt && !!r.issuedLeaseId && liveLeases.has(r.issuedLeaseId);
                  const granted = r.approvedTtlSeconds ?? r.requestedTtlSeconds;
                  return (
                    <tr key={r.id} role="row" className="border-b border-console-line max-sm:grid max-sm:grid-cols-2 max-sm:rounded-lg max-sm:border sm:last:border-b-0">
                      <td role="cell" className={`${td} max-sm:col-span-2 max-sm:min-w-0 max-sm:border-b max-sm:border-console-line`}>
                        <Holder issuedTo={r.requestedBy.email} sub={`${mine ? "You · " : ""}${timeAgo(r.createdAt, now)}`} />
                      </td>
                      <td role="cell" className={`${td} max-sm:min-w-0`}>
                        <span aria-hidden className="mb-1 hidden text-xs text-console-ink-3 max-sm:block">Access</span>
                        <span className="flex items-center gap-2 text-console-ink">
                          <EnvDot env={r.environmentName} />
                          {r.leaseType === "STATIC_ENV_BUNDLE" ? "Environment bundle" : r.scope === "READ_WRITE" ? "Read & write" : "Read only"}
                        </span>
                        <span className="mt-0.5 block text-xs text-console-ink-3">
                          {r.leaseType === "POSTGRES_DYNAMIC" && <span className="font-console-mono max-sm:break-words">{targetName(r.databaseTargetId) ?? r.environmentName}</span>}
                          {r.leaseType === "POSTGRES_DYNAMIC" ? " · " : `${r.environmentName} · `}
                          {r.status === "APPROVED" && granted < r.requestedTtlSeconds ? `${minutes(granted)} of ${minutes(r.requestedTtlSeconds)} asked` : minutes(r.requestedTtlSeconds)}
                        </span>
                        <span className="mt-1 block text-xs text-console-ink-2 max-sm:hidden lg:hidden">“{r.reason}”</span>
                      </td>
                      <td role="cell" className={`${td} hidden max-w-[22rem] text-console-ink-2 max-sm:col-span-2 max-sm:block max-sm:max-w-none lg:table-cell`}>
                        <span aria-hidden className="mb-1 hidden text-xs text-console-ink-3 max-sm:block">Reason</span>
                        <span className="line-clamp-2 max-sm:line-clamp-none max-sm:break-words" title={r.reason}>{r.reason}</span>
                      </td>
                      <td role="cell" className={`${td} max-sm:col-start-2 max-sm:row-start-2 max-sm:min-w-0 max-sm:break-words`}>
                        <span aria-hidden className="mb-1 hidden text-xs text-console-ink-3 max-sm:block">Status</span>
                        <Status request={r} now={now} live={!!r.issuedLeaseId && liveLeases.has(r.issuedLeaseId)} />
                      </td>
                      <td role="cell" className={`${td} whitespace-nowrap text-right max-sm:col-span-2 max-sm:min-w-0 max-sm:whitespace-normal max-sm:empty:hidden max-sm:[&:not(:empty)]:border-t max-sm:border-console-line`}>
                        {(canApprove || canDeny) && <ReviewControls layout="inline" requestId={r.id} requestedTtlSeconds={r.requestedTtlSeconds}
                          firstApprovedTtlSeconds={r.firstApprovedTtlSeconds} canApprove={canApprove} canDeny={canDeny} />}
                        {claimable && <ClaimButton requestId={r.id} onClaimed={setCredential} />}
                        {r.status === "PENDING" && mine && !canApprove && <span className="text-xs text-console-ink-3">Someone else must approve</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <CredentialDialog credential={credential} onClose={() => setCredential(null)} />
      {canManage && approversOpen && <EmergencyApproversDialog key={activeProject.id} projectId={activeProject.id} onClose={() => setApproversOpen(false)} />}
    </>
  );
}

function Status({ request: r, now, live }: { request: AccessRequestRecord; now: number; live: boolean }) {
  if (r.status === "PENDING") {
    const progress = approvalProgressLabel(r);
    return <span className="block">
      <span className="flex items-center gap-1.5 text-[var(--al-accent)]"><Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden />Waiting</span>
      {progress && <span className="mt-1 block min-w-32 text-xs text-console-ink-2 max-sm:min-w-0">{progress}</span>}
    </span>;
  }
  const by = r.reviewedBy ? ` by ${r.reviewedBy.name}` : "";
  if (r.status === "DENIED") {
    return (
      <span className="block">
        <span className="flex items-center gap-1.5 text-console-ink-2"><CircleX className="h-3.5 w-3.5 text-[var(--al-red)]" aria-hidden />Denied{by}</span>
        {r.reviewNote && <span className="mt-0.5 block text-xs text-console-ink-3">“{r.reviewNote}”</span>}
      </span>
    );
  }
  if (r.status === "APPROVED") {
    const after = r.claimedAt ? "Collected" : live ? "Not collected yet" : "Ended before it was collected";
    return (
      <span className="block">
        <span className="flex items-center gap-1.5 text-console-ink-2"><CircleCheck className="h-3.5 w-3.5 text-[var(--al-green)]" aria-hidden />Approved{by}</span>
        {r.approvedByNamedApprover && <Tag className="mt-1">Named approver</Tag>}
        <span className="mt-0.5 block text-xs text-console-ink-3">{after}{r.reviewedAt ? ` · ${timeAgo(r.reviewedAt, now)}` : ""}</span>
      </span>
    );
  }
  return <span className="text-console-ink-3">Expired</span>;
}
