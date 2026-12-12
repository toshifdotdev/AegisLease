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
  subscription: ["Manage subscription", "/dashboard/billing"],
  connectors: ["Revoke connectors", "/dashboard/leases?view=databases"],
  databases: ["Databases", "/dashboard/leases?view=databases"],
  requests: ["Access requests", "/dashboard/access-requests"],
};

export function LifecycleAction({ label, name, description, confirmName = true, reauth, onConfirm }: {
  label: string; name: string; description: string; confirmName?: boolean;
  reauth?: boolean; onConfirm: (input: { password?: string; code?: string }) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [method, setMethod] = useState<"password" | "code">("password");
  const [credential, setCredential] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blockers, setBlockers] = useState<Blocker[]>([]);
  const close = () => { setOpen(false); setCredential(""); setTyped(""); setError(""); setBlockers([]); };
  const valid = (!confirmName || typed === name) && (!reauth || credential.length > 0);
  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await onConfirm(reauth ? { [method]: credential } : {});
      close();
    } catch (err) {
      setCredential("");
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
        {reauth && <div>
          <label className="block">{method === "code" ? "Authenticator or recovery code" : "Current password"}
            <input className={`${fieldClass} mt-1.5`} type="password" required maxLength={128}
              autoComplete={method === "code" ? "one-time-code" : "current-password"}
              value={credential} onChange={e => setCredential(e.target.value)} />
          </label>
          <button type="button" className="mt-2 underline" onClick={() => {
            setCredential("");
            setMethod(method === "code" ? "password" : "code");
          }}>{method === "code" ? "Use password" : "Use a two-factor code"}</button>
          <p className="mt-2 text-xs text-console-ink-3">SSO only? Set up two-factor authentication in Sign-in &amp; SSO first.</p>
        </div>}
        {error && <div role="alert" className="space-y-2">
          <p className="text-[var(--al-red)]">{error}</p>
          {blockers.map(b => {
            if (b.kind === "ownership") return <p key={b.id} className="break-words font-medium">{b.name}</p>;
            const dest = destinations[b.kind];
            return dest && <Link key={b.kind} className="block underline" href={dest[1]} onClick={close}>{dest[0]} ({b.count})</Link>;
          })}
        </div>}
      </FormModal>
    </div>
  );
}
