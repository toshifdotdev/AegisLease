"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@heroui/react";
import { Check, Copy, TriangleAlert } from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import { useConsole } from "../console-context";
import { ENV_LABEL } from "../leases/lease-model";
import { useSecrets, useSecretsRefresh } from "../secrets/use-secrets";
import { EnvDot, fieldClass, Segmented } from "../ui";

/** Names that look like something worth stealing. The value is a URL, so they end in _URL. */
const SUGGESTIONS = ["BILLING_ADMIN_API_URL", "AWS_INTERNAL_METADATA_URL", "LEGACY_PAYMENTS_WEBHOOK_URL", "BACKUP_DB_ADMIN_URL"];
const KEY = /^[A-Z][A-Z0-9_]{2,127}$/;
const toKey = (s: string) => s.toUpperCase().replace(/[\s.-]+/g, "_").replace(/[^A-Z0-9_]/g, "");

interface Planted { keyName: string; environment: EnvironmentName; canaryUrl: string; autoKillSwitch: boolean }

export function PlantCanaryDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeProject, notify, copyText } = useConsole();
  const queryClient = useQueryClient();
  const refreshSecrets = useSecretsRefresh();
  const [env, setEnv] = useState<EnvironmentName>("prod");
  const [key, setKey] = useState("");
  const [kill, setKill] = useState(false);
  const [busy, setBusy] = useState(false);
  const [planted, setPlanted] = useState<Planted | null>(null);
  const secrets = useSecrets(env);
  const preview = useQuery({
    queryKey: ["kill-preview", activeProject?.id],
    enabled: open && kill && Boolean(activeProject),
    queryFn: () => apiFetch<{ total: number; holderCount: number }>(`/api/projects/${activeProject!.id}/kill-switch/preview`),
  });

  useEffect(() => {
    if (!open) return;
    setEnv("prod"); setKey(""); setKill(false); setPlanted(null);
  }, [open]);

  const taken = new Set((secrets.data ?? []).map((s) => s.key));
  const clash = taken.has(key);
  const suggestions = SUGGESTIONS.filter((s) => !taken.has(s)).slice(0, 3);
  const valid = KEY.test(key) && !clash;

  const submit = async () => {
    if (!activeProject || !valid) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ keyName: string; environment: EnvironmentName; canaryUrl: string; autoKillSwitch: boolean }>("/api/canaries", {
        method: "POST",
        body: JSON.stringify({ projectId: activeProject.id, environment: env, keyName: key, autoKillSwitch: kill }),
      });
      setPlanted(r);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["canaries", activeProject.id] }), refreshSecrets()]);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={open} onOpenChange={(o) => !o && onClose()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="md">
          <Modal.Dialog aria-label={planted ? "Canary planted" : "Plant a canary"} className="font-console">
            {planted ? (
              <>
                <Modal.Header className="flex flex-col items-start gap-1">
                  <Modal.Heading className="flex items-center gap-2 text-[15px] font-semibold">
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--al-green)]/15 text-[var(--al-green)]"><Check className="h-3 w-3" strokeWidth={3} /></span>
                    Canary planted
                  </Modal.Heading>
                  <p className="text-[13px] text-console-ink-3">
                    <span className="font-console-mono text-console-ink-2">{planted.keyName}</span> is now a secret in {ENV_LABEL[planted.environment]}, so it ships with every bundle, CLI run and export from there. Nothing of yours should ever call it.
                  </p>
                </Modal.Header>
                <Modal.Body className="space-y-3 py-4 text-[13px]">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-console-ink-2">Its value</span>
                      <button type="button" onClick={() => copyText(planted.canaryUrl, "Canary URL")} className="flex items-center gap-1.5 text-xs text-[var(--al-accent)] hover:underline">
                        <Copy className="h-3 w-3" aria-hidden />Copy
                      </button>
                    </div>
                    <pre className="whitespace-pre-wrap break-all rounded-lg border border-console-line-strong bg-black/30 px-3 py-2.5 font-console-mono text-xs text-console-ink">{planted.canaryUrl}</pre>
                  </div>
                  <p className="flex gap-2 rounded-lg bg-brand-amber/[0.07] px-3 py-2 text-xs text-console-ink-2">
                    <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-brand-amber" aria-hidden />
                    <span>Requesting this URL yourself counts as a real trip{planted.autoKillSwitch ? " and runs the kill switch, ending every live lease in the project" : ""}. To try it out, plant a test canary in Development without the kill switch.</span>
                  </p>
                </Modal.Body>
                <Modal.Footer className="flex justify-end">
                  <Button variant="primary" size="sm" onPress={onClose}>Done</Button>
                </Modal.Footer>
              </>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
                <Modal.Header className="flex flex-col items-start gap-1">
                  <Modal.Heading className="text-[15px] font-semibold">Plant a canary</Modal.Heading>
                  <p className="text-[13px] text-console-ink-3">
                    AegisLease adds a secret whose value is a trap URL. If anyone calls it, you get an Inbox alert and signed webhooks with their address, and they get a plain “access denied” back.
                  </p>
                </Modal.Header>
                <Modal.Body className="space-y-5 py-4 text-[13px]">
                  <div className="space-y-1.5">
                    <div className="text-console-ink-2">Environment</div>
                    <Segmented label="Environment" value={env} onChange={setEnv}
                      options={(["prod", "staging", "dev"] as EnvironmentName[]).map((e) => ({ id: e, label: <><EnvDot env={e} />{ENV_LABEL[e]}</> }))} />
                  </div>
                  <label className="block">Key name
                    <input autoFocus required value={key} onChange={(e) => setKey(toKey(e.target.value))} placeholder={suggestions[0] ?? "BILLING_ADMIN_API_URL"} spellCheck={false} autoComplete="off"
                      className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
                    {clash ? (
                      <span role="alert" className="mt-1.5 block text-xs text-[var(--al-red)]">{key} is already a secret in {ENV_LABEL[env]}. A canary needs a name nothing uses.</span>
                    ) : (
                      <span className="mt-1.5 block text-xs text-console-ink-3">Pick something an intruder would want, and that nothing of yours reads.</span>
                    )}
                  </label>
                  {suggestions.length > 0 && (
                    <div className="-mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Suggested names">
                      {suggestions.map((s) => (
                        <button key={s} type="button" onClick={() => setKey(s)}
                          className="rounded-md px-2 py-1 font-console-mono text-[11px] text-console-ink-3 ring-1 ring-inset ring-console-line-strong hover:text-console-ink">{s}</button>
                      ))}
                    </div>
                  )}
                  <label className="flex cursor-pointer items-start gap-3">
                    <input type="checkbox" checked={kill} onChange={(e) => setKill(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--al-red)]" />
                    <span>
                      <span className="block text-console-ink">Also run the kill switch when it trips</span>
                      <span className="block text-xs text-console-ink-3">
                        Ends every live lease, bundle and proxy token in {activeProject?.name ?? "the project"}, in all environments, without waiting for anyone.
                        {kill && preview.data && ` Right now that is ${preview.data.total} ${preview.data.total === 1 ? "lease" : "leases"} held by ${preview.data.holderCount} ${preview.data.holderCount === 1 ? "holder" : "holders"}.`}
                      </span>
                    </span>
                  </label>
                </Modal.Body>
                <Modal.Footer className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onPress={onClose}>Cancel</Button>
                  <Button type="submit" variant="primary" size="sm" isDisabled={busy || !valid}>{busy ? "Planting…" : "Plant canary"}</Button>
                </Modal.Footer>
              </form>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
