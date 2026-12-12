"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@heroui/react";
import { Copy, Network, Plus } from "lucide-react";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import { useServerNow } from "@/lib/server-clock";
import type { DatabaseConnectorRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { fieldClass, Tag } from "../ui";
import { formatDuration, timeAgo } from "./lease-model";

export function useConnectors(projectId: string | undefined) {
  return useQuery({
    queryKey: ["connectors", projectId],
    enabled: Boolean(projectId),
    refetchInterval: 15_000,
    queryFn: () => apiFetch<{ connectors: DatabaseConnectorRecord[] }>(`/api/projects/${projectId}/connectors`).then((r) => r.connectors),
  });
}

const STATUS: Record<DatabaseConnectorRecord["status"], React.ReactNode> = {
  ONLINE: <Tag tone="ok" dot>Online</Tag>,
  OFFLINE: <Tag tone="warn" dot>Offline</Tag>,
  AWAITING_ENROLLMENT: <Tag tone="accent">Waiting to enroll</Tag>,
  REVOKED: <Tag>Removed</Tag>,
};

/** Connectors reach databases in private networks. Shown under the database cards. */
export function ConnectorsPanel() {
  const { activeProject, canManage, notify } = useConsole();
  const queryClient = useQueryClient();
  const connectors = useConnectors(activeProject?.id);
  const now = useServerNow(5_000);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<DatabaseConnectorRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const list = connectors.data ?? [];

  const remove = async () => {
    if (!activeProject || !removing) return;
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${activeProject.id}/connectors/${removing.id}`, { method: "DELETE" });
      await queryClient.invalidateQueries({ queryKey: ["connectors", activeProject.id] });
      notify("ok", `Removed ${removing.name}. It can no longer connect.`);
      setRemoving(null);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!canManage && !list.length) return null;
  return (
    <section aria-labelledby="connectors-heading" className="mt-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="connectors-heading" className="text-[15px] font-semibold">Connectors</h2>
          <p className="mt-0.5 max-w-xl text-console-ink-3">For databases in a private network. A connector runs beside them, connects out to AegisLease and keeps their admin password on your side.</p>
        </div>
        {canManage && <Button size="sm" variant="secondary" onPress={() => setAdding(true)}><Plus className="h-3.5 w-3.5" />Add connector</Button>}
      </div>
      {connectors.isError ? (
        <p className="text-xs text-console-ink-2" role="alert">Couldn’t load connectors. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void connectors.refetch()}>Try again</button></p>
      ) : !list.length ? (
        <div className="console-card flex items-center gap-3 px-4 py-4 text-console-ink-3">
          <Network className="h-4 w-4 shrink-0" aria-hidden />
          <span>No connectors. Databases AegisLease can reach directly don’t need one.</span>
        </div>
      ) : (
        <ul className="console-card divide-y divide-console-line" aria-label="Connectors">
          {list.map((c) => (
            <li key={c.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
              <div className="min-w-0 sm:flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-console-mono text-[13px] font-medium text-console-ink">{c.name}</span>
                  {STATUS[c.status]}
                </div>
                <div className="mt-0.5 text-xs text-console-ink-3">
                  {c.status === "AWAITING_ENROLLMENT"
                    ? c.enrollmentExpiresAt && Date.parse(c.enrollmentExpiresAt) > now
                      ? `Token expires in ${formatDuration(Math.round((Date.parse(c.enrollmentExpiresAt) - now) / 1000))}`
                      : "Token expired. Remove it and add the connector again."
                    : <>{c.lastSeenAt ? `Seen ${timeAgo(c.lastSeenAt, now)}` : "Never seen"}{c.version ? ` · v${c.version}` : ""}</>}
                </div>
              </div>
              <div className="flex min-w-0 flex-wrap gap-1.5 text-xs" aria-label={`Databases on ${c.name}`}>
                {c.databases.length ? c.databases.map((d) => {
                  const used = c.targets?.find((t) => t.connectorDatabase === d.key);
                  return (
                    <span key={d.key} title={used ? `Registered as ${used.name}` : "Not registered yet"}
                      className="inline-flex h-5 items-center gap-1 rounded-md bg-white/[0.04] px-1.5 font-console-mono text-[11px] text-console-ink-2 ring-1 ring-inset ring-white/[0.07]">
                      {d.key}{used && <span className="text-console-ink-3">→ {used.name}</span>}
                    </span>
                  );
                }) : <span className="text-console-ink-3">No databases advertised yet</span>}
              </div>
              {canManage && (
                <button type="button" onClick={() => setRemoving(c)} className="self-start text-xs text-console-ink-3 hover:text-[var(--al-red)] sm:self-auto">Remove</button>
              )}
            </li>
          ))}
        </ul>
      )}
      <AddConnectorDialog open={adding} onClose={() => setAdding(false)} />
      <FormModal open={!!removing} onClose={() => setRemoving(null)} onSubmit={() => void remove()} busy={busy} busyLabel="Removing…" danger
        title={`Remove ${removing?.name ?? "connector"}?`} submitLabel="Remove connector"
        description={removing?.targets?.length
          ? `Disconnect its databases first (${removing.targets.map((t) => t.name).join(", ")}). Their leases still need it to be revoked.`
          : "It stops connecting at once. Enroll a new connector to reach these databases again."} />
    </section>
  );
}

function AddConnectorDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeProject, notify, copyText } = useConsole();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const close = () => { onClose(); setName(""); setToken(null); };

  const submit = async () => {
    if (!activeProject) return;
    if (token) return close();
    setBusy(true);
    try {
      const res = await apiFetch<{ enrollmentToken: string }>(`/api/projects/${activeProject.id}/connectors`, {
        method: "POST", body: JSON.stringify({ name: name.trim() }),
      });
      setToken(res.enrollmentToken);
      await queryClient.invalidateQueries({ queryKey: ["connectors", activeProject.id] });
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const image = "ghcr.io/toshifdotdev/aegislease-connector:main";
  const run = `docker run --read-only --env-file connector.env -v aegislease-connector-data:/data`;
  const commands = [
    "# connector.env, readable only by you (chmod 600). The password never leaves this host.",
    `AEGIS_API_URL=${API_BASE_URL}`,
    `AEGIS_CONNECTOR_DATABASES={"orders":"postgresql://aegis_connector:…@orders.internal.example:5432/orders?sslmode=verify-full"}`,
    "",
    "# Enroll once, then keep it running",
    `${run} --rm ${image} enroll ${token ?? "<token>"}`,
    `${run} -d --name aegislease-connector --restart unless-stopped ${image}`,
  ].join("\n");
  return (
    <FormModal open={open} onClose={close} onSubmit={() => void submit()} busy={busy} disabled={!token && !/^[A-Za-z0-9_-]{2,64}$/.test(name.trim())} size="lg"
      title={token ? "Enroll the connector" : "Add a connector"} submitLabel={token ? "Done" : "Create enrollment token"}
      description={token
        ? "On a host that can reach your databases, save the settings file, fill in the database URL and run the two commands. The token works once and expires in 24 hours."
        : "Name it after where it runs. You get a one-time token to enroll it."}>
      {!token ? (
        <label className="block">Name
          <input required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="vpc-east" className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
        </label>
      ) : (
        <div className="space-y-3">
          <div className="console-card">
            <div className="flex items-center justify-between border-b border-console-line px-3 py-2">
              <span className="text-xs text-console-ink-2">On the connector host</span>
              <button type="button" aria-label="Copy commands" onClick={() => copyText(commands, "Commands")}
                className="flex items-center gap-1.5 text-xs text-[var(--al-accent)] hover:underline"><Copy className="h-3 w-3" aria-hidden />Copy</button>
            </div>
            <pre className="overflow-x-auto whitespace-pre px-3 py-2.5 font-console-mono text-[11px] leading-relaxed text-console-ink-2">{commands}</pre>
          </div>
          <p className="text-xs text-console-ink-3">
            The image runs on amd64 and arm64. For systemd, building from source, or Amazon RDS certificates, see <code className="font-console-mono">docs/CONNECTOR.md</code>.
            Once it shows Online, register each database with “Through a connector”.
          </p>
        </div>
      )}
    </FormModal>
  );
}
