"use client";

import Link from "next/link";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { Drawer } from "@heroui/react";
import { AlertTriangle, CheckCircle2, Clock3, Flame, GitCompare, Inbox, KeyRound, Network, UserCheck, Webhook, Bot, ShieldAlert, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { ClaimButton, ReviewControls, useAccessRefresh } from "./access/review-controls";
import { useConsole } from "./console-context";
import { CredentialDialog, type ShownCredential } from "./credential-dialog";
import { useLeaseActions } from "./leases/use-lease-actions";
import { sectionHref } from "./sections";
import { type AttentionItem, timeAgo, useAttention } from "./use-attention";

const ICON: Record<AttentionItem["kind"], React.ComponentType<{ className?: string }>> = {
  canary_trip: Flame, access_request: UserCheck, ready_to_claim: KeyRound, unconfirmed_revocation: AlertTriangle,
  webhook_failing: Webhook, proxy_probing: ShieldAlert, proxy_limit: Bot, secret_drift: GitCompare, drill_failed: ShieldAlert,
  connector_offline: Network, lease_expiring: Clock3,
};
const TONE = {
  critical: "text-[var(--al-red)]", review: "text-[var(--al-accent)]", warning: "text-brand-amber", info: "text-console-ink-3",
} as const;

export function InboxDrawer() {
  const { overlay, setOverlay } = useConsole();
  const { items, isLoading, isError } = useAttention();
  const [credential, setCredential] = useState<ShownCredential | null>(null);

  return (
    <>
      <Drawer isOpen={overlay === "inbox"} onOpenChange={(open) => setOverlay(open ? "inbox" : null)}>
        <Drawer.Backdrop variant="transparent">
          <Drawer.Content placement="right" className="console-inbox">
            <Drawer.Dialog aria-label="Inbox" className="flex h-full flex-col">
              <Drawer.Header className="flex h-14 items-center justify-between border-b border-console-line bg-console-panel px-5">
                <Drawer.Heading className="text-base font-semibold">Inbox</Drawer.Heading>
                <Drawer.CloseTrigger aria-label="Close inbox" className="grid h-8 w-8 place-items-center rounded-md text-console-ink-3 hover:bg-white/5 hover:text-console-ink">
                  <X className="h-4 w-4" />
                </Drawer.CloseTrigger>
              </Drawer.Header>
              <Drawer.Body className="flex-1 overflow-y-auto px-3 py-3">
                {isLoading && !items.length ? (
                  <div className="space-y-3" role="status" aria-label="Loading inbox">
                    {[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-white/[0.03]" />)}
                  </div>
                ) : isError && !items.length ? (
                  <p role="alert" className="py-16 text-center text-console-ink-2">The Inbox could not be loaded. It retries every 30 seconds.</p>
                ) : items.length === 0 ? (
                  <div className="flex flex-col items-center py-16 text-center">
                    <span className="grid h-11 w-11 place-items-center rounded-full bg-[var(--al-green)]/10 text-[var(--al-green)]"><CheckCircle2 className="h-5 w-5" /></span>
                    <p className="mt-3 font-medium">You're all caught up</p>
                    <p className="mt-1 max-w-[16rem] text-console-ink-3">Access requests, approved credentials, canary alerts and anything that failed will show up here.</p>
                  </div>
                ) : (
                  <ul className="space-y-2">
                    <AnimatePresence initial={false}>
                      {items.map((item) => (
                        <motion.li key={item.id} layout initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.18 }}>
                          <InboxItem item={item} onNavigate={() => setOverlay(null)}
                            onClaimed={(c) => { setOverlay(null); setCredential(c); }} />
                        </motion.li>
                      ))}
                    </AnimatePresence>
                  </ul>
                )}
              </Drawer.Body>
            </Drawer.Dialog>
          </Drawer.Content>
        </Drawer.Backdrop>
      </Drawer>
      <CredentialDialog credential={credential} onClose={() => setCredential(null)} />
    </>
  );
}

function InboxItem({ item, onNavigate, onClaimed }: { item: AttentionItem; onNavigate: () => void; onClaimed: (c: ShownCredential) => void }) {
  const Icon = ICON[item.kind];
  const actions = useLeaseActions();
  const expiringLease = item.expiringLease;
  const actionable = item.request || item.claim || expiringLease;
  const href = item.href ?? (item.section ? sectionHref(item.section) : null);
  return (
    <div className={`rounded-xl px-3 py-3 [overflow-wrap:anywhere] ${actionable ? "border border-console-line-strong bg-console-raised" : "border border-console-line bg-console-panel hover:bg-console-raised"}`}>
      <div className="flex gap-3">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${TONE[item.severity]}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            {href
              ? <Link href={href} onClick={onNavigate} className="break-words font-medium hover:underline">{item.title}</Link>
              : <span className="font-medium">{item.title}</span>}
            {item.at && <span className="shrink-0 text-xs text-console-ink-3">{timeAgo(item.at)}</span>}
          </div>
          <p className="mt-0.5 break-words text-console-ink-3">{item.detail}</p>
          {item.request?.reason && <p className="mt-1.5 text-console-ink-2">“{item.request.reason}”</p>}
          {item.request && <ReviewControls requestId={item.request.id} requestedTtlSeconds={item.request.requestedTtlSeconds}
            firstApprovedTtlSeconds={item.request.firstApprovedTtlSeconds}
            canApprove={item.request.canApprove} canDeny={item.request.canDeny} />}
          {item.claim && <ClaimButton requestId={item.claim.id} onClaimed={onClaimed} className="mt-3 w-full" />}
          {expiringLease && <button type="button" disabled={Boolean(actions.busy[expiringLease.id])}
            onClick={() => void actions.extend(expiringLease)}
            className="mt-2 text-xs font-medium text-[var(--al-accent)] hover:underline disabled:opacity-50">
            {actions.busy[expiringLease.id] ? "Extending…" : "Extend by 30 minutes"}
          </button>}
          {item.leaseId && <RetryCleanup leaseId={item.leaseId} />}
          {item.canaryId && <MarkHandled canaryId={item.canaryId} />}
        </div>
      </div>
    </div>
  );
}

function RetryCleanup({ leaseId }: { leaseId: string }) {
  const { notify } = useConsole();
  const refresh = useAccessRefresh();
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ verification?: { state: string } }>(`/api/leases/${leaseId}/revoke`, { method: "POST", body: JSON.stringify({ reason: "console_retry_cleanup" }) });
      notify(res.verification?.state === "CONFIRMED" ? "ok" : "err",
        res.verification?.state === "CONFIRMED" ? "Confirmed: the login and its sessions are gone. The signed receipt is on the lease." : "Still not confirmed. It keeps retrying in the background.");
      await refresh();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" disabled={busy} onClick={() => void retry()} className="mt-2 text-xs font-medium text-brand-amber hover:underline disabled:opacity-50">
      {busy ? "Retrying…" : "Retry cleanup now"}
    </button>
  );
}

/** Clears a canary trip from the Inbox until the canary trips again. */
function MarkHandled({ canaryId }: { canaryId: string }) {
  const { activeProject, notify } = useConsole();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/canaries/${canaryId}/acknowledge`, { method: "POST", body: "{}" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["inbox", activeProject?.id] }),
        queryClient.invalidateQueries({ queryKey: ["canaries", activeProject?.id] }),
      ]);
      notify("ok", "Marked handled. It comes back if the canary trips again.");
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" disabled={busy} onClick={() => void run()} className="mt-2 text-xs font-medium text-console-ink-2 hover:text-console-ink hover:underline disabled:opacity-50">
      {busy ? "Saving…" : "Mark handled"}
    </button>
  );
}

export const InboxIcon = Inbox;
