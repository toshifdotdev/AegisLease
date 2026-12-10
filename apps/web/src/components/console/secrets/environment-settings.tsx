"use client";

import { useEffect, useState } from "react";
import { Button } from "@heroui/react";
import type { EnvironmentName } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { ENV_LABEL } from "../leases/lease-model";
import { ConsoleSelect } from "../ui";
import { useSecretsRefresh } from "./use-secrets";

const LENGTHS = [900, 3600, 4 * 3600, 8 * 3600, 86400, 3 * 86400, 7 * 86400];
const lengthLabel = (s: number) =>
  s % 86400 === 0 ? `${s / 86400} ${s === 86400 ? "day" : "days"}`
    : s % 3600 === 0 ? `${s / 3600} ${s === 3600 ? "hour" : "hours"}`
      : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`;

/** Admin settings for the selected environment, plus the workspace key for owners. */
export function EnvironmentSettings({ env }: { env: EnvironmentName }) {
  const { activeProject, activeOrg, canManage, notify, reloadProjects } = useConsole();
  const refresh = useSecretsRefresh();
  const saved = activeProject?.environments.find((e) => e.name === env)?.maxLeaseTtlSeconds;
  const [length, setLength] = useState(saved ?? 3600);
  const [saving, setSaving] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [rotating, setRotating] = useState(false);
  useEffect(() => { if (saved) setLength(saved); }, [saved]);

  if (!activeProject || !activeOrg || !canManage) return null;
  const owner = activeOrg.role === "OWNER";
  const planMax = activeOrg.quotas.maxLeaseTtlSeconds;
  const options = [...new Set([...LENGTHS, saved ?? 3600])].sort((a, b) => a - b);

  const save = async () => {
    setSaving(true);
    try {
      await apiFetch(`/api/projects/${activeProject.id}/environments/${env}`, { method: "PATCH", body: JSON.stringify({ maxLeaseTtlSeconds: length }) });
      await reloadProjects();
      notify("ok", `Access from ${ENV_LABEL[env]} now ends within ${lengthLabel(length)}`);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const rotate = async () => {
    setRotating(true);
    try {
      const r = await apiFetch<{ newKekVersion: number; rotatedSecretVersions: number }>(`/api/orgs/${activeOrg.id}/rotate-kek`, { method: "POST", body: "{}" });
      await refresh();
      notify("ok", `Workspace key is now v${r.newKekVersion}. ${r.rotatedSecretVersions} secret versions were re-wrapped.`);
      setRotateOpen(false);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setRotating(false);
    }
  };

  const row = "flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4";
  return (
    <section aria-labelledby="secret-settings" className="mt-10">
      <h2 id="secret-settings" className="mb-3 text-[13px] font-semibold">Settings</h2>
      <div className="divide-y divide-console-line rounded-xl border border-console-line bg-console-panel">
        <div className={row}>
          <div className="min-w-0 flex-1 basis-72">
            <div className="text-console-ink">Longest access from {ENV_LABEL[env]}</div>
            <p className="mt-0.5 text-xs text-console-ink-3">
              Caps every environment bundle, proxy token and database lease issued here, whatever length is asked for.
              {length > planMax && ` Your plan stops at ${lengthLabel(planMax)}, so that limit applies first.`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <ConsoleSelect label="Longest access" hideLabel value={String(length)} onChange={(v) => setLength(Number(v))} className="w-32"
              options={options.map((s) => ({ id: String(s), textValue: lengthLabel(s), label: lengthLabel(s) }))} />
            <Button size="sm" variant="secondary" isDisabled={saving || length === saved} onPress={() => void save()}>{saving ? "Saving…" : "Save"}</Button>
          </div>
        </div>
        {owner && (
          <div className={row}>
            <div className="min-w-0 flex-1 basis-72">
              <div className="text-console-ink">Workspace encryption key</div>
              <p className="mt-0.5 text-xs text-console-ink-3">
                Every secret version has its own data key, and the workspace key wraps those. Rotating makes a new workspace key and re-wraps the data keys of every secret, webhook and database login in the workspace. No value is decrypted.
              </p>
            </div>
            <Button size="sm" variant="secondary" isDisabled={!activeOrg.quotas.allowKekRotation} onPress={() => setRotateOpen(true)}>Rotate key</Button>
            {!activeOrg.quotas.allowKekRotation && <span className="w-full text-xs text-console-ink-3">Key rotation is on the Shield and Citadel plans.</span>}
          </div>
        )}
      </div>
      <FormModal open={rotateOpen} onClose={() => setRotateOpen(false)} onSubmit={() => void rotate()} busy={rotating} busyLabel="Rotating…"
        title="Rotate the workspace key?" submitLabel="Rotate key"
        description={`This covers every project in ${activeOrg.name}, not just ${activeProject.name}. Values don't change, only the key that wraps them, so apps keep working. The old workspace key is replaced in the same step.`} />
    </section>
  );
}
