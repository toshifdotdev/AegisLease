"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { PlanNotice } from "../plan-notice";
import { Tag } from "../ui";

interface EmergencyApprovers {
  approverIds: string[];
  candidates: Array<{ role: "ADMIN" | "OWNER"; user: { id: string; name: string; email: string } }>;
  /** Only owners change the list. */
  canEdit?: boolean;
  /** Production requests require two approvals when enabled on this project. */
  prodRequiresTwoApprovals?: boolean;
}

export function EmergencyApproversDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { activeOrg, notify } = useConsole();
  const queryClient = useQueryClient();
  // Below Shield a saved policy still applies and can be cleared, but not extended.
  const included = activeOrg?.quotas.allowApprovalPolicies !== false;
  const [draft, setDraft] = useState<string[] | null>(null);
  const [productionDraft, setProductionDraft] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/projects/${projectId}/emergency-approvers`;
  const settings = useQuery({ queryKey: ["emergency-approvers", projectId], queryFn: () => apiFetch<EmergencyApprovers>(url) });
  const selected = draft ?? settings.data?.approverIds ?? [];
  const candidates = settings.data?.candidates ?? [];
  const unavailable = selected.filter((id) => !candidates.some(({ user }) => user.id === id));
  const canEdit = settings.data?.canEdit !== false;
  const savedProduction = settings.data?.prodRequiresTwoApprovals ?? false;
  const production = productionDraft ?? savedProduction;
  const productionChanged = production !== savedProduction;
  const invalidList = draft !== null && (unavailable.length > 0 || selected.length > 50);
  // Mirrors the server: two approvals need at least two people who could give them.
  const tooFewForTwo = production && (selected.length > 0 ? selected.length : candidates.length) < 2;
  const outsidePlan = !included && ((draft !== null && selected.length > 0) || (productionChanged && production));

  const toggle = (id: string) => setDraft(selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id]);
  const save = async () => {
    setBusy(true);
    try {
      await apiFetch(url, { method: "PUT", body: JSON.stringify({
        ...(draft !== null && { approverIds: selected }),
        ...(productionChanged && { prodRequiresTwoApprovals: production }),
      }) });
      await Promise.all(["emergency-approvers", "access-requests", "inbox"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key, projectId] })));
      notify("ok", productionChanged ? "Emergency approval settings saved." : "Emergency approvers saved.");
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal open title="Emergency approvers" description="Choose who can approve break-glass requests for this project. Leave the list empty to allow any workspace admin or owner. Once people are named, nobody can approve their own request."
      size="md" submitLabel={productionChanged ? "Save settings" : "Save approvers"} busy={busy}
      disabled={!canEdit || !settings.data || settings.isError || (!draft && !productionChanged) || invalidList || tooFewForTwo || outsidePlan}
      onClose={() => { if (!busy) onClose(); }} onSubmit={() => void save()}>
      {!included && (
        <PlanNotice tier="SHIELD" className="">
          Approval policies come with the Shield plan and above.{" "}
          <span className="text-console-ink-2">A saved policy keeps applying here until an owner clears it.</span>
        </PlanNotice>
      )}
      {settings.isLoading && <div className="h-24 animate-pulse rounded-lg bg-console-raised" role="status" aria-label="Loading approvers" />}
      {settings.isError && <p role="alert">Couldn’t load approvers. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void settings.refetch()}>Try again</button></p>}
      {settings.data && !settings.isError && (
        <>
          <label className="flex items-start gap-3 rounded-lg border border-console-line px-3 py-2.5">
            <input type="checkbox" checked={production} onChange={(e) => setProductionDraft(e.target.checked)} disabled={busy || !canEdit || (!included && !savedProduction)}
              aria-describedby="prod-approvals-help" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--al-accent)]" />
            <span>
              <span className="block font-medium text-console-ink">Require two approvals for production</span>
              <span id="prod-approvals-help" className="mt-0.5 block text-xs text-console-ink-3">Two different people must approve. The requester cannot count. Staging and development need one approval.</span>
            </span>
          </label>
          <div role="group" aria-label="Eligible workspace admins and owners" className="max-h-[min(26dvh,16rem)] divide-y divide-console-line overflow-y-auto rounded-lg border border-console-line">
            {candidates.map(({ user, role }) => (
              <label key={user.id} className="flex cursor-pointer items-center gap-3 px-3 py-2.5">
                <input type="checkbox" checked={selected.includes(user.id)} onChange={() => toggle(user.id)} disabled={busy || !canEdit || (!included && !selected.includes(user.id))}
                  className="h-4 w-4 shrink-0 accent-[var(--al-accent)]" />
                <span className="min-w-0 flex-1"><span className="block truncate">{user.name}</span><span className="block truncate text-xs text-console-ink-3">{user.email}</span></span>
                <Tag>{role === "OWNER" ? "Owner" : "Admin"}</Tag>
              </label>
            ))}
          </div>
          {!canEdit && <p className="text-xs text-console-ink-3">Only workspace owners can change these settings.</p>}
          {canEdit && unavailable.length > 0 && <p role="status" className="text-xs text-brand-amber">Some saved approvers are no longer eligible. <button type="button" className="underline" onClick={() => setDraft(selected.filter((id) => !unavailable.includes(id)))}>Remove unavailable approvers</button></p>}
          {selected.length > 50 ? <p role="alert" className="text-xs text-[var(--al-red)]">Choose up to 50 people.</p>
            : canEdit && tooFewForTwo ? <p role="alert" className="text-xs text-brand-amber">Two approvals need at least two people who can approve. Name a second approver, or turn this off.</p>
            : canEdit && outsidePlan ? <p role="status" className="text-xs text-brand-amber">On your plan you can clear this list, but not change who is on it.</p>
            : <p className="text-xs text-console-ink-3">{selected.length === 0 ? "Any workspace admin or owner can approve." : `${selected.length} selected`}</p>}
        </>
      )}
    </FormModal>
  );
}
