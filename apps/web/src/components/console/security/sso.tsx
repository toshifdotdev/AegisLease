"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@heroui/react";
import { Info } from "lucide-react";
import { apiFetch } from "@/lib/api";
import type { SamlConfigStatus, ScimTokenRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { timeAgo } from "../leases/lease-model";

/**
 * Workspace SAML sign-in and SCIM provisioning are held on the server (it
 * answers 503 to setup outside the test suite) until the tenant identity design
 * is reviewed. This shows that plainly, and keeps only what still works:
 * reading and removing an existing SAML setup, and revoking SCIM tokens.
 */
export function SsoCard({ now }: { now: number }) {
  const { activeOrg, canManage, notify } = useConsole();
  const queryClient = useQueryClient();
  const orgId = activeOrg?.id;
  const saml = useQuery({
    queryKey: ["saml", orgId], enabled: Boolean(orgId),
    queryFn: () => apiFetch<SamlConfigStatus>(`/api/orgs/${orgId}/saml/config`),
  });
  const scim = useQuery({
    queryKey: ["scim-tokens", orgId], enabled: Boolean(orgId) && canManage,
    queryFn: () => apiFetch<{ tokens: ScimTokenRecord[] }>(`/api/orgs/${orgId}/scim/tokens`).then((r) => r.tokens ?? []),
  });
  const [confirm, setConfirm] = useState<{ kind: "saml" } | { kind: "scim"; token: ScimTokenRecord } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!confirm || !orgId) return;
    setBusy(true);
    try {
      if (confirm.kind === "saml") {
        await apiFetch(`/api/orgs/${orgId}/saml/config`, { method: "DELETE" });
        await queryClient.invalidateQueries({ queryKey: ["saml", orgId] });
        notify("ok", "Removed the SAML setup");
      } else {
        await apiFetch(`/api/orgs/${orgId}/scim/tokens/${confirm.token.id}`, { method: "DELETE" });
        await queryClient.invalidateQueries({ queryKey: ["scim-tokens", orgId] });
        notify("ok", `Revoked SCIM token ${confirm.token.tokenPrefix}…`);
      }
      setConfirm(null);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const configured = saml.data?.configured;
  const tokens = scim.data ?? [];
  return (
    <div className="px-4 py-4">
      <div className="text-console-ink">Single sign-on for {activeOrg?.name}</div>
      <p className="mt-2 flex gap-2 rounded-lg bg-white/[0.03] px-3 py-2 text-xs text-console-ink-2">
        <Info className="mt-px h-3.5 w-3.5 shrink-0 text-console-ink-3" aria-hidden />
        <span>
          Workspace SAML sign-in and SCIM user provisioning are paused while we review how workspace identities are kept apart, so new setups can't be saved.
          Google, GitHub and Microsoft sign-in, and OIDC, still work wherever whoever runs your server has set them up.
        </span>
      </p>

      {configured && saml.data && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-console-ink-2">Saved SAML setup (not in use while paused)</span>
            {canManage && <Button size="sm" variant="ghost" className="h-7 text-xs text-[var(--al-red)]" onPress={() => setConfirm({ kind: "saml" })}>Remove</Button>}
          </div>
          <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-lg border border-console-line px-3 py-2.5 text-xs">
            <dt className="text-console-ink-3">Identity provider</dt><dd className="break-all font-console-mono text-console-ink-2">{saml.data.idpEntityId}</dd>
            <dt className="text-console-ink-3">Sign-in URL</dt><dd className="break-all font-console-mono text-console-ink-2">{saml.data.ssoUrl}</dd>
            <dt className="text-console-ink-3">Certificate</dt><dd className="break-all font-console-mono text-console-ink-2">{saml.data.certificateFingerprint}</dd>
          </dl>
        </div>
      )}

      {canManage && tokens.length > 0 && (
        <div className="mt-4">
          <div className="mb-1.5 text-console-ink-2">SCIM tokens still valid</div>
          <p className="mb-2 text-xs text-console-ink-3">Provisioning is paused, but these tokens still exist. Revoke any your directory no longer needs.</p>
          <ul className="divide-y divide-console-line rounded-lg border border-console-line" aria-label="SCIM tokens">
            {tokens.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-console-mono text-xs text-console-ink">{t.tokenPrefix}…</span>
                  <span className="block text-xs text-console-ink-3">Created {timeAgo(t.createdAt, now)} · {t.lastUsedAt ? `last used ${timeAgo(t.lastUsedAt, now)}` : "never used"}</span>
                </span>
                <button type="button" onClick={() => setConfirm({ kind: "scim", token: t })} aria-label={`Revoke SCIM token ${t.tokenPrefix}`}
                  className="h-7 rounded-md px-2.5 text-xs font-medium text-[var(--al-red)] hover:bg-[var(--al-red)]/10">Revoke</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <FormModal open={confirm !== null} onClose={() => setConfirm(null)} onSubmit={() => void submit()} busy={busy} busyLabel="Removing…" danger
        title={confirm?.kind === "saml" ? "Remove the SAML setup?" : `Revoke SCIM token ${confirm?.token.tokenPrefix ?? ""}?`} submitLabel={confirm?.kind === "saml" ? "Remove" : "Revoke"}
        description={confirm?.kind === "saml"
          ? "The identity provider details are deleted. You'd enter them again once SAML sign-in is back."
          : "Your directory can no longer use it to add or remove people."} />
    </div>
  );
}
