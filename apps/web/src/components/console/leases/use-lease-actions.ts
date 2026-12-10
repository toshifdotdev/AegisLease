"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type { LeaseRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";

type Verification = LeaseRecord["verification"];

/** Extend, revoke and heartbeat, with per-lease busy state. Refreshes every lease view afterwards. */
export function useLeaseActions() {
  const { activeProject, notify } = useConsole();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<Record<string, "extend" | "revoke" | "ping">>({});

  const run = async (id: string, kind: "extend" | "revoke" | "ping", fn: () => Promise<void>) => {
    if (busy[id]) return;
    setBusy((b) => ({ ...b, [id]: kind }));
    try {
      await fn();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(({ [id]: _, ...rest }) => rest);
      await queryClient.invalidateQueries({ queryKey: ["leases", activeProject?.id] });
    }
  };

  return {
    busy,
    extend: (l: LeaseRecord, seconds = 1800) => run(l.id, "extend", async () => {
      const res = await apiFetch<{ remainingSeconds: number }>(`/api/leases/${l.id}/renew`, {
        method: "POST", body: JSON.stringify({ additionalSeconds: seconds }),
      });
      const capped = res.remainingSeconds < seconds;
      notify("ok", capped ? "Extended to the longest this database allows." : `Extended by ${Math.round(seconds / 60)} minutes.`);
    }),
    revoke: (l: LeaseRecord) => run(l.id, "revoke", async () => {
      const res = await apiFetch<{ verification?: Verification }>(`/api/leases/${l.id}/revoke`, {
        method: "POST", body: JSON.stringify({ reason: "console_manual_revoke" }),
      });
      const state = res.verification?.state;
      if (state === "PENDING") notify("err", "Revoke requested, but the database hasn't confirmed it yet. Access may still be open; it will retry.");
      else if (state === "CONFIRMED") notify("ok", "Revoked. The database confirmed the login and its sessions are gone.");
      else notify("ok", "Revoked.");
    }),
    heartbeat: (l: LeaseRecord) => run(l.id, "ping", async () => {
      await apiFetch(`/api/leases/${l.id}/heartbeat`, { method: "POST" });
      notify("ok", "Heartbeat sent.");
    }),
  };
}
