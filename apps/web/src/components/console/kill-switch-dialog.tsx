"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertDialog, Button } from "@heroui/react";
import type { EnvironmentName } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import { KillSwitchMark } from "@/components/brand/kill-switch-mark";
import { useConsole } from "./console-context";
import { Holder } from "./ui";

const ENVS: Array<[EnvironmentName, string]> = [["prod", "Production"], ["staging", "Staging"], ["dev", "Development"]];

interface Preview {
  total: number;
  byEnvironment: Record<EnvironmentName, { database: number; bundle: number; proxy: number }>;
  holders: Array<{ holder: string; database: number; bundle: number; proxy: number; total: number }>;
  holderCount: number;
  canRun: boolean;
}

/**
 * Project-wide kill switch. A server dry run shows exactly what will be
 * revoked, by environment and by who holds it, and the project name must be
 * typed before it runs. Members who can't run it still see the preview.
 */
export function KillSwitchDialog() {
  const { overlay, setOverlay, activeProject, notify } = useConsole();
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState("");
  const [showAllHolders, setShowAllHolders] = useState(false);
  const [running, setRunning] = useState(false);
  const open = overlay === "kill" && Boolean(activeProject);
  const close = () => { setOverlay(null); setTyped(""); setShowAllHolders(false); };

  const preview = useQuery({
    queryKey: ["kill-preview", activeProject?.id],
    enabled: open,
    staleTime: 0,
    retry: false,
    refetchInterval: open ? 10_000 : false,
    queryFn: () => apiFetch<Preview>(`/api/projects/${activeProject!.id}/kill-switch/preview`),
  });
  const p = preview.data;

  const run = async () => {
    if (!activeProject || !p?.canRun || preview.isError || running || typed !== activeProject.name) return;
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
      await queryClient.invalidateQueries({ queryKey: ["kill-preview", activeProject.id] });
    } finally {
      setRunning(false);
    }
  };

  const holders = p?.holders.slice(0, showAllHolders ? p.holders.length : 5) ?? [];
  const more = p ? p.holderCount - holders.length : 0;

  return (
    <AlertDialog isOpen={open} onOpenChange={(o) => (o ? setOverlay("kill") : close())}>
      <AlertDialog.Backdrop variant="blur" isKeyboardDismissDisabled={false}>
        <AlertDialog.Container size="md">
          <AlertDialog.Dialog aria-label="Run kill switch" className="font-console">
            <AlertDialog.Header className="flex flex-col items-start gap-3">
              <span className="group grid h-11 w-11 place-items-center rounded-xl bg-[var(--al-red)]/10 text-[var(--al-red)]">
                <KillSwitchMark className="h-7 w-7" shards />
              </span>
              <AlertDialog.Heading className="text-[15px] font-semibold">Run kill switch on {activeProject?.name}?</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body className="overflow-y-auto space-y-4 text-[13px] text-console-ink-2">
              <p>This revokes grants across the project and requests cleanup for database logins and their sessions. Unreachable databases may leave cleanup pending.</p>
              <div className="rounded-lg border border-console-line-strong bg-black/20 px-3 py-2">
                <div className="mb-1 text-xs text-console-ink-3">
                  {preview.isLoading ? "Counting live grants…" : preview.isError ? <>The preview could not be loaded. <button type="button" onClick={() => void preview.refetch()} className="text-[var(--al-accent)] underline">Try again</button></>
                    : `What will be revoked · ${p?.total ?? 0} in total`}
                </div>
                {p && <table aria-label="Grants by environment" className="w-full text-left text-xs tabular-nums">
                  <thead className="text-console-ink-3"><tr>
                    <th scope="col" className="py-1.5 font-medium">Environment</th>
                    <th scope="col" className="px-1 text-right font-medium">DB logins</th>
                    <th scope="col" className="px-1 text-right font-medium">Bundles</th>
                    <th scope="col" className="px-1 text-right font-medium">Proxy tokens</th>
                  </tr></thead>
                  <tbody>{ENVS.map(([env, label]) => (
                    <tr key={env} className="border-t border-console-line">
                      <th scope="row" className="py-1.5 font-medium">
                        <i aria-hidden className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full" style={{ background: `var(--al-env-${env})` }} />{label}
                      </th>
                      <td className="px-1 text-right">{p.byEnvironment[env]?.database ?? 0}</td>
                      <td className="px-1 text-right">{p.byEnvironment[env]?.bundle ?? 0}</td>
                      <td className="px-1 text-right">{p.byEnvironment[env]?.proxy ?? 0}</td>
                    </tr>
                  ))}</tbody>
                </table>}
              </div>
              {p && p.holders.length > 0 && (
                <div>
                  <div className="mb-1.5 text-xs text-console-ink-3">Who loses access</div>
                  <ul id="kill-switch-holders" className="space-y-1.5" aria-label="Who loses access">
                    {holders.map((h) => (
                      <li key={h.holder} className="flex items-center justify-between gap-3">
                        <Holder issuedTo={h.holder} />
                        <span className="shrink-0 text-xs tabular-nums text-console-ink-3">{h.total} grant{h.total === 1 ? "" : "s"}</span>
                      </li>
                    ))}
                  </ul>
                  {more > 0 && <p className="mt-1.5 text-xs text-console-ink-3">and {more} more</p>}
                  {p.holders.length > 5 && <button type="button" aria-expanded={showAllHolders} aria-controls="kill-switch-holders"
                    onClick={() => setShowAllHolders(!showAllHolders)}
                    className="mt-1 text-xs text-[var(--al-accent)] underline">
                    {showAllHolders ? "Show fewer holders" : "Show more affected holders"}
                  </button>}
                </div>
              )}
              {p && !p.canRun ? (
                <p className="rounded-lg border border-console-line-strong px-3 py-2 text-console-ink-2">Only workspace admins and owners can run the kill switch. Ask one, or open an incident.</p>
              ) : (
                <label className="block">
                  <span>Type <b className="font-console-mono font-medium text-console-ink">{activeProject?.name}</b> to confirm</span>
                  <input
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    aria-label="Project name"
                    className="mt-1.5 h-9 w-full rounded-lg border border-console-line-strong bg-console-field px-3 font-console-mono text-console-ink outline-none focus:border-[var(--al-red)]/60"
                  />
                </label>
              )}
            </AlertDialog.Body>
            <AlertDialog.Footer className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onPress={close}>Cancel</Button>
              <Button variant="danger" size="sm" isDisabled={typed !== activeProject?.name || running || !p?.canRun || preview.isError} onPress={run}>
                {running ? "Revoking…" : "Revoke everything"}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
}
