"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@heroui/react";
import { apiFetch } from "@/lib/api";
import type { ProjectSummary } from "@/components/dashboard/types";
import { useConsole } from "./console-context";

const field = "mt-1.5 h-9 w-full rounded-lg border border-console-line-strong bg-console-field px-3 text-console-ink outline-none placeholder:text-console-ink-3 focus:border-[var(--al-accent)]";

function FormDialog({ open, onClose, title, description, submitLabel, busy, onSubmit, children }: {
  open: boolean; onClose: () => void; title: string; description: string; submitLabel: string; busy: boolean;
  onSubmit: () => void; children: React.ReactNode;
}) {
  return (
    <Modal isOpen={open} onOpenChange={(o) => !o && onClose()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="sm">
          <Modal.Dialog aria-label={title} className="font-console">
            <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
              <Modal.Header className="flex flex-col items-start gap-1">
                <Modal.Heading className="text-[15px] font-semibold">{title}</Modal.Heading>
                <p className="text-[13px] text-console-ink-3">{description}</p>
              </Modal.Header>
              <Modal.Body className="space-y-4 py-4 text-[13px]">{children}</Modal.Body>
              <Modal.Footer className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onPress={onClose}>Cancel</Button>
                <Button type="submit" variant="primary" size="sm" isDisabled={busy}>{busy ? "Creating…" : submitLabel}</Button>
              </Modal.Footer>
            </form>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

export function CreateProjectDialog() {
  const { overlay, setOverlay, activeOrg, setProjectId, notify } = useConsole();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => { setOverlay(null); setName(""); setDescription(""); };

  const submit = async () => {
    if (!activeOrg || !name.trim()) return;
    setBusy(true);
    try {
      const created = await apiFetch<ProjectSummary>("/api/projects", {
        method: "POST",
        body: JSON.stringify({ organizationId: activeOrg.id, name: name.trim(), description: description.trim() || undefined }),
      });
      await queryClient.invalidateQueries({ queryKey: ["projects", activeOrg.id] });
      setProjectId(created.id);
      notify("ok", `Created project ${created.name}`);
      close();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog open={overlay === "newProject"} onClose={close} title="Create project" description="A project holds secrets and databases for dev, staging and production." submitLabel="Create project" busy={busy} onSubmit={submit}>
      <label className="block">Name<input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="payments-core" className={`${field} font-console-mono text-xs`} /></label>
      <label className="block">Description <span className="text-console-ink-3">(optional)</span><input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Billing API and its database" className={field} /></label>
    </FormDialog>
  );
}

export function CreateWorkspaceDialog() {
  const { overlay, setOverlay, setOrgId, refreshProfile, notify } = useConsole();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => { setOverlay(null); setName(""); };

  const submit = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const created = await apiFetch<{ id: string; name: string }>("/api/orgs", { method: "POST", body: JSON.stringify({ name: name.trim() }) });
      await refreshProfile();
      setOrgId(created.id);
      notify("ok", `Created workspace ${created.name}`);
      close();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog open={overlay === "newOrg"} onClose={close} title="Create workspace" description="Workspaces keep teams, billing and audit logs separate. Each has its own plan, and you can own one free workspace." submitLabel="Create workspace" busy={busy} onSubmit={submit}>
      <label className="block">Name<input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="Kestrel Systems" className={field} /></label>
    </FormDialog>
  );
}
