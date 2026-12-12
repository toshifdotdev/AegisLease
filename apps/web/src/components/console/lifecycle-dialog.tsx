"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@heroui/react";
import { ApiError } from "@/lib/api";
import { FormModal } from "./form-modal";
import { fieldClass } from "./ui";

interface Blocker { kind: string; count: number; id?: string; name?: string }
const destinations: Record<string, [string, string]> = {
  POSTGRES_DYNAMIC: ["Database leases", "/dashboard/leases"],
  STATIC_ENV_BUNDLE: ["Environment leases", "/dashboard/leases"],
  SCOPED_PROXY: ["Proxy tokens", "/dashboard/ai-proxy"],
  databases: ["Databases", "/dashboard/leases?view=databases"],
  requests: ["Access requests", "/dashboard/access-requests"],
};

export function LifecycleAction({ label, name, description, confirmName = true, onConfirm }: {
  label: string; name: string; description: string; confirmName?: boolean;
  onConfirm: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blockers, setBlockers] = useState<Blocker[]>([]);
  const close = () => { setOpen(false); setTyped(""); setError(""); setBlockers([]); };
  const valid = !confirmName || typed === name;
  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await onConfirm();
      close();
    } catch (err) {
      setError((err as Error).message);
      setBlockers(err instanceof ApiError ? (err.payload.blockers as Blocker[] | undefined) ?? [] : []);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="console-card flex flex-wrap items-center justify-between gap-4 p-4">
      <p className="min-w-0 flex-1 basis-64 text-console-ink-2">{description}</p>
      <Button size="sm" variant="secondary" className="text-[var(--al-red)]" onPress={() => setOpen(true)}>{label}</Button>
      <FormModal open={open} title={`${label} “${name}”?`} description={description} submitLabel={label}
        danger busy={busy} busyLabel="Working…" disabled={!valid} onClose={() => { if (!busy) close(); }} onSubmit={submit}>
        {confirmName && <label className="block">Type <strong className="break-all">{name}</strong> to confirm
          <input className={`${fieldClass} mt-1.5`} required autoComplete="off" value={typed} onChange={e => setTyped(e.target.value)} />
        </label>}
        {error && <div role="alert" className="space-y-2">
          <p className="text-[var(--al-red)]">{error}</p>
          {blockers.map(b => {
            const dest = destinations[b.kind];
            return dest && <Link key={b.kind} className="block underline" href={dest[1]} onClick={close}>{dest[0]} ({b.count})</Link>;
          })}
        </div>}
      </FormModal>
    </div>
  );
}
