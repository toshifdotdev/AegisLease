"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Button, Modal } from "@heroui/react";
import { Check, CircleDashed, FileCheck2, Play, ShieldCheck, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import type { DatabaseTargetSummary, DrillSettings, RevocationDrillRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { PlanNotice } from "../plan-notice";
import { EnvDot, Segmented, Tag } from "../ui";
import { ENV_LABEL, timeAgo } from "./lease-model";
import { ReceiptDialog } from "./receipt-dialog";

type Step = NonNullable<RevocationDrillRecord["failedStep"]>;
const STEPS: Array<{ id: Step; label: string; hint: string }> = [
  { id: "issue", label: "Create a test login", hint: "Read-only, ends by itself within 2 minutes" },
  { id: "connect", label: "Connect with it", hint: "The session stays open through the revoke" },
  { id: "revoke", label: "Revoke it", hint: "The same path every real lease takes" },
  { id: "session_survived", label: "The open session was cut off", hint: "Its next query must fail" },
  { id: "login_survived", label: "The login no longer works", hint: "A fresh connection must be refused" },
];
const INTERVALS = [
  { id: "6", label: "6 h" }, { id: "12", label: "12 h" }, { id: "24", label: "Daily" }, { id: "72", label: "3 days" }, { id: "168", label: "Weekly" },
];

type StepState = "done" | "failed" | "running" | "waiting" | "skipped";

/** What each step shows for a finished drill, or while one runs. */
function stepStates(drill: RevocationDrillRecord | null, runningAt: number | null): StepState[] {
  if (runningAt !== null) return STEPS.map((_, i) => (i < runningAt ? "done" : i === runningAt ? "running" : "waiting"));
  if (!drill) return STEPS.map(() => "waiting");
  const failedAt = drill.failedStep ? STEPS.findIndex((s) => s.id === drill.failedStep) : -1;
  return STEPS.map((_, i) => (failedAt < 0 ? "done" : i < failedAt ? "done" : i === failedAt ? "failed" : "skipped"));
}

/** "within a minute", "in 40 min", "in 5 h", "in 2 days". */
const untilText = (ms: number) => {
  const min = Math.round(ms / 60_000);
  if (min < 1) return "within a minute";
  if (min < 60) return `in ${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `in ${h} h` : `in ${Math.round(h / 24)} days`;
};

const seconds = (ms: number | null) => (ms === null ? "" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** Settings, a "run now" button with live steps, and recent results for one database's revocation drill. */
export function DrillDialog({ target, onClose }: { target: DatabaseTargetSummary | null; onClose: () => void }) {
  const { activeOrg, activeProject, canManage, notify, reloadProjects } = useConsole();
  const queryClient = useQueryClient();
  const scheduleIncluded = activeOrg?.quotas.allowScheduledDrills !== false;
  const path = target && activeProject ? `/api/projects/${activeProject.id}/db-targets/${target.id}` : null;
  const data = useQuery({
    queryKey: ["drills", target?.id],
    enabled: Boolean(path),
    queryFn: () => apiFetch<{ settings: DrillSettings; drills: RevocationDrillRecord[] }>(`${path}/drills`),
  });
  const [enabled, setEnabled] = useState(false);
  const [interval, setInterval] = useState("24");
  const [blocks, setBlocks] = useState(false);
  const [saving, setSaving] = useState(false);
  const [runningAt, setRunningAt] = useState<number | null>(null);
  const [justRan, setJustRan] = useState<RevocationDrillRecord | null>(null);
  const [receiptFor, setReceiptFor] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const s = data.data?.settings;
  useEffect(() => {
    if (!s) return;
    setEnabled(s.enabled); setInterval(String(s.intervalHours)); setBlocks(s.blocksLeases);
  }, [s]);
  useEffect(() => { if (!target) { setJustRan(null); setRunningAt(null); } }, [target]);
  useEffect(() => () => window.clearInterval(timer.current), []);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["drills", target?.id] }),
      queryClient.invalidateQueries({ queryKey: ["inbox"] }),
      queryClient.invalidateQueries({ queryKey: ["leases"] }),
      reloadProjects(),
    ]);
  };

  const run = async () => {
    if (!path) return;
    setJustRan(null);
    // The API answers when the drill is done; walk the steps meanwhile so the wait reads as progress.
    setRunningAt(0);
    timer.current = window.setInterval(() => setRunningAt((i) => (i === null ? null : Math.min(STEPS.length - 1, i + 1))), 650);
    try {
      const drill = await apiFetch<RevocationDrillRecord>(`${path}/drills`, { method: "POST", body: "{}" });
      setJustRan(drill);
      notify(drill.ok ? "ok" : "err", drill.ok ? `Drill passed on ${target?.name}: revoking access works there.` : `Drill failed on ${target?.name}. See what went wrong below.`);
      await refresh();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      window.clearInterval(timer.current);
      setRunningAt(null);
    }
  };

  const save = async () => {
    if (!path) return;
    setSaving(true);
    try {
      await apiFetch(`${path}/drill-settings`, { method: "PUT", body: JSON.stringify({ enabled, intervalHours: Number(interval), blocksLeases: blocks }) });
      notify("ok", enabled ? `Drills on ${target?.name} run ${INTERVALS.find((i) => i.id === interval)?.label.toLowerCase()}.` : `Scheduled drills on ${target?.name} are off.`);
      await refresh();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const latest = justRan ?? data.data?.drills[0] ?? null;
  const states = stepStates(latest, runningAt);
  const dirty = s && (s.enabled !== enabled || String(s.intervalHours) !== interval || s.blocksLeases !== blocks);
  const now = Date.now();

  return (
    <>
      <Modal isOpen={Boolean(target)} onOpenChange={(o) => !o && runningAt === null && onClose()}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="lg" scroll="inside">
            <Modal.Dialog aria-label="Revocation drill" className="font-console">
              <Modal.Header className="flex flex-col items-start gap-1">
                <Modal.Heading className="flex items-center gap-2.5 text-[15px] font-semibold">
                  <span className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--al-accent)]/12 text-[var(--al-accent)]"><ShieldCheck className="h-4 w-4" /></span>
                  Revocation drill
                  {target?.environmentName && <span className="flex items-center gap-1.5 text-[13px] font-normal text-console-ink-3"><EnvDot env={target.environmentName} />{target.name}</span>}
                </Modal.Heading>
                <p className="text-[13px] text-console-ink-3">
                  Proves that revoking access really works on this database, before an incident needs it. It takes a few seconds and leaves nothing behind.
                </p>
              </Modal.Header>
              <Modal.Body className="space-y-5 py-4 text-[13px]">
                {data.isLoading ? (
                  <div className="space-y-2" role="status" aria-label="Loading drills">{[0, 1, 2].map((i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-white/[0.03]" />)}</div>
                ) : data.isError || !s ? (
                  <p role="alert" className="rounded-lg border border-console-line px-3 py-6 text-center text-console-ink-2">{(data.error as Error | null)?.message ?? "Drills could not be loaded."}</p>
                ) : (
                  <>
                    <section aria-label="Steps" className="console-card overflow-hidden">
                      <ol className="divide-y divide-console-line">
                        {STEPS.map((step, i) => (
                          <li key={step.id} className={`flex items-center gap-3 px-4 py-2.5 transition-opacity ${states[i] === "skipped" || states[i] === "waiting" ? "opacity-55" : ""}`}>
                            <StepIcon state={states[i]!} index={i} />
                            <span className="min-w-0 flex-1">
                              <span className="block text-console-ink">{step.label}</span>
                              <span className="block text-xs text-console-ink-3">{step.hint}</span>
                            </span>
                          </li>
                        ))}
                      </ol>
                      {latest && runningAt === null && (
                        <div key={latest.id} className={`console-rise-in border-t px-4 py-3 ${latest.ok ? "border-[var(--al-green)]/20 bg-[var(--al-green)]/[0.04]" : "border-[var(--al-red)]/25 bg-[var(--al-red)]/[0.05]"}`} role="status">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            {latest.ok ? <Tag tone="ok" dot>Passed</Tag> : <Tag tone="danger" dot>Failed</Tag>}
                            <span className="text-xs text-console-ink-3">
                              {timeAgo(latest.finishedAt ?? latest.startedAt, now) || "just now"} · {latest.trigger === "schedule" ? "scheduled" : `run by ${latest.requestedBy}`}
                              {latest.durationMs !== null && ` · ${seconds(latest.durationMs)}`}
                              {latest.ok && latest.sessionsEnded !== null && ` · ${latest.sessionsEnded} ${latest.sessionsEnded === 1 ? "session" : "sessions"} ended`}
                            </span>
                            {latest.receiptId && latest.leaseId && (
                              <button type="button" onClick={() => setReceiptFor(latest.leaseId)} className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-console-ink-2 hover:text-console-ink">
                                <FileCheck2 className="h-3.5 w-3.5 text-[var(--al-green)]" aria-hidden />Receipt
                              </button>
                            )}
                          </div>
                          {latest.error && <p className="mt-2 text-console-ink-2">{latest.error}</p>}
                        </div>
                      )}
                    </section>

                    {canManage && (
                      <section aria-labelledby="drill-schedule" className="space-y-3">
                        <h3 id="drill-schedule" className="text-[13px] font-semibold">Schedule</h3>
                        {!scheduleIncluded && (
                          <PlanNotice tier="SHIELD" className="">
                            Scheduled drills come with the Shield plan and above.{" "}
                            <span className="text-console-ink-2">{s.enabled ? "This schedule is saved but doesn't run on your plan." : "You can run a drill now on any plan."}</span>
                          </PlanNotice>
                        )}
                        <label className={`flex items-start gap-2.5 ${scheduleIncluded || enabled ? "cursor-pointer" : "opacity-55"}`}>
                          <input type="checkbox" checked={enabled} disabled={!scheduleIncluded && !enabled} onChange={(e) => setEnabled(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--al-accent)]" />
                          <span>
                            Run automatically
                            <span className="block text-xs text-console-ink-3">
                              Each drill adds and removes a short-lived read-only login{target?.environmentName ? ` on ${ENV_LABEL[target.environmentName].toLowerCase()}` : ""}. Most teams start with staging and development.
                            </span>
                          </span>
                        </label>
                        <div className={`flex flex-wrap items-center gap-3 pl-[26px] transition-opacity ${enabled ? "" : "pointer-events-none opacity-40"}`} aria-disabled={!enabled}>
                          <Segmented label="How often" size="sm" value={interval} onChange={setInterval} options={INTERVALS} />
                          {/* From the interval picked here, so the label follows the choice before it's saved. */}
                          {enabled && (() => {
                            const next = s.lastRunAt ? Date.parse(s.lastRunAt) + Number(interval) * 3_600_000 : now;
                            const unsaved = !s.enabled || String(s.intervalHours) !== interval;
                            return <span className="text-xs text-console-ink-3">Next run {untilText(next - now)}{unsaved ? " once saved" : ""}</span>;
                          })()}
                        </div>
                        <label className={`flex cursor-pointer items-start gap-2.5 pl-[26px] transition-opacity ${enabled ? "" : "pointer-events-none opacity-40"}`}>
                          <input type="checkbox" checked={blocks} disabled={!enabled} onChange={(e) => setBlocks(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--al-accent)]" />
                          <span>
                            Pause new leases while the last drill failed
                            <span className="block text-xs text-console-ink-3">Nobody gets access that might not be revocable. Leases already running aren&apos;t touched.</span>
                          </span>
                        </label>
                      </section>
                    )}

                    {(data.data?.drills.length ?? 0) > 1 && (
                      <section aria-labelledby="drill-history">
                        <h3 id="drill-history" className="mb-2 text-[13px] font-semibold">Earlier runs</h3>
                        <ul className="space-y-1">
                          {data.data!.drills.slice(justRan ? 0 : 1, 8).filter((d) => d.id !== justRan?.id).map((d) => (
                            <li key={d.id} className="flex items-center gap-3 text-xs">
                              <i aria-hidden className={`h-1.5 w-1.5 rounded-full ${d.ok ? "bg-[var(--al-green)]" : "bg-[var(--al-red)]"}`} />
                              <span className="w-16 text-console-ink-2">{d.ok ? "Passed" : "Failed"}</span>
                              <span className="flex-1 truncate text-console-ink-3">{timeAgo(d.finishedAt ?? d.startedAt, now)} · {d.trigger === "schedule" ? "scheduled" : d.requestedBy}{d.failedStep ? ` · at "${STEPS.find((x) => x.id === d.failedStep)?.label.toLowerCase()}"` : ""}</span>
                              <span className="tabular-nums text-console-ink-3">{seconds(d.durationMs)}</span>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}
                  </>
                )}
              </Modal.Body>
              <Modal.Footer className="flex items-center justify-end gap-2">
                {canManage && dirty && <Button variant="secondary" size="sm" isDisabled={saving || runningAt !== null} onPress={() => void save()}>{saving ? "Saving…" : "Save schedule"}</Button>}
                <Button variant="ghost" size="sm" isDisabled={runningAt !== null} onPress={onClose}>Close</Button>
                {canManage && (
                  <Button variant="primary" size="sm" isDisabled={runningAt !== null || !s || s.running} onPress={() => void run()}>
                    <Play className="h-3.5 w-3.5" aria-hidden />{runningAt !== null ? "Running…" : "Run drill now"}
                  </Button>
                )}
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
      <ReceiptDialog leaseId={receiptFor} onClose={() => setReceiptFor(null)} />
    </>
  );
}

function StepIcon({ state, index }: { state: StepState; index: number }) {
  const ring = "grid h-6 w-6 shrink-0 place-items-center rounded-full";
  if (state === "running") {
    return <span className={`${ring} border-2 border-white/10 border-t-[var(--al-accent)] animate-spin`} aria-label="Running" />;
  }
  if (state === "done") {
    return (
      <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 520, damping: 26, delay: index * 0.06 }}
        className={`${ring} bg-[var(--al-green)]/15 text-[var(--al-green)]`} aria-label="Done">
        <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
      </motion.span>
    );
  }
  if (state === "failed") {
    return (
      <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 520, damping: 22, delay: index * 0.06 }}
        className={`${ring} bg-[var(--al-red)]/15 text-[var(--al-red)]`} aria-label="Failed">
        <X className="h-3.5 w-3.5" strokeWidth={2.6} />
      </motion.span>
    );
  }
  return <span className={`${ring} text-console-ink-3`} aria-label={state === "skipped" ? "Not reached" : "Waiting"}><CircleDashed className="h-4 w-4" /></span>;
}
