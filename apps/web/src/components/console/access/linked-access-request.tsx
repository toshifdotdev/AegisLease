"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, ApiError } from "@/lib/api";
import type { AccessRequestRecord } from "@/components/dashboard/types";
import { EnvDot } from "../ui";
import { approvalProgressLabel } from "./approval-progress";
import { minutes, ReviewControls } from "./review-controls";

export function LinkedAccessRequest({ requestId }: { requestId: string }) {
  const query = useQuery({
    queryKey: ["linked-access-request", requestId],
    queryFn: () => apiFetch<AccessRequestRecord & { projectName: string }>(`/api/access-requests/${encodeURIComponent(requestId)}`),
    retry: false,
    refetchInterval: 15_000,
  });
  const request = query.data;
  const failure = query.error instanceof ApiError ? query.error.status : null;
  return (
    <section className="mx-auto max-w-xl">
      <Link href="/dashboard/access-requests" className="text-xs text-[var(--al-accent)] hover:underline">← All access requests</Link>
      <h1 className="mb-5 mt-3 text-2xl tracking-tight font-semibold">Review access request</h1>
      <div className="console-card space-y-5 p-5 [overflow-wrap:anywhere] sm:p-6">
        {query.isPending && <div role="status" aria-label="Loading request" className="h-24 animate-pulse rounded-lg bg-console-raised" />}
        {query.isError && <p role="alert">{failure === 403 || failure === 404 || failure === 400
          ? "This request is unavailable to your account."
          : <>Couldn’t load the request. <button type="button" onClick={() => void query.refetch()} className="text-[var(--al-accent)] underline">Try again</button></>}</p>}
        {request && !query.isError && <>
          <div className="flex flex-wrap items-center gap-2 border-b border-console-line pb-4 text-sm font-semibold text-console-ink">
            {request.projectName}<span aria-hidden>·</span><EnvDot env={request.environmentName} />{request.environmentName}
          </div>
          <dl className="grid grid-cols-2 gap-5 text-sm [&_dd]:mt-1 [&_dd]:font-medium">
            <div><dt className="text-xs text-console-ink-3">Requester</dt><dd>{request.requestedBy.name}</dd></div>
            <div><dt className="text-xs text-console-ink-3">Access</dt><dd>{request.leaseType === "STATIC_ENV_BUNDLE" ? "Environment bundle" : request.scope === "READ_WRITE" ? "Read and write" : "Read only"}</dd></div>
            <div><dt className="text-xs text-console-ink-3">Requested duration</dt><dd>{minutes(request.requestedTtlSeconds)}</dd></div>
            <div><dt className="text-xs text-console-ink-3">Status</dt><dd>{request.status === "PENDING" ? approvalProgressLabel(request) ?? "Waiting for review" : request.status.toLowerCase()}</dd></div>
            <div className="col-span-2 rounded-lg border border-console-line bg-console-field px-3.5 py-3"><dt className="text-xs text-console-ink-3">Reason</dt><dd className="break-words">{request.reason}</dd></div>
          </dl>
          {request.status !== "PENDING" ? <p role="status" className="border-t border-console-line pt-3 text-console-ink-2">This request is no longer pending. It was {request.status.toLowerCase()}.</p>
            : request.canApprove || request.canDeny ? <ReviewControls requestId={request.id} requestedTtlSeconds={request.requestedTtlSeconds}
              firstApprovedTtlSeconds={request.firstApprovedTtlSeconds} canApprove={request.canApprove === true} canDeny={request.canDeny === true} />
            : <p className="border-t border-console-line pt-3 text-console-ink-2">This request is waiting for an eligible reviewer.</p>}
        </>}
      </div>
    </section>
  );
}
