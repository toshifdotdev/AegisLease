"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Dropdown } from "@heroui/react";
import { Database, Ellipsis, KeyRound, Plus, Trash2 } from "lucide-react";
import type { EnvironmentName, LeaseScope } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import type { DatabaseTargetRoleRecord, DatabaseTargetSummary, LeaseRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { ConsoleSelect, EnvDot, fieldClass, Segmented, Tag } from "../ui";
import { useConnectors } from "./connectors";
import { DrillDialog } from "./drill-dialog";
import { useServerNow } from "@/lib/server-clock";
import { AccessHistoryStrip } from "./access-history-strip";
import { ENV_LABEL, formatDuration, formatLength, isLive, timeAgo } from "./lease-model";

const ENV_OPTIONS = (["prod", "staging", "dev"] as EnvironmentName[]).map((e) => ({
  id: e, textValue: ENV_LABEL[e], label: <span className="flex items-center gap-2"><EnvDot env={e} />{ENV_LABEL[e]}</span>,
}));

export function DatabasesTable({ targets, leases, onIssue, historyLoading, historyError, historyPartial, retryHistory }: {
  targets: DatabaseTargetSummary[]; leases: LeaseRecord[]; onIssue: (targetId: string) => void;
  historyLoading: boolean; historyError: boolean; historyPartial: boolean; retryHistory: () => void;
}) {
  const { canManage, activeProject, notify, reloadProjects } = useConsole();
  const [rolesFor, setRolesFor] = useState<DatabaseTargetSummary | null>(null);
  const [assignFor, setAssignFor] = useState<DatabaseTargetSummary | null>(null);
  const [drillFor, setDrillFor] = useState<DatabaseTargetSummary | null>(null);
  const [disconnectFor, setDisconnectFor] = useState<DatabaseTargetSummary | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const now = useServerNow(1000);

  const rotate = async (t: DatabaseTargetSummary) => {
    if (!activeProject) return;
    setBusy(t.id);
    try {
      await apiFetch(`/api/projects/${activeProject.id}/db-targets/${t.id}/rotate`, { method: "POST" });
      notify("ok", `New admin password set on ${t.name} and checked with a fresh login.`);
      await reloadProjects();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // Revokes every lease on the database, checks nothing is left, then removes it.
  // A retry finishes a disconnect that couldn't confirm its cleanup the first time.
  const disconnect = async (t: DatabaseTargetSummary) => {
    if (!activeProject) return;
    setBusy(t.id);
    try {
      const r = await apiFetch<{ status: "DISCONNECTED" | "PENDING"; reason?: string }>(
        `/api/projects/${activeProject.id}/db-targets/${t.id}/disconnect`, { method: "POST" });
      if (r.status === "DISCONNECTED") notify("ok", `Disconnected ${t.name}. Its lease and audit history are kept.`);
      else notify("err", r.reason === "INVENTORY_REQUIRES_REVIEW"
        ? `${t.name} still has logins or sessions AegisLease can't account for. Check the database, then try again.`
        : `Couldn't confirm every lease on ${t.name} was removed. AegisLease keeps retrying; try again once the database is reachable.`);
      setDisconnectFor(null);
      await reloadProjects();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const visible = targets.filter((t) => !t.isSandbox);
  if (!visible.length) {
    return (
      <div className="console-card flex flex-col items-center px-6 py-14 text-center">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/[0.04] text-console-ink-2"><Database className="h-5 w-5" /></span>
        <p className="mt-3 font-medium">No databases yet</p>
        <p className="mt-1 max-w-sm text-console-ink-3">Register a PostgreSQL database with an admin connection, or through a connector if it sits in a private network. AegisLease uses it only to create and remove temporary logins.</p>
      </div>
    );
  }

  return (
    <>
      {historyError && <p className="mb-3 text-xs text-console-ink-2" role="alert">Couldn’t load lease history. <button type="button" className="text-[var(--al-accent)] underline" onClick={retryHistory}>Try again</button></p>}
      {historyPartial && <p className="mb-3 text-xs text-console-ink-3">History uses the latest 200 project lease records.</p>}
      <ul className="grid gap-3 md:grid-cols-2" aria-label="Databases">
        {visible.map((t, i) => {
          const liveHere = leases.filter((l) => l.databaseTargetId === t.id && isLive(l));
          const n = liveHere.length;
          const nextEnd = liveHere.reduce<number | null>((m, l) => {
            const at = Date.parse(l.expiresAt);
            return m === null || at < m ? at : m;
          }, null);
          const env = t.environmentName;
          const tint = env ? `var(--al-env-${env})` : "var(--al-ink-3)";
          const usable = Boolean(env) && !t.disconnectRequestedAt;
          return (
            <li key={t.id} aria-label={t.name} style={{ animationDelay: `${i * 45}ms`, ["--db-tint" as string]: tint }}
              className="console-db-card console-rise-in group relative flex flex-col overflow-hidden rounded-xl border border-console-line bg-console-panel shadow-[var(--al-card-shadow)] transition-[border-color,transform,box-shadow] duration-200 ease-console hover:-translate-y-px hover:border-console-line-strong hover:shadow-[0_10px_30px_-18px_rgba(0,0,0,0.9),var(--al-card-shadow)]">
              {/* A hairline in the environment's colour along the top edge. */}
              <span aria-hidden className="absolute inset-x-0 top-0 h-px opacity-70 transition-opacity group-hover:opacity-100"
                style={{ background: `linear-gradient(90deg, transparent, ${tint} 30%, ${tint} 70%, transparent)` }} />

              <div className="flex items-start gap-3 px-4 pt-4">
                <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]"
                  style={{ background: `color-mix(in srgb, ${tint} 12%, transparent)`, color: tint, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${tint} 22%, transparent)` }}>
                  <Database className="h-4 w-4" strokeWidth={1.8} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-console-mono text-[13px] font-medium text-console-ink">{t.name}</div>
                  <div className="mt-0.5 text-xs text-console-ink-3">PostgreSQL · schema {t.defaultSchema}{t.connectorId ? " · through a connector" : ""}</div>
                </div>
                {canManage && !t.disconnectRequestedAt && (
                  <Dropdown>
                    <Dropdown.Trigger aria-label={`More for ${t.name}`} className="-mr-1 grid h-7 w-7 place-items-center rounded-md text-console-ink-3 outline-none transition-colors hover:bg-white/5 hover:text-console-ink data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-[var(--al-accent)]">
                      <Ellipsis className="h-4 w-4" />
                    </Dropdown.Trigger>
                    <Dropdown.Popover placement="bottom end" className="min-w-56 font-console">
                      <Dropdown.Menu aria-label={`Actions for ${t.name}`} onAction={(key) => (key === "roles" ? setRolesFor(t) : key === "drill" ? setDrillFor(t) : key === "disconnect" ? setDisconnectFor(t) : void rotate(t))}>
                        <Dropdown.Item id="roles" textValue="Approved roles">Approved roles…</Dropdown.Item>
                        {t.environmentName && !t.connectorId && <Dropdown.Item id="drill" textValue="Revocation drill">Revocation drill…</Dropdown.Item>}
                        {/* The connector holds this database's admin password, so it's rotated on that host. */}
                        {!t.connectorId && <Dropdown.Item id="rotate" textValue="Rotate admin password" isDisabled={busy === t.id}>{busy === t.id ? "Rotating…" : "Rotate admin password"}</Dropdown.Item>}
                        <Dropdown.Item id="disconnect" textValue="Disconnect database" className="text-[var(--al-red)]">Disconnect database…</Dropdown.Item>
                      </Dropdown.Menu>
                    </Dropdown.Popover>
                  </Dropdown>
                )}
              </div>

              <dl className="mx-4 mt-4 grid grid-cols-3 overflow-hidden rounded-lg border border-console-line bg-black/20">
                <div className="px-3 py-2.5">
                  <dt className="text-[11px] text-console-ink-3">Live leases</dt>
                  <dd className="mt-0.5 flex items-center gap-1.5">
                    {n > 0 && (
                      <span aria-hidden className="relative block h-1.5 w-1.5">
                        <span className="absolute inset-0 animate-ping rounded-full bg-[var(--al-green)] opacity-50 motion-reduce:hidden" />
                        <span className="absolute inset-0 rounded-full bg-[var(--al-green)]" />
                      </span>
                    )}
                    <span className={`text-[17px] font-semibold leading-6 tabular-nums ${n ? "text-console-ink" : "text-console-ink-3"}`}>{n}</span>
                  </dd>
                </div>
                <div className="border-l border-console-line px-3 py-2.5">
                  <dt className="text-[11px] text-console-ink-3">{nextEnd ? "Next ends" : "Longest lease"}</dt>
                  <dd className="mt-0.5 text-[15px] font-medium leading-6 tabular-nums text-console-ink">
                    {nextEnd ? formatDuration(Math.max(0, Math.round((nextEnd - now) / 1000))) : formatLength(t.maxLeaseTtlSeconds)}
                  </dd>
                </div>
                <div className="border-l border-console-line px-3 py-2.5">
                  <dt className="text-[11px] text-console-ink-3">Revocation drill</dt>
                  <dd className="mt-1"><DrillStatus target={t} onOpen={() => setDrillFor(t)} /></dd>
                </div>
              </dl>

              <div className="mx-4 mt-3 flex min-h-6 flex-wrap items-center gap-1.5 text-xs">
                <span className="text-console-ink-3">Roles</span>
                {t.roles?.length ? (
                  <>
                    {t.roles.slice(0, 3).map((r) => (
                      <span key={r.roleName} className="inline-flex h-5 items-center rounded-md bg-white/[0.04] px-1.5 font-console-mono text-[11px] text-console-ink-2 ring-1 ring-inset ring-white/[0.07]">{r.roleName}</span>
                    ))}
                    {t.roles.length > 3 && <span className="text-console-ink-3">+{t.roles.length - 3}</span>}
                  </>
                ) : <span className="text-console-ink-2">Built-in read and write scopes</span>}
              </div>

              {!historyError && <AccessHistoryStrip leases={leases} targetId={t.id} targetName={t.name} now={now} loading={historyLoading} />}
              <div className="mt-auto pt-4">
              <div className="flex items-center gap-3 border-t border-console-line bg-black/10 px-4 py-2.5">
                <span className="flex min-w-0 flex-1 items-center gap-2 text-xs">
                  {t.disconnectRequestedAt ? <>
                    <Tag tone="warn" dot>Disconnecting</Tag>
                    {canManage && <button type="button" disabled={busy === t.id} onClick={() => void disconnect(t)} className="font-medium text-console-ink-2 hover:text-console-ink hover:underline disabled:opacity-50">{busy === t.id ? "Checking…" : "Finish disconnecting"}</button>}
                  </>
                    : env ? <><EnvDot env={env} /><span className="text-console-ink-2">{ENV_LABEL[env]}</span><span className="text-console-ink-3">· up to {formatLength(t.maxLeaseTtlSeconds)}</span></>
                      : canManage ? <button type="button" onClick={() => setAssignFor(t)} className="font-medium text-brand-amber hover:underline">Assign an environment</button>
                        : <span className="text-console-ink-3">Not assigned to an environment</span>}
                </span>
                {usable && (
                  <Button size="sm" variant="secondary" className="h-7 text-xs" onPress={() => onIssue(t.id)}>
                    <KeyRound className="h-3.5 w-3.5" aria-hidden />Issue lease
                  </Button>
                )}
              </div>
              </div>
            </li>
          );
        })}
      </ul>
      <RolesDialog target={rolesFor} onClose={() => setRolesFor(null)} />
      <AssignDialog target={assignFor} onClose={() => setAssignFor(null)} />
      <DrillDialog target={drillFor} onClose={() => setDrillFor(null)} />
      <FormModal open={!!disconnectFor} onClose={() => { if (!busy) setDisconnectFor(null); }} onSubmit={() => { if (disconnectFor) void disconnect(disconnectFor); }}
        busy={!!disconnectFor && busy === disconnectFor.id} busyLabel="Disconnecting…" danger
        title={`Disconnect ${disconnectFor?.name ?? "this database"}?`} submitLabel="Disconnect"
        description={(() => {
          const live = disconnectFor ? leases.filter((l) => l.databaseTargetId === disconnectFor.id && isLive(l)).length : 0;
          return `${live ? `Its ${live} live ${live === 1 ? "lease ends" : "leases end"} now, and open sessions are closed. ` : ""}AegisLease removes every login it created there, checks nothing is left, then forgets the database. Lease and audit history are kept, and it no longer counts toward your plan.`;
        })()} />
    </>
  );
}

/** The last drill result, or whether drills are on. Opens the drill dialog. */
function DrillStatus({ target: t, onOpen }: { target: DatabaseTargetSummary; onOpen: () => void }) {
  if (!t.environmentName || t.disconnectRequestedAt) return <span className="text-console-ink-3">—</span>;
  if (t.connectorId) return <span className="text-xs text-console-ink-3" title="Drills hold a test login open from AegisLease, which can't reach this network">Not available</span>;
  const when = t.drillLastRunAt ? timeAgo(t.drillLastRunAt, Date.now()) : null;
  return (
    <button type="button" onClick={onOpen} aria-label={`Revocation drill for ${t.name}`} className="group inline-flex items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--al-accent)]">
      {t.drillLastOk === true ? <Tag tone="ok" dot>Passed</Tag> : t.drillLastOk === false ? <Tag tone="danger" dot>Failed</Tag>
        : t.drillEnabled ? <Tag tone="accent">Scheduled</Tag> : <Tag>Off</Tag>}
      <span className="text-xs text-console-ink-3 group-hover:text-console-ink-2">{when ?? (t.drillEnabled ? "not run yet" : "set up")}</span>
    </button>
  );
}

export function RegisterDatabaseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeProject, env, notify, reloadProjects } = useConsole();
  const queryClient = useQueryClient();
  const connectors = useConnectors(open ? activeProject?.id : undefined);
  const [name, setName] = useState("");
  const [environment, setEnvironment] = useState<string>(env);
  const [via, setVia] = useState<"direct" | "connector">("direct");
  const [url, setUrl] = useState("");
  const [connectorId, setConnectorId] = useState("");
  const [connectorDatabase, setConnectorDatabase] = useState("");
  const [schema, setSchema] = useState("public");
  const [maxTtl, setMaxTtl] = useState("3600");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setEnvironment(env); }, [open, env]);
  const close = () => { onClose(); setName(""); setUrl(""); setVia("direct"); setConnectorId(""); setConnectorDatabase(""); setSchema("public"); setMaxTtl("3600"); };
  const enrolled = (connectors.data ?? []).filter((c) => c.status === "ONLINE" || c.status === "OFFLINE");
  const chosen = enrolled.find((c) => c.id === connectorId);
  const free = (chosen?.databases ?? []).filter((d) => !chosen?.targets?.some((t) => t.connectorDatabase === d.key));
  const ready = via === "direct" ? Boolean(url.trim()) : Boolean(chosen && connectorDatabase && chosen.status === "ONLINE");

  const submit = async () => {
    if (!activeProject) return;
    setBusy(true);
    try {
      const reach = via === "direct" ? { adminConnectionUrl: url.trim() } : { connectorId, connectorDatabase };
      await apiFetch(`/api/projects/${activeProject.id}/db-targets`, {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), environment, ...reach, defaultSchema: schema.trim() || "public", maxLeaseTtlSeconds: Number(maxTtl) }),
      });
      await reloadProjects();
      await queryClient.invalidateQueries({ queryKey: ["connectors", activeProject.id] });
      notify("ok", via === "direct" ? `Registered ${name.trim()}. Its admin connection is stored encrypted.`
        : `Registered ${name.trim()} through ${chosen?.name}. Its admin password stays on the connector.`);
      close();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal open={open} onClose={close} onSubmit={() => void submit()} busy={busy} disabled={!name.trim() || !ready} size="md"
      title="Register a database" submitLabel="Register database"
      description={via === "direct"
        ? "AegisLease connects once to check the connection, then stores it encrypted. It uses this login only to create and remove temporary logins."
        : "The connector checks the database and runs every login change beside it. AegisLease never sees the admin password."}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">Name<input required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="orders-prod-replica" pattern="[A-Za-z0-9_\-]{2,64}" title="2–64 letters, digits, _ or -" className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} /></label>
        <ConsoleSelect label="Environment" value={environment} onChange={setEnvironment} options={ENV_OPTIONS} />
      </div>
      <div className="space-y-1.5">
        <div className="text-console-ink-2">How AegisLease reaches it</div>
        <Segmented label="How AegisLease reaches it" value={via} onChange={setVia} options={[
          { id: "direct", label: "Direct connection" }, { id: "connector", label: "Through a connector" },
        ]} />
      </div>
      {via === "direct" ? (
        <label className="block">Admin connection URL
          <input required type="password" autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="postgresql://aegis_connector:…@db.internal:5432/orders" className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
          <span className="mt-1 block text-xs text-console-ink-3">Use a role with CREATEROLE, not a superuser. Hidden as you type.</span>
        </label>
      ) : enrolled.length ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <ConsoleSelect label="Connector" value={connectorId} onChange={(v) => { setConnectorId(v); setConnectorDatabase(""); }}
            options={enrolled.map((c) => ({ id: c.id, textValue: c.name, disabled: c.status !== "ONLINE",
              label: <span className="flex items-center gap-2"><span className="font-console-mono text-xs">{c.name}</span>{c.status !== "ONLINE" && <span className="text-xs text-console-ink-3">offline</span>}</span> }))} />
          <ConsoleSelect label="Database on the connector" value={connectorDatabase} onChange={setConnectorDatabase}
            placeholder={chosen ? (free.length ? "Select…" : "All registered") : "Pick a connector"}
            options={free.map((d) => ({ id: d.key, textValue: d.key, label: <span className="font-console-mono text-xs">{d.key}</span>, hint: new URL(d.clientUrl).host }))} />
        </div>
      ) : (
        <p className="rounded-lg border border-console-line px-3 py-2.5 text-xs text-console-ink-3">
          No enrolled connectors yet. Add one under Connectors on this page, then come back.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">Default schema<input value={schema} onChange={(e) => setSchema(e.target.value)} className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} /></label>
        <ConsoleSelect label="Longest lease" value={maxTtl} onChange={setMaxTtl}
          options={[900, 3600, 4 * 3600, 12 * 3600, 86400].map((s) => ({ id: String(s), textValue: formatLength(s), label: formatLength(s) }))} />
      </div>
    </FormModal>
  );
}

function AssignDialog({ target, onClose }: { target: DatabaseTargetSummary | null; onClose: () => void }) {
  const { activeProject, notify, reloadProjects } = useConsole();
  const [environment, setEnvironment] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setEnvironment(""), [target]);
  const submit = async () => {
    if (!activeProject || !target || !environment) return;
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${activeProject.id}/db-targets/${target.id}/assign-environment`, { method: "POST", body: JSON.stringify({ environment }) });
      await reloadProjects();
      notify("ok", `${target.name} now belongs to ${ENV_LABEL[environment as EnvironmentName]}.`);
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal open={!!target} onClose={onClose} onSubmit={() => void submit()} busy={busy} disabled={!environment}
      title={`Assign ${target?.name ?? ""} to an environment`} submitLabel="Assign"
      description="Leases are only issued on databases that belong to an environment. This can't be changed later.">
      <ConsoleSelect label="Environment" value={environment} onChange={setEnvironment} options={ENV_OPTIONS} />
    </FormModal>
  );
}

function RolesDialog({ target, onClose }: { target: DatabaseTargetSummary | null; onClose: () => void }) {
  const { activeProject, notify, reloadProjects } = useConsole();
  const [roles, setRoles] = useState<DatabaseTargetRoleRecord[]>([]);
  const [draft, setDraft] = useState("");
  const [draftAccess, setDraftAccess] = useState<LeaseScope>("READ_ONLY");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setRoles(target?.roles ?? []); setDraft(""); setDraftAccess("READ_ONLY"); }, [target]);

  const add = () => {
    const name = draft.trim();
    if (!name || roles.some((r) => r.roleName === name)) return;
    setRoles((rs) => [...rs, { roleName: name, access: draftAccess, description: null }]);
    setDraft("");
  };

  const save = async () => {
    if (!activeProject || !target) return;
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${activeProject.id}/db-targets/${target.id}/roles`, {
        method: "PUT",
        body: JSON.stringify({ roles: roles.map((r) => ({ roleName: r.roleName, access: r.access, ...(r.description && { description: r.description }) })) }),
      });
      await reloadProjects();
      notify("ok", `Saved approved roles for ${target.name}.`);
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const accessOptions = [
    { id: "READ_ONLY", textValue: "Read only", label: "Read only" },
    { id: "READ_WRITE", textValue: "Read & write", label: "Read & write" },
  ];

  return (
    <FormModal open={!!target} onClose={onClose} onSubmit={() => void save()} busy={busy} size="md"
      title={`Approved roles on ${target?.name ?? ""}`} submitLabel="Save roles"
      description="Leases can be granted one of these existing roles instead of the built-in read or write scope. Mark what each role can do: write roles follow the same approval rules as write leases.">
      {roles.length ? (
        <ul className="divide-y divide-console-line rounded-lg border border-console-line-strong">
          {roles.map((r) => (
            <li key={r.roleName} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-console-mono text-xs">{r.roleName}</span>
              <ConsoleSelect hideLabel label={`Access for ${r.roleName}`} value={r.access} className="w-36"
                onChange={(v) => setRoles((rs) => rs.map((x) => (x.roleName === r.roleName ? { ...x, access: v as LeaseScope } : x)))} options={accessOptions} />
              <button type="button" aria-label={`Remove ${r.roleName}`} onClick={() => setRoles((rs) => rs.filter((x) => x.roleName !== r.roleName))}
                className="grid h-7 w-7 place-items-center rounded-md text-console-ink-3 hover:bg-white/5 hover:text-[var(--al-red)]">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed border-console-line-strong px-4 py-5 text-center text-console-ink-3">No roles approved. Leases use the built-in scopes.</p>
      )}
      <div className="flex items-end gap-2">
        <label className="block flex-1">Role name
          <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
            placeholder="analytics_ro" className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
        </label>
        <ConsoleSelect label="Access" value={draftAccess} onChange={(v) => setDraftAccess(v as LeaseScope)} options={accessOptions} className="w-36" />
        <Button type="button" variant="secondary" size="sm" className="h-9" onPress={add} isDisabled={!draft.trim()}><Plus className="h-3.5 w-3.5" />Add</Button>
      </div>
      <p className="text-xs text-console-ink-3">When you save, AegisLease checks each new role on the database: it must exist, must not have superuser, CREATEROLE, replication or row-security bypass (directly or inherited), and the admin connection must be able to grant it.</p>
    </FormModal>
  );
}
