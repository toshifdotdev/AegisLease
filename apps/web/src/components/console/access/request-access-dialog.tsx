"use client";

import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@heroui/react";
import { Check, Send } from "lucide-react";
import type { EnvironmentName, LeaseScope } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import { useConsole } from "../console-context";
import { eligibleTargets } from "../leases/issue-lease-dialog";
import { ENV_LABEL, formatLength } from "../leases/lease-model";
import { ConsoleSelect, EnvDot, Segmented } from "../ui";

const LENGTHS = [900, 1800, 3600, 4 * 3600];
const ENVS: EnvironmentName[] = ["prod", "staging", "dev"];
type Kind = "POSTGRES_DYNAMIC" | "STATIC_ENV_BUNDLE";

/**
 * Ask an admin for temporary access. On approval the lease is created for you
 * and the credential waits in your Inbox, to be collected once.
 */
export function RequestAccessDialog() {
  const { overlay, setOverlay, requestDraft, activeProject, env: consoleEnv, notify } = useConsole();
  const queryClient = useQueryClient();
  const open = overlay === "request" && Boolean(activeProject);
  const [kind, setKind] = useState<Kind>("POSTGRES_DYNAMIC");
  const [env, setEnv] = useState<EnvironmentName>(consoleEnv);
  const [targetId, setTargetId] = useState("");
  const [scope, setScope] = useState<LeaseScope>("READ_ONLY");
  const [length, setLength] = useState(1800);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const targets = useMemo(() => eligibleTargets(activeProject?.databaseTargets, env), [activeProject, env]);

  useEffect(() => {
    if (!open) return;
    setKind(requestDraft.leaseType ?? "POSTGRES_DYNAMIC");
    setEnv(requestDraft.environment ?? consoleEnv);
    setTargetId(requestDraft.databaseTargetId ?? "");
    setScope(requestDraft.scope ?? "READ_ONLY");
    setLength(requestDraft.ttlSeconds ?? 1800);
    setReason(requestDraft.reason ?? "");
  }, [open, requestDraft, consoleEnv]);

  // The chosen database if it belongs to the environment, otherwise its first database.
  const target = targets.find((t) => t.id === targetId) ?? targets[0];

  const close = () => setOverlay(null);
  const lengths = LENGTHS.includes(length) ? LENGTHS : [...LENGTHS, length].sort((a, b) => a - b);
  const valid = reason.trim().length >= 5 && (kind === "STATIC_ENV_BUNDLE" || !!target);

  const submit = async () => {
    if (!activeProject || !valid) return;
    setBusy(true);
    try {
      await apiFetch("/api/access-requests", {
        method: "POST",
        body: JSON.stringify({
          projectId: activeProject.id, environment: env, leaseType: kind, scope, requestedTtlSeconds: length,
          reason: reason.trim(), ...(kind === "POSTGRES_DYNAMIC" && target && { databaseTargetId: target.id }),
        }),
      });
      notify("ok", "Request sent. Admins see it in their Inbox, and you'll collect the credential there once it's approved.");
      await queryClient.invalidateQueries({ queryKey: ["inbox", activeProject.id] });
      await queryClient.invalidateQueries({ queryKey: ["access-requests", activeProject.id] });
      close();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={open} onOpenChange={(o) => !o && close()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="md">
          <Modal.Dialog aria-label="Request access" className="font-console">
            <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              <Modal.Header className="flex flex-col items-start gap-1">
                <Modal.Heading className="text-[15px] font-semibold">Request access</Modal.Heading>
                <p className="text-[13px] text-console-ink-3">An admin reviews it. When it's approved, the credential waits in your Inbox until you collect it.</p>
              </Modal.Header>
              <Modal.Body className="space-y-5 py-4 text-[13px]">
                <div className="flex flex-wrap items-center gap-2">
                  <Segmented label="What to request" value={kind} onChange={setKind}
                    options={[{ id: "POSTGRES_DYNAMIC", label: "Database login" }, { id: "STATIC_ENV_BUNDLE", label: "Environment bundle" }]} />
                  <Segmented label="Environment" value={env} onChange={setEnv}
                    options={ENVS.map((e) => ({ id: e, label: <><EnvDot env={e} />{e === "prod" ? "Prod" : e === "staging" ? "Staging" : "Dev"}</> }))} />
                </div>

                {kind === "POSTGRES_DYNAMIC" && (
                  targets.length ? (
                    <>
                      <ConsoleSelect label="Database" value={target?.id ?? ""} onChange={setTargetId}
                        options={targets.map((t) => ({ id: t.id, textValue: t.name, label: <span className="font-console-mono text-xs">{t.name}</span>, hint: `schema ${t.defaultSchema}` }))} />
                      <div role="radiogroup" aria-label="Access" className="grid gap-2 sm:grid-cols-2">
                        {([["READ_ONLY", "Read only", "SELECT only"], ["READ_WRITE", "Read & write", "SELECT, INSERT, UPDATE, DELETE"]] as const).map(([id, title, text]) => {
                          const on = scope === id;
                          return (
                            <button key={id} type="button" role="radio" aria-checked={on} onClick={() => setScope(id)}
                              className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${on ? "border-[var(--al-accent)]/60 bg-[var(--al-accent)]/[0.06]" : "border-console-line-strong hover:border-[#363b46]"}`}>
                              <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border ${on ? "border-[var(--al-accent)] bg-[var(--al-accent)]" : "border-console-line-strong"}`} aria-hidden>
                                {on && <Check className="h-2.5 w-2.5 text-white" strokeWidth={3} />}
                              </span>
                              <span><span className="block font-medium text-console-ink">{title}</span><span className="block text-xs text-console-ink-3">{text}</span></span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <p className="rounded-lg border border-dashed border-console-line-strong px-4 py-6 text-center text-console-ink-3">No database is registered in {ENV_LABEL[env]}.</p>
                  )
                )}

                <div className="space-y-1.5">
                  <div className="text-console-ink-2">For how long</div>
                  <Segmented label="Length" value={String(length)} onChange={(v) => setLength(Number(v))}
                    options={lengths.map((l) => ({ id: String(l), label: formatLength(l) }))} />
                </div>

                <label className="block">
                  <span className="text-console-ink-2">Why you need it</span>
                  <textarea required minLength={5} maxLength={500} rows={3} value={reason} onChange={(e) => setReason(e.target.value)}
                    placeholder="INC-2304: reconcile the failed payout batch"
                    className="mt-1.5 w-full resize-none rounded-lg border border-console-line-strong bg-console-field px-3 py-2 text-console-ink outline-none placeholder:text-console-ink-3 focus:border-[var(--al-accent)]" />
                  <span className="mt-1 block text-xs text-console-ink-3">Reviewers see this, and it's kept in the audit log.</span>
                </label>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onPress={close}>Cancel</Button>
                <Button type="submit" variant="primary" size="sm" isDisabled={busy || !valid}><Send className="h-3.5 w-3.5" />{busy ? "Sending…" : "Send request"}</Button>
              </Modal.Footer>
            </form>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
