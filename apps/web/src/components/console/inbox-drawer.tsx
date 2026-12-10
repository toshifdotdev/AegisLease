"use client";

import Link from "next/link";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { Button, Drawer } from "@heroui/react";
import { AlertTriangle, CheckCircle2, Flame, Inbox, UserCheck, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useConsole } from "./console-context";
import { sectionHref } from "./sections";
import { type AttentionItem, timeAgo, useAttention } from "./use-attention";

const ICON = { canary: Flame, review: UserCheck, cleanup: AlertTriangle } as const;
const TONE = { critical: "text-[var(--al-red)]", warning: "text-brand-amber", review: "text-[var(--al-accent)]" } as const;
const LINK = { canary: sectionHref("canaries"), review: sectionHref("jit"), cleanup: sectionHref("leases") } as const;

export function InboxDrawer() {
  const { overlay, setOverlay } = useConsole();
  const { items, isLoading } = useAttention();

  return (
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
              ) : items.length === 0 ? (
                <div className="flex flex-col items-center py-16 text-center">
                  <span className="grid h-11 w-11 place-items-center rounded-full bg-[var(--al-green)]/10 text-[var(--al-green)]"><CheckCircle2 className="h-5 w-5" /></span>
                  <p className="mt-3 font-medium">You're all caught up</p>
                  <p className="mt-1 max-w-[16rem] text-console-ink-3">Access requests, canary alerts and unconfirmed revocations will show up here.</p>
                </div>
              ) : (
                <ul className="space-y-1">
                  <AnimatePresence initial={false}>
                    {items.map((item) => (
                      <motion.li key={item.id} layout initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.18 }}>
                        <InboxItem item={item} onNavigate={() => setOverlay(null)} />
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
  );
}

function InboxItem({ item, onNavigate }: { item: AttentionItem; onNavigate: () => void }) {
  const Icon = ICON[item.kind];
  return (
    <div className={`rounded-lg px-3 py-3 ${item.request ? "border border-console-line-strong bg-white/[0.02]" : "hover:bg-white/[0.03]"}`}>
      <div className="flex gap-3">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${TONE[item.severity]}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <Link href={LINK[item.kind]} onClick={onNavigate} className="font-medium hover:underline">{item.title}</Link>
            <span className="shrink-0 text-xs text-console-ink-3">{timeAgo(item.at)}</span>
          </div>
          <p className="mt-0.5 text-console-ink-3">{item.detail}</p>
          {item.request?.reason && <p className="mt-1.5 text-console-ink-2">“{item.request.reason}”</p>}
          {item.request && <ReviewActions requestId={item.request.id} />}
        </div>
      </div>
    </div>
  );
}

function ReviewActions({ requestId }: { requestId: string }) {
  const { notify, activeProject } = useConsole();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<"APPROVED" | "DENIED" | null>(null);

  const review = async (decision: "APPROVED" | "DENIED") => {
    setBusy(decision);
    try {
      await apiFetch(`/api/access-requests/${requestId}/review`, { method: "POST", body: JSON.stringify({ decision }) });
      notify("ok", decision === "APPROVED" ? "Request approved. The requester can now claim the credential once." : "Request denied");
      await queryClient.invalidateQueries({ queryKey: ["access-requests", activeProject?.id] });
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mt-3 grid grid-cols-2 gap-2">
      <Button size="sm" variant="secondary" isDisabled={busy !== null} onPress={() => review("DENIED")}>{busy === "DENIED" ? "Denying…" : "Deny"}</Button>
      <Button size="sm" variant="primary" isDisabled={busy !== null} onPress={() => review("APPROVED")}>{busy === "APPROVED" ? "Approving…" : "Approve"}</Button>
    </div>
  );
}

export const InboxIcon = Inbox;
