"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@heroui/react";
import { Check, Copy, KeyRound, ShieldAlert } from "lucide-react";
import type { EnvironmentName, LeaseScope } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import type { DatabaseTargetSummary } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { sectionHref } from "../sections";
import { ConsoleSelect, EnvDot, Segmented } from "../ui";
import { ENV_LABEL, formatLength } from "./lease-model";

const LENGTHS = [300, 1800, 3600, 4 * 3600];
type Kind = "db" | "bundle";
type Choice = { kind: "scope"; scope: LeaseScope } | { kind: "role"; role: string; access: LeaseScope };
type Issued = { title: string; value: string; secondary?: { label: string; value: string } };

/** Databases a lease can be issued against in the selected environment. */
export const eligibleTargets = (targets: DatabaseTargetSummary[] | undefined, env: string) =>
  (targets ?? []).filter((t) => !t.isSandbox && !t.disconnectRequestedAt && t.environmentName === env);

export function IssueLeaseDialog({ open, onClose, initialTargetId }: { open: boolean; onClose: () => void; initialTargetId?: string }) {
  const { activeProject, activeOrg, env: consoleEnv, notify, copyText } = useConsole();
  const queryClient = useQueryClient();
  const [env, setEnv] = useState<EnvironmentName>(consoleEnv);
  const targets = useMemo(() => eligibleTargets(activeProject?.databaseTargets, env), [activeProject, env]);
  const [kind, setKind] = useState<Kind>("db");
  const [targetId, setTargetId] = useState("");
  const [choice, setChoice] = useState<Choice>({ kind: "scope", scope: "READ_ONLY" });
  const [length, setLength] = useState(1800);
  const [heartbeat, setHeartbeat] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);

  // Opening for a specific database starts in that database's environment.
  useEffect(() => {
    if (!open) return;
    setIssued(null);
    const initial = activeProject?.databaseTargets?.find((t) => t.id === initialTargetId);
    setEnv(initial?.environmentName ?? consoleEnv);
  }, [open, initialTargetId, activeProject, consoleEnv]);

  useEffect(() => {
    if (!open) return;
    setTargetId(targets.find((t) => t.id === initialTargetId)?.id ?? targets[0]?.id ?? "");
    setChoice({ kind: "scope", scope: "READ_ONLY" });
  }, [open, initialTargetId, targets]);

  const target = targets.find((t) => t.id === targetId);
  const envMax = activeProject?.environments.find((e) => e.name === env)?.maxLeaseTtlSeconds ?? Infinity;
  const maxLength = Math.min(target?.maxLeaseTtlSeconds ?? Infinity, envMax, activeOrg?.quotas.maxLeaseTtlSeconds ?? Infinity);
  const role = activeOrg?.role;
  const access: LeaseScope = choice.kind === "scope" ? choice.scope : choice.access;
  const blocked =
    access === "READ_WRITE" && role === "READER" ? "Readers can only get read-only access."
      : access === "READ_WRITE" && role === "DEVELOPER" && env === "prod" ? "Write access to production needs an approved access request."
        : null;

  useEffect(() => {
    if (length > maxLength) setLength([...LENGTHS].reverse().find((l) => l <= maxLength) ?? LENGTHS[0]!);
  }, [maxLength, length]);

  const close = () => { onClose(); setIssued(null); setHeartbeat(false); setKind("db"); };

  const submit = async () => {
    if (!activeProject) return;
    setBusy(true);
    try {
      if (kind === "db") {
        if (!target || blocked) return;
        const res = await apiFetch<{ lease: { id: string }; credentials: { connectionUrl: string; username: string; ttlSeconds: number; cappedByPolicy: boolean } }>("/api/leases", {
          method: "POST",
          body: JSON.stringify({
            projectId: activeProject.id, environment: env, type: "POSTGRES_DYNAMIC",
            databaseTargetId: target.id, ttlSeconds: length,
            ...(choice.kind === "scope" ? { scope: choice.scope } : { grantRole: choice.role }),
            ...(heartbeat && { heartbeatIntervalSeconds: 60 }),
          }),
        });
        setIssued({
          title: `${res.credentials.username} on ${target.name}`,
          value: res.credentials.connectionUrl,
          secondary: { label: "psql", value: `psql "${res.credentials.connectionUrl}"` },
        });
        notify("ok", res.credentials.cappedByPolicy ? `Lease issued for ${formatLength(res.credentials.ttlSeconds)}, the most this database allows.` : "Lease issued.");
      } else {
        const res = await apiFetch<{ bundle: Record<string, string> }>("/api/leases/env-bundle", {
          method: "POST",
          body: JSON.stringify({ projectId: activeProject.id, environment: env, ttlSeconds: length, interpolate: true, includePersonalOverrides: true }),
        });
        const lines = Object.entries(res.bundle).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join("\n");
        setIssued({ title: `${ENV_LABEL[env]} environment bundle`, value: lines || "# No secrets in this environment yet" });
        notify("ok", "Environment bundle issued.");
      }
      await queryClient.invalidateQueries({ queryKey: ["leases", activeProject.id] });
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const choices: Array<{ id: string; choice: Choice; title: React.ReactNode; text: string }> = [
    { id: "scope:READ_ONLY", choice: { kind: "scope", scope: "READ_ONLY" }, title: "Read only", text: `SELECT on every table in schema ${target?.defaultSchema ?? "public"}` },
    { id: "scope:READ_WRITE", choice: { kind: "scope", scope: "READ_WRITE" }, title: "Read & write", text: `SELECT, INSERT, UPDATE and DELETE in schema ${target?.defaultSchema ?? "public"}` },
    ...(target?.roles ?? []).map((r) => ({
      id: `role:${r.roleName}`,
      choice: { kind: "role", role: r.roleName, access: r.access } as Choice,
      title: <span className="font-console-mono text-xs">{r.roleName}</span>,
      text: r.description || `Existing role · ${r.access === "READ_WRITE" ? "read & write" : "read only"}`,
    })),
  ];
  const choiceId = choice.kind === "scope" ? `scope:${choice.scope}` : `role:${choice.role}`;

  return (
    <Modal isOpen={open} onOpenChange={(o) => !o && close()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="md">
          <Modal.Dialog aria-label="Issue a lease" className="font-console">
            {issued ? (
              <Shown issued={issued} onCopy={copyText} onDone={close} />
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
                <Modal.Header className="flex flex-col items-start gap-1">
                  <Modal.Heading className="text-[15px] font-semibold">Issue a lease</Modal.Heading>
                  <p className="text-[13px] text-console-ink-3">Temporary access in {activeProject?.name} that ends on its own.</p>
                </Modal.Header>
                <Modal.Body className="space-y-5 py-4 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <Segmented label="What to issue" value={kind} onChange={setKind} options={[{ id: "db", label: "Database login" }, { id: "bundle", label: "Environment bundle" }]} />
                    <Segmented label="Environment" value={env} onChange={setEnv}
                      options={(["prod", "staging", "dev"] as EnvironmentName[]).map((e) => ({ id: e, label: <><EnvDot env={e} />{e === "prod" ? "Prod" : e === "staging" ? "Staging" : "Dev"}</> }))} />
                  </div>

                  {kind === "db" ? (
                    targets.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-console-line-strong px-4 py-6 text-center text-console-ink-3">
                        No database is registered in {ENV_LABEL[env]} yet.
                      </p>
                    ) : (
                      <>
                        <ConsoleSelect label="Database" value={targetId} onChange={(v) => { setTargetId(v); setChoice({ kind: "scope", scope: "READ_ONLY" }); }}
                          options={targets.map((t) => ({ id: t.id, textValue: t.name, label: <span className="font-console-mono text-xs">{t.name}</span>, hint: `schema ${t.defaultSchema} · up to ${formatLength(t.maxLeaseTtlSeconds)}` }))} />
                        <div role="radiogroup" aria-label="Access" className="space-y-1.5">
                          <div className="text-console-ink-2">Access</div>
                          {choices.map((c) => {
                            const on = c.id === choiceId;
                            return (
                              <button key={c.id} type="button" role="radio" aria-checked={on} onClick={() => setChoice(c.choice)}
                                className={`flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${on ? "border-[var(--al-accent)]/60 bg-[var(--al-accent)]/[0.06]" : "border-console-line-strong hover:border-[#363b46]"}`}>
                                <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border ${on ? "border-[var(--al-accent)] bg-[var(--al-accent)]" : "border-console-line-strong"}`} aria-hidden>
                                  {on && <Check className="h-2.5 w-2.5 text-white" strokeWidth={3} />}
                                </span>
                                <span className="min-w-0">
                                  <span className="block font-medium text-console-ink">{c.title}</span>
                                  <span className="block text-xs text-console-ink-3">{c.text}</span>
                                </span>
                              </button>
                            );
                          })}
                          {blocked && (
                            <p className="flex items-start gap-2 pt-1 text-xs text-brand-amber">
                              <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
                              <span>{blocked} {role === "DEVELOPER" && <Link href={sectionHref("jit")} onClick={close} className="underline">Request access</Link>}</span>
                            </p>
                          )}
                        </div>
                      </>
                    )
                  ) : (
                    <p className="text-console-ink-3">Every secret in {ENV_LABEL[env]}, with references resolved and your personal overrides applied. It is shown once and ends with the lease.</p>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between">
                      <span className="text-console-ink-2">Length</span>
                      {kind === "db" && Number.isFinite(maxLength) && <span className="text-xs text-console-ink-3">Up to {formatLength(maxLength)} here</span>}
                    </div>
                    <Segmented label="Length" value={String(length)} onChange={(v) => setLength(Number(v))}
                      options={LENGTHS.map((l) => ({ id: String(l), label: formatLength(l), disabled: kind === "db" && l > maxLength }))} />
                  </div>

                  {kind === "db" && targets.length > 0 && (
                    <label className="flex cursor-pointer items-start gap-3">
                      <input type="checkbox" checked={heartbeat} onChange={(e) => setHeartbeat(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--al-accent)]" />
                      <span>
                        <span className="block text-console-ink">End early if the client goes quiet</span>
                        <span className="block text-xs text-console-ink-3">The client sends a heartbeat every minute. After three missed beats the login is revoked.</span>
                      </span>
                    </label>
                  )}
                </Modal.Body>
                <Modal.Footer className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onPress={close}>Cancel</Button>
                  <Button type="submit" variant="primary" size="sm" isDisabled={busy || (kind === "db" && (!target || !!blocked))}>
                    <KeyRound className="h-3.5 w-3.5" />{busy ? "Issuing…" : "Issue lease"}
                  </Button>
                </Modal.Footer>
              </form>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

function Shown({ issued, onCopy, onDone }: { issued: Issued; onCopy: (v: string, label?: string) => void; onDone: () => void }) {
  return (
    <>
      <Modal.Header className="flex flex-col items-start gap-1">
        <Modal.Heading className="flex items-center gap-2 text-[15px] font-semibold">
          <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--al-green)]/15 text-[var(--al-green)]"><Check className="h-3 w-3" strokeWidth={3} /></span>
          Lease issued
        </Modal.Heading>
        <p className="text-[13px] text-console-ink-3">{issued.title}. Copy it now: it is shown once and stops working when the lease ends.</p>
      </Modal.Header>
      <Modal.Body className="space-y-3 py-4 text-[13px]">
        {[{ label: "Connection", value: issued.value }, ...(issued.secondary ? [issued.secondary] : [])].map((row) => (
          <div key={row.label}>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-console-ink-2">{row.label}</span>
              <button type="button" onClick={() => onCopy(row.value, row.label)} className="flex items-center gap-1.5 text-xs text-[var(--al-accent)] hover:underline">
                <Copy className="h-3 w-3" aria-hidden />Copy
              </button>
            </div>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-console-line-strong bg-black/30 px-3 py-2.5 font-console-mono text-xs text-console-ink">{row.value}</pre>
          </div>
        ))}
      </Modal.Body>
      <Modal.Footer className="flex justify-end">
        <Button variant="primary" size="sm" onPress={onDone}>Done</Button>
      </Modal.Footer>
    </>
  );
}
