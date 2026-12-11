"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { Tag } from "../ui";

interface EmergencyApprovers {
  approverIds: string[];
  candidates: Array<{ role: "ADMIN" | "OWNER"; user: { id: string; name: string; email: string } }>;
  /** Only owners change the list. */
  canEdit?: boolean;
}

export function EmergencyApproversDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { notify } = useConsole();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/projects/${projectId}/emergency-approvers`;
  const settings = useQuery({ queryKey: ["emergency-approvers", projectId], queryFn: () => apiFetch<EmergencyApprovers>(url) });
  const selected = draft ?? settings.data?.approverIds ?? [];
  const candidates = settings.data?.candidates ?? [];
  const unavailable = selected.filter((id) => !candidates.some(({ user }) => user.id === id));
  const canEdit = settings.data?.canEdit !== false;

  const toggle = (id: string) => setDraft(selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id]);
  const save = async () => {
    setBusy(true);
    try {
      await apiFetch(url, { method: "PUT", body: JSON.stringify({ approverIds: selected }) });
      await Promise.all(["emergency-approvers", "access-requests", "inbox"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key, projectId] })));
      notify("ok", "Emergency approvers saved.");
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal open title="Emergency approvers" description="Choose who can approve break-glass requests for this project. Leave the list empty to allow any workspace admin or owner. Once people are named, nobody can approve their own request."
      size="md" submitLabel="Save approvers" busy={busy} disabled={!canEdit || !settings.data || settings.isError || !draft || unavailable.length > 0 || selected.length > 50}
      onClose={() => { if (!busy) onClose(); }} onSubmit={() => void save()}>
      {settings.isLoading && <div className="h-24 animate-pulse rounded-lg bg-console-raised" role="status" aria-label="Loading approvers" />}
      {settings.isError && <p role="alert">Couldn’t load approvers. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void settings.refetch()}>Try again</button></p>}
      {settings.data && !settings.isError && (
        <>
          <div role="group" aria-label="Eligible workspace admins and owners" className="max-h-[min(34dvh,18rem)] divide-y divide-console-line overflow-y-auto rounded-lg border border-console-line">
            {candidates.map(({ user, role }) => (
              <label key={user.id} className="flex cursor-pointer items-center gap-3 px-3 py-2.5">
                <input type="checkbox" checked={selected.includes(user.id)} onChange={() => toggle(user.id)} disabled={busy || !canEdit}
                  className="h-4 w-4 shrink-0 accent-[var(--al-accent)]" />
                <span className="min-w-0 flex-1"><span className="block truncate">{user.name}</span><span className="block truncate text-xs text-console-ink-3">{user.email}</span></span>
                <Tag>{role === "OWNER" ? "Owner" : "Admin"}</Tag>
              </label>
            ))}
          </div>
          {!canEdit && <p className="text-xs text-console-ink-3">Only workspace owners can change this list.</p>}
          {canEdit && unavailable.length > 0 && <p role="status" className="text-xs text-brand-amber">Some saved approvers are no longer eligible. <button type="button" className="underline" onClick={() => setDraft(selected.filter((id) => !unavailable.includes(id)))}>Remove unavailable approvers</button></p>}
          {selected.length > 50 ? <p role="alert" className="text-xs text-[var(--al-red)]">Choose up to 50 people.</p>
            : <p className="text-xs text-console-ink-3">{selected.length === 0 ? "Any workspace admin or owner can approve." : `${selected.length} selected`}</p>}
        </>
      )}
    </FormModal>
  );
}
