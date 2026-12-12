"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@heroui/react";
import { Copy } from "lucide-react";
import { apiFetch } from "@/lib/api";
import type { WorkspaceDetails } from "@/components/dashboard/types";
import { OrgAvatar } from "../avatars";
import { useConsole } from "../console-context";
import { ImageField } from "../image-field";
import { LifecycleAction } from "../lifecycle-dialog";
import { PageHeader } from "../section-page";
import { fieldClass } from "../ui";

/** The workspace's name and logo, and the IDs the CLI and API use. */
export function WorkspacePage() {
  const { activeOrg, canManage, notify, copyText, refreshProfile } = useConsole();
  const queryClient = useQueryClient();
  const details = useQuery({
    queryKey: ["workspace", activeOrg?.id],
    enabled: Boolean(activeOrg),
    queryFn: () => apiFetch<WorkspaceDetails>(`/api/orgs/${activeOrg!.id}`),
  });
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const d = details.data;
  useEffect(() => { if (d) setName(d.name); }, [d]);

  if (!activeOrg) return <PageHeader id="workspace" />;

  const refreshAll = async () => {
    await Promise.all([refreshProfile(), queryClient.invalidateQueries({ queryKey: ["workspace", activeOrg.id] })]);
  };

  const saveName = async () => {
    setSaving(true);
    try {
      await apiFetch(`/api/orgs/${activeOrg.id}`, { method: "PATCH", body: JSON.stringify({ name: name.trim() }) });
      await refreshAll();
      notify("ok", "Workspace renamed");
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const trimmed = name.trim();
  const nameValid = trimmed.length >= 2 && trimmed.length <= 64;

  return (
    <>
      <PageHeader id="workspace" />
      {details.isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading workspace">{[0, 1].map((i) => <div key={i} className="h-24 animate-pulse rounded-xl bg-white/[0.02]" />)}</div>
      ) : details.isError || !d ? (
        <p role="alert" className="console-card px-4 py-10 text-center text-console-ink-2">
          The workspace could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void details.refetch()}>Try again</button>
        </p>
      ) : (
        <div className="console-rise-in space-y-8">
          <section aria-labelledby="ws-profile">
            <h2 id="ws-profile" className="mb-3 text-[13px] font-semibold">Profile</h2>
            <div className="divide-y divide-console-line console-card">
              <ImageField
                preview={<OrgAvatar org={{ id: d.id, name: d.name, logoVersion: d.logoVersion }} size={56} />}
                label="Logo"
                hint="Shown in the sidebar and the workspace switcher for everyone in the workspace. PNG, JPG, WebP or SVG."
                unavailable={d.logoUploadsEnabled ? undefined : "Logo uploads need file storage, which this server doesn't have set up. Whoever runs it can add an S3 bucket."}
                canEdit={canManage}
                hasImage={Boolean(d.logoVersion)}
                shape="rounded"
                path={`/api/orgs/${activeOrg.id}/logo`}
                noun="logo"
                onChanged={refreshAll}
              />

              <form className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4" onSubmit={(e) => { e.preventDefault(); if (nameValid && trimmed !== d.name) void saveName(); }}>
                <div className="min-w-0 flex-1 basis-64">
                  <label htmlFor="ws-name" className="text-console-ink">Name</label>
                  <p className="mt-0.5 text-xs text-console-ink-3">What members see. The slug and IDs below don&apos;t change.</p>
                </div>
                {canManage ? (
                  <div className="flex w-full items-center gap-2 sm:w-auto">
                    <input id="ws-name" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} className={`${fieldClass} sm:w-72`} />
                    <Button type="submit" size="sm" variant="secondary" isDisabled={saving || !nameValid || trimmed === d.name}>{saving ? "Saving…" : "Save"}</Button>
                  </div>
                ) : <span id="ws-name" className="text-console-ink">{d.name}</span>}
              </form>
            </div>
            {!canManage && <p className="mt-2 text-xs text-console-ink-3">Admins and owners change the name and logo.</p>}
          </section>

          <section aria-labelledby="ws-details">
            <h2 id="ws-details" className="mb-3 text-[13px] font-semibold">Details</h2>
            <dl className="divide-y divide-console-line console-card">
              {([
                ["Workspace ID", d.id, true],
                ["Slug", d.slug, true],
                ["Created", new Date(d.createdAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }), false],
              ] as const).map(([label, value, copy]) => (
                <div key={label} className="flex min-h-12 items-center gap-4 px-4 py-2.5">
                  <dt className="w-32 shrink-0 text-console-ink-2">{label}</dt>
                  <dd className="flex min-w-0 flex-1 items-center gap-4">
                    <span className={`min-w-0 flex-1 truncate ${copy ? "font-console-mono text-xs" : ""} text-console-ink`}>{value}</span>
                    {copy && (
                      <Button isIconOnly size="sm" variant="ghost" aria-label={`Copy ${label.toLowerCase()}`} className="h-7 w-7 min-w-7" onPress={() => void copyText(value, label)}>
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <LifecycleAction key={d.id} label="Leave workspace" name={d.name} confirmName={false}
            description="You’ll lose access to this workspace. Your personal, service and proxy tokens here will stop working."
            onConfirm={async () => {
              await apiFetch(`/api/orgs/${d.id}/leave`, { method: "POST" });
              await refreshProfile();
              notify("ok", `Left ${d.name}`);
            }} />
          {activeOrg.role === "OWNER" && <section>
            <h2 className="mb-3 font-semibold">Danger zone</h2>
            <LifecycleAction key={d.id + d.name} label="Delete workspace" name={d.name} reauth
              description="Permanently delete every project, secret, workspace key and audit entry for all members."
              onConfirm={async input => {
                await apiFetch(`/api/orgs/${d.id}`, { method: "DELETE", body: JSON.stringify(input) });
                await refreshProfile();
                notify("ok", "Workspace deleted");
              }} />
          </section>}
        </div>
      )}
    </>
  );
}
