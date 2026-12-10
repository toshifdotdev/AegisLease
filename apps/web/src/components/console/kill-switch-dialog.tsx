"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertDialog, Button } from "@heroui/react";
import { Bot, Package } from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import { KillSwitchMark } from "@/components/brand/kill-switch-mark";
import { useConsole } from "./console-context";
import { useProjectLeases } from "./use-attention";

const ENVS: Array<[EnvironmentName, string]> = [["prod", "Production"], ["staging", "Staging"], ["dev", "Development"]];
const LIVE = new Set(["PROVISIONING", "ACTIVE", "EXPIRING"]);

/**
 * Project-wide kill switch. Shows exactly what will be revoked, by environment
 * and kind, and requires typing the project name before it runs.
 */
export function KillSwitchDialog() {
  const { overlay, setOverlay, activeProject, notify } = useConsole();
  const leases = useProjectLeases();
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState("");
  const [running, setRunning] = useState(false);
  const open = overlay === "kill" && Boolean(activeProject);
  const close = () => { setOverlay(null); setTyped(""); };

  const live = (leases.data ?? []).filter((l) => LIVE.has(l.status));
  const db = (env: EnvironmentName) => live.filter((l) => l.type === "POSTGRES_DYNAMIC" && l.environment.name === env).length;
  const bundles = live.filter((l) => l.type === "STATIC_ENV_BUNDLE").length;
  const proxies = live.filter((l) => l.type === "SCOPED_PROXY").length;

  const run = async () => {
    if (!activeProject) return;
    setRunning(true);
    try {
      const res = await apiFetch<{ revokedCount: number }>(`/api/projects/${activeProject.id}/kill-switch`, {
        method: "POST",
        body: JSON.stringify({ reason: "console_emergency_kill_switch" }),
      });
      notify("ok", `Kill switch ran. ${res.revokedCount} grant${res.revokedCount === 1 ? "" : "s"} revoked in ${activeProject.name}.`);
      close();
      await queryClient.invalidateQueries();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const rows: Array<[React.ReactNode, string, number]> = [
    ...ENVS.map(([env, label]): [React.ReactNode, string, number] => [<i key={env} className="inline-block h-2 w-2 rounded-full" style={{ background: `var(--al-env-${env})` }} />, `${label} database logins`, db(env)]),
    [<Package key="b" className="h-3.5 w-3.5" />, "Environment bundles", bundles],
    [<Bot key="p" className="h-3.5 w-3.5" />, "AI proxy tokens", proxies],
  ];

  return (
    <AlertDialog isOpen={open} onOpenChange={(o) => (o ? setOverlay("kill") : close())}>
      <AlertDialog.Backdrop variant="blur">
        <AlertDialog.Container size="md">
          <AlertDialog.Dialog aria-label="Run kill switch" className="font-console">
            <AlertDialog.Header className="flex flex-col items-start gap-3">
              <span className="group grid h-11 w-11 place-items-center rounded-xl bg-[var(--al-red)]/10 text-[var(--al-red)]">
                <KillSwitchMark className="h-7 w-7" shards />
              </span>
              <AlertDialog.Heading className="text-[15px] font-semibold">Run kill switch on {activeProject?.name}?</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body className="space-y-4 text-[13px] text-console-ink-2">
              <p>Every live grant in this project ends now and its database sessions are terminated. This can't be undone.</p>
              <div className="rounded-lg border border-console-line-strong bg-black/20 px-3 py-2">
                <div className="mb-1 text-xs text-console-ink-3">{leases.isLoading ? "Counting live grants…" : `What will be revoked · ${live.length} in total`}</div>
                {rows.map(([icon, label, n]) => (
                  <div key={label} className={`flex items-center justify-between py-1 ${n ? "" : "opacity-50"}`}>
                    <span className="flex items-center gap-2">{icon}{label}</span>
                    <b className="font-medium text-console-ink tabular-nums">{n}</b>
                  </div>
                ))}
              </div>
              <label className="block">
                <span>Type <b className="font-console-mono font-medium text-console-ink">{activeProject?.name}</b> to confirm</span>
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Project name"
                  className="mt-1.5 h-9 w-full rounded-lg border border-console-line-strong bg-[#0c0e12] px-3 font-console-mono text-console-ink outline-none focus:border-[var(--al-red)]/60"
                />
              </label>
            </AlertDialog.Body>
            <AlertDialog.Footer className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onPress={close}>Cancel</Button>
              <Button variant="danger" size="sm" isDisabled={typed !== activeProject?.name || running} onPress={run}>
                {running ? "Revoking…" : "Revoke everything"}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
}
