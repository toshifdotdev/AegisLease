"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@heroui/react";
import { KeyRound } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useConsole } from "../console-context";
import { credentialRows, type ShownCredential } from "../credential-dialog";
import { ConsoleSelect } from "../ui";

const SHORTER = [4 * 3600, 3600, 1800, 900, 300];
export const minutes = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : `${+(s / 3600).toFixed(1)} h`);

/** Refreshes everything an access decision can change. */
export function useAccessRefresh() {
  const { activeProject } = useConsole();
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["linked-access-request"] }),
      ...["inbox", "access-requests", "leases"].map((k) => queryClient.invalidateQueries({ queryKey: [k, activeProject?.id] })),
    ]);
  };
}

/** Approve (for the requested time or less) or deny one access request. */
export function ReviewControls({ requestId, requestedTtlSeconds, firstApprovedTtlSeconds, layout = "stacked", canApprove = true, canDeny = true }: {
  requestId: string; requestedTtlSeconds: number; firstApprovedTtlSeconds?: number | null;
  layout?: "stacked" | "inline"; canApprove?: boolean; canDeny?: boolean;
}) {
  const { notify } = useConsole();
  const refresh = useAccessRefresh();
  const [busy, setBusy] = useState<"APPROVED" | "DENIED" | null>(null);
  const limit = Math.min(requestedTtlSeconds, firstApprovedTtlSeconds ?? requestedTtlSeconds);
  const options = [limit, ...SHORTER.filter((l) => l < limit)];
  const [ttl, setTtl] = useState(String(limit));
  const duration = Math.min(Number(ttl), limit);

  const review = async (decision: "APPROVED" | "DENIED") => {
    setBusy(decision);
    try {
      const shorter = decision === "APPROVED" && duration < requestedTtlSeconds;
      const result = await apiFetch<{ status?: string; approvedTtlSeconds?: number | null }>(`/api/access-requests/${requestId}/review`, {
        method: "POST",
        body: JSON.stringify({ decision, ...(shorter && { approvedTtlSeconds: duration }) }),
      });
      if (decision === "DENIED") notify("ok", "Request denied.");
      else if (result.status === "PENDING") notify("ok", "First approval recorded. One more is needed.");
      else notify("ok", `Approved for ${minutes(result.approvedTtlSeconds ?? duration)}. The requester collects the credential once from their Inbox.`);
      await refresh();
    } catch (err) {
      notify("err", (err as Error).message);
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const select = canApprove && (
    <ConsoleSelect label="Approve for" hideLabel={layout === "inline"} value={String(duration)} onChange={setTtl}
      className={layout === "inline" ? "w-48 max-sm:w-full" : "[&_label]:text-xs"}
      options={options.map((s, i) => ({ id: String(s), textValue: minutes(s),
        label: i === 0 ? `${minutes(s)} (${limit < requestedTtlSeconds ? "first approval" : "as asked"})` : minutes(s) }))} />
  );
  const buttons = (
    <>
      {canDeny && <Button size="sm" variant="secondary" isDisabled={busy !== null} onPress={() => review("DENIED")}>{busy === "DENIED" ? "Denying…" : "Deny"}</Button>}
      {canApprove && <Button size="sm" variant="primary" isDisabled={busy !== null} onPress={() => review("APPROVED")}>{busy === "APPROVED" ? "Approving…" : "Approve"}</Button>}
    </>
  );
  return layout === "inline" ? (
    <div className="flex items-center justify-end gap-2 max-sm:flex-wrap">{select}{buttons}</div>
  ) : (
    <div className="mt-3 space-y-2">{select}<div className={canApprove && canDeny ? "grid grid-cols-2 gap-2" : "grid"}>{buttons}</div></div>
  );
}

/** Collects an approved credential, which the API hands over exactly once. */
export function ClaimButton({ requestId, onClaimed, className = "" }: {
  requestId: string; onClaimed: (c: ShownCredential) => void; className?: string;
}) {
  const { notify } = useConsole();
  const refresh = useAccessRefresh();
  const [busy, setBusy] = useState(false);
  const claim = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ credentials?: { connectionUrl: string; username: string }; secrets?: Record<string, string> }>(
        `/api/access-requests/${requestId}/claim`, { method: "POST" });
      onClaimed({
        title: "Credential collected",
        subtitle: res.credentials ? `${res.credentials.username}, approved for you` : "Environment bundle, approved for you",
        rows: credentialRows(res),
      });
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
      await refresh();
    }
  };
  return (
    <Button size="sm" variant="primary" className={className} isDisabled={busy} onPress={() => void claim()}>
      <KeyRound className="h-3.5 w-3.5" />{busy ? "Collecting…" : "Collect credential"}
    </Button>
  );
}
