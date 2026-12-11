"use client";

import { useEffect, useState } from "react";
import { Button, Dropdown } from "@heroui/react";
import { Database, Ellipsis, Plus, Trash2 } from "lucide-react";
import type { EnvironmentName, LeaseScope } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import type { DatabaseTargetRoleRecord, DatabaseTargetSummary, LeaseRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { ConsoleSelect, EnvDot, fieldClass, Tag } from "../ui";
import { DrillDialog } from "./drill-dialog";
import { ENV_LABEL, formatLength, isLive, timeAgo } from "./lease-model";

const th = "px-4 py-2.5 text-left text-xs font-medium text-console-ink-3";
const td = "px-4 py-3 align-middle";
const ENV_OPTIONS = (["prod", "staging", "dev"] as EnvironmentName[]).map((e) => ({
  id: e, textValue: ENV_LABEL[e], label: <span className="flex items-center gap-2"><EnvDot env={e} />{ENV_LABEL[e]}</span>,
}));

export function DatabasesTable({ targets, leases, onIssue }: {
  targets: DatabaseTargetSummary[]; leases: LeaseRecord[]; onIssue: (targetId: string) => void;
}) {
  const { canManage, activeProject, notify, reloadProjects } = useConsole();
  const [rolesFor, setRolesFor] = useState<DatabaseTargetSummary | null>(null);
  const [assignFor, setAssignFor] = useState<DatabaseTargetSummary | null>(null);
  const [drillFor, setDrillFor] = useState<DatabaseTargetSummary | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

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

  const live = (id: string) => leases.filter((l) => l.databaseTargetId === id && isLive(l)).length;
  const visible = targets.filter((t) => !t.isSandbox);
  if (!visible.length) {
    return (
      <div className="flex flex-col items-center px-6 py-14 text-center">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/[0.04] text-console-ink-2"><Database className="h-5 w-5" /></span>
        <p className="mt-3 font-medium">No databases yet</p>
        <p className="mt-1 max-w-sm text-console-ink-3">Register a PostgreSQL database with an admin connection. AegisLease stores it encrypted and uses it to create and remove temporary logins.</p>
      </div>
    );
  }

  return (
    <>
      <div className="relative overflow-x-auto">
        <table className="w-full border-collapse text-[13px]" aria-label="Databases">
          <thead>
            <tr className="border-b border-console-line">
              <th scope="col" className={th}>Database</th>
              <th scope="col" className={th}>Environment</th>
              <th scope="col" className={`${th} hidden md:table-cell`}>Longest lease</th>
              <th scope="col" className={`${th} hidden md:table-cell`}>Approved roles</th>
              <th scope="col" className={`${th} hidden lg:table-cell`}>Revocation drill</th>
              <th scope="col" className={`${th} text-right`}>Live leases</th>
              <th scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((t) => {
              const n = live(t.id);
              return (
                <tr key={t.id} className="border-b border-console-line last:border-b-0 hover:bg-white/[0.025]">
                  <td className={td}>
                    <span className="block font-console-mono text-xs text-console-ink">{t.name}</span>
                    <span className="block text-xs text-console-ink-3">PostgreSQL · schema {t.defaultSchema}</span>
                  </td>
                  <td className={td}>
                    {t.disconnectRequestedAt ? <span className="text-brand-amber">Disconnecting</span>
                      : t.environmentName ? <span className="flex items-center gap-2 text-console-ink-2"><EnvDot env={t.environmentName} />{ENV_LABEL[t.environmentName]}</span>
                        : canManage ? <button type="button" onClick={() => setAssignFor(t)} className="text-brand-amber hover:underline">Assign environment</button>
                          : <span className="text-console-ink-3">Not assigned</span>}
                  </td>
                  <td className={`${td} hidden text-console-ink-2 md:table-cell`}>{formatLength(t.maxLeaseTtlSeconds)}</td>
                  <td className={`${td} hidden md:table-cell`}>
                    {t.roles?.length ? (
                      <span className="flex flex-wrap gap-1">
                        {t.roles.slice(0, 3).map((r) => <span key={r.roleName} className="rounded border border-console-line-strong px-1.5 font-console-mono text-[11px] leading-5 text-console-ink-2">{r.roleName}</span>)}
                        {t.roles.length > 3 && <span className="text-xs text-console-ink-3">+{t.roles.length - 3}</span>}
                      </span>
                    ) : <span className="text-console-ink-3">Built-in scopes only</span>}
                  </td>
                  <td className={`${td} hidden lg:table-cell`}><DrillStatus target={t} onOpen={() => setDrillFor(t)} /></td>
                  <td className={`${td} text-right tabular-nums ${n ? "text-console-ink" : "text-console-ink-3"}`}>{n}</td>
                  <td className={`${td} whitespace-nowrap text-right`}>
                    <span className="inline-flex items-center gap-1">
                      {t.environmentName && !t.disconnectRequestedAt && (
                        <Button size="sm" variant="ghost" className="h-7 text-xs" onPress={() => onIssue(t.id)}>Issue lease</Button>
                      )}
                      {canManage && !t.disconnectRequestedAt && (
                        <Dropdown>
                          <Dropdown.Trigger aria-label={`More for ${t.name}`} className="grid h-7 w-7 place-items-center rounded-md text-console-ink-3 outline-none hover:bg-white/5 hover:text-console-ink data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-[var(--al-accent)]">
                            <Ellipsis className="h-4 w-4" />
                          </Dropdown.Trigger>
                          <Dropdown.Popover placement="bottom end" className="min-w-56 font-console">
                            <Dropdown.Menu aria-label={`Actions for ${t.name}`} onAction={(key) => (key === "roles" ? setRolesFor(t) : key === "drill" ? setDrillFor(t) : void rotate(t))}>
                              <Dropdown.Item id="roles" textValue="Approved roles">Approved roles…</Dropdown.Item>
                              {t.environmentName && <Dropdown.Item id="drill" textValue="Revocation drill">Revocation drill…</Dropdown.Item>}
                              <Dropdown.Item id="rotate" textValue="Rotate admin password" isDisabled={busy === t.id}>{busy === t.id ? "Rotating…" : "Rotate admin password"}</Dropdown.Item>
                            </Dropdown.Menu>
                          </Dropdown.Popover>
                        </Dropdown>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <RolesDialog target={rolesFor} onClose={() => setRolesFor(null)} />
      <AssignDialog target={assignFor} onClose={() => setAssignFor(null)} />
      <DrillDialog target={drillFor} onClose={() => setDrillFor(null)} />
    </>
  );
}

/** The last drill result, or whether drills are on. Opens the drill dialog. */
function DrillStatus({ target: t, onOpen }: { target: DatabaseTargetSummary; onOpen: () => void }) {
  if (!t.environmentName || t.disconnectRequestedAt) return <span className="text-console-ink-3">—</span>;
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
  const [name, setName] = useState("");
  const [environment, setEnvironment] = useState<string>(env);
  const [url, setUrl] = useState("");
  const [schema, setSchema] = useState("public");
  const [maxTtl, setMaxTtl] = useState("3600");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setEnvironment(env); }, [open, env]);
  const close = () => { onClose(); setName(""); setUrl(""); setSchema("public"); setMaxTtl("3600"); };

  const submit = async () => {
    if (!activeProject) return;
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${activeProject.id}/db-targets`, {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), environment, adminConnectionUrl: url.trim(), defaultSchema: schema.trim() || "public", maxLeaseTtlSeconds: Number(maxTtl) }),
      });
      await reloadProjects();
      notify("ok", `Registered ${name.trim()}. Its admin connection is stored encrypted.`);
      close();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal open={open} onClose={close} onSubmit={() => void submit()} busy={busy} disabled={!name.trim() || !url.trim()} size="md"
      title="Register a database" submitLabel="Register database"
      description="AegisLease connects once to check the connection, then stores it encrypted. It uses this login only to create and remove temporary logins.">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">Name<input required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="orders-prod-replica" pattern="[A-Za-z0-9_-]{2,64}" title="2–64 letters, digits, _ or -" className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} /></label>
        <ConsoleSelect label="Environment" value={environment} onChange={setEnvironment} options={ENV_OPTIONS} />
      </div>
      <label className="block">Admin connection URL
        <input required type="password" autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="postgresql://aegis_connector:…@db.internal:5432/orders" className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
        <span className="mt-1 block text-xs text-console-ink-3">Use a role with CREATEROLE, not a superuser. Hidden as you type.</span>
      </label>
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
