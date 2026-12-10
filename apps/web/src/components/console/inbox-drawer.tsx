"use client";

import Link from "next/link";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { Button, Drawer } from "@heroui/react";
import { AlertTriangle, CheckCircle2, Flame, GitCompare, Inbox, KeyRound, UserCheck, Webhook, Bot, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useConsole } from "./console-context";
import { CredentialDialog, credentialRows, type ShownCredential } from "./credential-dialog";
import { sectionHref } from "./sections";
import { ConsoleSelect } from "./ui";
import { type AttentionItem, timeAgo, useAttention } from "./use-attention";

const ICON: Record<AttentionItem["kind"], React.ComponentType<{ className?: string }>> = {
  canary_trip: Flame, access_request: UserCheck, ready_to_claim: KeyRound, unconfirmed_revocation: AlertTriangle,
  webhook_failing: Webhook, proxy_limit: Bot, secret_drift: GitCompare,
};
const TONE = {
  critical: "text-[var(--al-red)]", review: "text-[var(--al-accent)]", warning: "text-brand-amber", info: "text-console-ink-3",
} as const;
const LENGTHS = [4 * 3600, 3600, 1800, 900, 300];
const minutes = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : `${+(s / 3600).toFixed(1)} h`);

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
              <Drawer.Header className="flex h-12 items-center justify-between border-b border-console-line px-5">
                <Drawer.Heading className="text-[13px] font-semibold">Inbox</Drawer.Heading>
                <Drawer.CloseTrigger aria-label="Close inbox" className="grid h-7 w-7 place-items-center rounded-md text-console-ink-3 hover:bg-white/5 hover:text-console-ink">
                  <X className="h-4 w-4" />
                </Drawer.CloseTrigger>
              </Drawer.Header>
              <Drawer.Body className="flex-1 overflow-y-auto px-5 py-4">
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
                  <ul className="space-y-1">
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
  const actionable = item.request || item.claim;
  return (
    <div className={`rounded-lg px-3 py-3 ${actionable ? "border border-console-line-strong bg-white/[0.02]" : "hover:bg-white/[0.03]"}`}>
      <div className="flex gap-3">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${TONE[item.severity]}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            {item.section
              ? <Link href={sectionHref(item.section)} onClick={onNavigate} className="font-medium hover:underline">{item.title}</Link>
              : <span className="font-medium">{item.title}</span>}
            {item.at && <span className="shrink-0 text-xs text-console-ink-3">{timeAgo(item.at)}</span>}
          </div>
          <p className="mt-0.5 text-console-ink-3">{item.detail}</p>
          {item.request?.reason && <p className="mt-1.5 text-console-ink-2">“{item.request.reason}”</p>}
          {item.request && <ReviewActions request={item.request} />}
          {item.claim && <ClaimAction requestId={item.claim.id} onClaimed={onClaimed} />}
          {item.leaseId && <RetryCleanup leaseId={item.leaseId} />}
        </div>
      </div>
    </div>
  );
}

function useRefresh() {
  const { activeProject } = useConsole();
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all(["inbox", "access-requests", "leases"].map((k) => queryClient.invalidateQueries({ queryKey: [k, activeProject?.id] })));
  };
}

function ReviewActions({ request }: { request: NonNullable<AttentionItem["request"]> }) {
  const { notify } = useConsole();
  const refresh = useRefresh();
  const [busy, setBusy] = useState<"APPROVED" | "DENIED" | null>(null);
  const requested = request.requestedTtlSeconds;
  const options = [requested, ...LENGTHS.filter((l) => l < requested)];
  const [ttl, setTtl] = useState(String(requested));

  const review = async (decision: "APPROVED" | "DENIED") => {
    setBusy(decision);
    try {
      const shorter = decision === "APPROVED" && Number(ttl) < requested;
      await apiFetch(`/api/access-requests/${request.id}/review`, {
        method: "POST",
        body: JSON.stringify({ decision, ...(shorter && { approvedTtlSeconds: Number(ttl) }) }),
      });
      notify("ok", decision === "APPROVED"
        ? `Approved for ${minutes(shorter ? Number(ttl) : requested)}. The requester collects the credential once from their Inbox.`
        : "Request denied.");
      await refresh();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mt-3 space-y-2">
      <ConsoleSelect label="Approve for" value={ttl} onChange={setTtl} className="[&_label]:text-xs"
        options={options.map((s, i) => ({ id: String(s), textValue: minutes(s), label: i === 0 ? `${minutes(s)} (as requested)` : minutes(s) }))} />
      <div className="grid grid-cols-2 gap-2">
        <Button size="sm" variant="secondary" isDisabled={busy !== null} onPress={() => review("DENIED")}>{busy === "DENIED" ? "Denying…" : "Deny"}</Button>
        <Button size="sm" variant="primary" isDisabled={busy !== null} onPress={() => review("APPROVED")}>{busy === "APPROVED" ? "Approving…" : "Approve"}</Button>
      </div>
    </div>
  );
}

function ClaimAction({ requestId, onClaimed }: { requestId: string; onClaimed: (c: ShownCredential) => void }) {
  const { notify } = useConsole();
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const claim = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ leaseType: string; credentials?: { connectionUrl: string; username: string }; secrets?: Record<string, string> }>(
        `/api/access-requests/${requestId}/claim`, { method: "POST" });
      onClaimed({
        title: "Credential collected",
        subtitle: res.credentials ? `${res.credentials.username}, approved for you` : "Environment bundle, approved for you",
        rows: credentialRows(res),
      });
      await refresh();
    } catch (err) {
      notify("err", (err as Error).message);
      await refresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="sm" variant="primary" className="mt-3 w-full" isDisabled={busy} onPress={() => void claim()}>
      <KeyRound className="h-3.5 w-3.5" />{busy ? "Collecting…" : "Collect credential"}
    </Button>
  );
}

function RetryCleanup({ leaseId }: { leaseId: string }) {
  const { notify } = useConsole();
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ verification?: { state: string } }>(`/api/leases/${leaseId}/revoke`, { method: "POST", body: JSON.stringify({ reason: "console_retry_cleanup" }) });
      notify(res.verification?.state === "CONFIRMED" ? "ok" : "err",
        res.verification?.state === "CONFIRMED" ? "Confirmed: the login and its sessions are gone." : "Still not confirmed. It keeps retrying in the background.");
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

export const InboxIcon = Inbox;
