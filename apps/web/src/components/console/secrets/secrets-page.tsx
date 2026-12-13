"use client";

import { EmptyMark } from "../empty-mark";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Dropdown, Tooltip } from "@heroui/react";
import { ChevronDown, Copy, Download, Ellipsis, Eye, EyeOff, History, Plus, RotateCw, Search, Upload } from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import { useServerNow } from "@/lib/server-clock";
import type { PersonalOverrideRecord, SecretMetadata } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { ENV_LABEL, timeAgo } from "../leases/lease-model";
import { PageHeader } from "../section-page";
import { ConsoleSelect, EnvDot, fieldClass, Segmented } from "../ui";
import { ImportDialog, OverrideDialog, SecretDialog } from "./secret-dialogs";
import { EnvironmentSettings } from "./environment-settings";
import { currentVersionOf, latestVersionOf, useOverrides, useSecretAccess, useSecrets, useSecretsRefresh } from "./use-secrets";

const th = "px-4 py-2.5 text-left text-xs font-medium text-console-ink-3";
const td = "px-4 py-3 align-top";
const HIDE_AFTER_MS = 30_000;
const MASK = "••••••••••••";
const iconBtn = "h-7 w-7 min-w-7 text-console-ink-3 hover:text-console-ink";

type View = "shared" | "mine";
const slot = (id: string, version?: number) => `${id}@${version ?? "current"}`;

/** Fetches values only on demand. Each fetch is audited by the API, and shown values hide again after 30 seconds. */
function useReveal(env: EnvironmentName) {
  const { activeProject, notify } = useConsole();
  const [shown, setShown] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const hide = useCallback((k: string) => {
    clearTimeout(timers.current.get(k));
    timers.current.delete(k);
    setShown((s) => { const n = { ...s }; delete n[k]; return n; });
  }, []);
  // Nothing revealed carries over to another environment or project.
  useEffect(() => {
    const t = timers.current;
    t.forEach(clearTimeout);
    t.clear();
    setShown({});
    return () => t.forEach(clearTimeout);
  }, [env, activeProject?.id]);

  const fetchValue = async (id: string, version?: number) => {
    const k = slot(id, version);
    setBusy((b) => ({ ...b, [k]: true }));
    try {
      return (await apiFetch<{ value: string }>(`/api/secrets/${id}/reveal${version ? `?version=${version}` : ""}`)).value;
    } finally {
      setBusy((b) => ({ ...b, [k]: false }));
    }
  };
  const show = (k: string, value: string) => {
    setShown((s) => ({ ...s, [k]: value }));
    clearTimeout(timers.current.get(k));
    timers.current.set(k, setTimeout(() => hide(k), HIDE_AFTER_MS));
  };

  const toggle = async (id: string, version?: number) => {
    const k = slot(id, version);
    if (k in shown) return hide(k);
    try { show(k, await fetchValue(id, version)); } catch (err) { notify("err", (err as Error).message); }
  };
  const copy = async (id: string, key: string, version?: number) => {
    const k = slot(id, version);
    let value = shown[k];
    try {
      value ??= await fetchValue(id, version);
    } catch (err) {
      return notify("err", (err as Error).message);
    }
    try {
      await navigator.clipboard.writeText(value);
      notify("ok", `Copied ${key}${version ? ` v${version}` : ""}`);
    } catch {
      show(k, value);
      notify("err", "Your browser blocked the clipboard, so the value is shown instead.");
    }
  };
  return { shown, busy, toggle, copy };
}

export function SecretsPage() {
  const { activeProject, env } = useConsole();
  const now = useServerNow(60_000);
  const secrets = useSecrets(env);
  const overrides = useOverrides(env);
  const { canUse } = useSecretAccess(env);
  const reveal = useReveal(env);
  const [view, setView] = useState<View>("shared");
  const [search, setSearch] = useState("");
  // ?q= (links such as the Drift page's "open this key") is read once after mount.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q");
    if (q) setSearch(q);
  }, []);
  const [folder, setFolder] = useState("");
  const [openHistory, setOpenHistory] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ kind: "add" | "import" | "override" } | { kind: "edit" | "delete"; secret: SecretMetadata } | { kind: "override"; key: string } | null>(null);

  useEffect(() => { setOpenHistory(null); setFolder(""); }, [env, activeProject?.id]);

  const all = useMemo(() => secrets.data ?? [], [secrets.data]);
  const mine = useMemo(() => overrides.data ?? [], [overrides.data]);
  const overridden = useMemo(() => new Set(mine.map((o) => o.key)), [mine]);
  const folders = useMemo(() => [...new Set(all.map((s) => s.folder).filter((f): f is string => !!f))].sort(), [all]);
  const q = search.trim().toLowerCase();
  const shown = all.filter((s) =>
    (!folder || s.folder === folder || s.folder?.startsWith(`${folder}/`)) &&
    (!q || s.key.toLowerCase().includes(q) || s.folder?.toLowerCase().includes(q) || s.tags.some((t) => t.toLowerCase().includes(q))));

  if (!activeProject) {
    return (
      <>
        <PageHeader id="vault" />
        <p className="rounded-xl border border-dashed border-console-line-strong px-6 py-14 text-center text-console-ink-3">Create or pick a project to store secrets.</p>
      </>
    );
  }

  const close = () => setDialog(null);
  return (
    <>
      <PageHeader id="vault" actions={canUse && (
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onPress={() => setDialog({ kind: "import" })}><Upload className="h-3.5 w-3.5" />Import .env</Button>
          <ExportMenu env={env} disabled={!all.length} />
          <Button size="sm" variant="primary" onPress={() => setDialog({ kind: "add" })}><Plus className="h-3.5 w-3.5" />Add secret</Button>
        </div>
      )} />

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented label="Which values" value={view} onChange={setView} options={[
          { id: "shared", label: "Shared", count: all.length },
          { id: "mine", label: "My overrides", count: mine.length },
        ]} />
        {view === "shared" && (
          <>
            <label className="relative">
              <span className="sr-only">Search secrets</span>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-console-ink-3" aria-hidden />
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Key, folder or tag" className={`${fieldClass} h-8 w-56 pl-8 text-[13px]`} />
            </label>
            {folders.length > 0 && (
              <ConsoleSelect label="Folder" hideLabel value={folder || "__all"} onChange={(v) => setFolder(v === "__all" ? "" : v)} className="w-44 [&_button]:h-8"
                options={[{ id: "__all", textValue: "All folders", label: "All folders" }, ...folders.map((f) => ({ id: f, textValue: f, label: <span className="font-console-mono text-xs">{f}</span> }))]} />
            )}
          </>
        )}
        {view === "mine" && canUse && (
          <Button size="sm" variant="secondary" onPress={() => setDialog({ kind: "override" })}><Plus className="h-3.5 w-3.5" />Add override</Button>
        )}
        <span className="ml-auto flex items-center gap-2 text-xs text-console-ink-3"><EnvDot env={env} />{ENV_LABEL[env]}</span>
      </div>

      <div className="overflow-hidden console-card">
        {view === "shared" ? (
          secrets.isLoading ? <Loading label="Loading secrets" />
            : secrets.isError ? <LoadError what="Secrets" retry={() => void secrets.refetch()} />
              : !all.length ? (
                <div className="px-6 py-9 text-center">
                  <EmptyMark kind="tokens" />
                  <p className="text-console-ink-2">No secrets in {ENV_LABEL[env]} yet.</p>
                  {canUse && (
                    <div className="mt-4 flex justify-center gap-2">
                      <Button size="sm" variant="secondary" onPress={() => setDialog({ kind: "import" })}><Upload className="h-3.5 w-3.5" />Import .env</Button>
                      <Button size="sm" variant="primary" onPress={() => setDialog({ kind: "add" })}><Plus className="h-3.5 w-3.5" />Add secret</Button>
                    </div>
                  )}
                </div>
              ) : !shown.length ? (
                <p className="px-6 py-12 text-center text-console-ink-3">No secrets match these filters.</p>
              ) : (
                <div className="relative overflow-x-auto">
                  <table className="w-full border-collapse text-[13px]" aria-label={`Secrets in ${ENV_LABEL[env]}`}>
                    <thead>
                      <tr className="border-b border-console-line">
                        <th scope="col" className={th}>Key</th>
                        <th scope="col" className={th}>Value</th>
                        <th scope="col" className={`${th} hidden md:table-cell`}>Version</th>
                        <th scope="col" className={`${th} hidden lg:table-cell`}>Changed</th>
                        <th scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((s) => (
                        <Fragment key={s.id}>
                          <SecretRow secret={s} now={now} canUse={canUse} overridden={overridden.has(s.key)} reveal={reveal}
                            historyOpen={openHistory === s.id} onHistory={() => setOpenHistory((h) => (h === s.id ? null : s.id))}
                            onEdit={() => setDialog({ kind: "edit", secret: s })} onDelete={() => setDialog({ kind: "delete", secret: s })}
                            onOverride={() => setDialog({ kind: "override", key: s.key })} />
                          {openHistory === s.id && <HistoryRow secret={s} now={now} canUse={canUse} reveal={reveal} />}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
        ) : (
          <Overrides overrides={mine} shared={all} now={now} canUse={canUse} isLoading={overrides.isLoading} isError={overrides.isError}
            retry={() => void overrides.refetch()} onReplace={(key) => setDialog({ kind: "override", key })} />
        )}
      </div>
      <p className="mt-3 text-xs text-console-ink-3">
        {canUse
          ? "Values are fetched only when you reveal or copy them, each fetch is recorded in the audit log, and shown values hide again after 30 seconds."
          : `You can see names and history here. Values in ${ENV_LABEL[env]} need ${env === "prod" ? "an admin" : "a developer"} role.`}
      </p>

      <EnvironmentSettings env={env} />

      <SecretDialog env={env} existing={all} open={dialog?.kind === "add" || dialog?.kind === "edit"} editing={dialog?.kind === "edit" ? dialog.secret : null} onClose={close} />
      <ImportDialog env={env} existing={all} open={dialog?.kind === "import"} onClose={close} />
      <OverrideDialog env={env} sharedKeys={all.map((s) => s.key)} open={dialog?.kind === "override"} initialKey={dialog && "key" in dialog ? dialog.key : undefined} onClose={close} />
      <DeleteDialog env={env} secret={dialog?.kind === "delete" ? dialog.secret : null} onClose={close} />
    </>
  );
}

type Reveal = ReturnType<typeof useReveal>;

function SecretRow({ secret: s, now, canUse, overridden, reveal, historyOpen, onHistory, onEdit, onDelete, onOverride }: {
  secret: SecretMetadata; now: number; canUse: boolean; overridden: boolean; reveal: Reveal; historyOpen: boolean;
  onHistory: () => void; onEdit: () => void; onDelete: () => void; onOverride: () => void;
}) {
  const current = currentVersionOf(s);
  const latest = latestVersionOf(s);
  return (
    <tr className={`border-b border-console-line hover:bg-white/[0.025] ${historyOpen ? "bg-white/[0.015]" : ""}`}>
      <td className={`${td} max-w-[11rem] sm:max-w-[18rem]`}>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="max-w-full truncate font-console-mono text-xs font-medium text-console-ink" title={s.key}>{s.key}</span>
          {overridden && (
            <Tooltip delay={300}>
              <Tooltip.Trigger className="inline-flex h-5 shrink-0 items-center rounded-md bg-[var(--al-accent)]/10 px-1.5 text-[11px] font-medium leading-none text-[var(--al-accent)] ring-1 ring-inset ring-[var(--al-accent)]/25">Your override</Tooltip.Trigger>
              <Tooltip.Content>Your own CLI runs use your value instead of this one.</Tooltip.Content>
            </Tooltip>
          )}
        </span>
        {(s.folder || s.tags.length > 0) && (
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-console-ink-3">
            {s.folder && <span className="font-console-mono">{s.folder}/</span>}
            {s.tags.map((t) => <span key={t} className="rounded bg-white/[0.05] px-1.5 py-px">{t}</span>)}
          </span>
        )}
      </td>
      <td className={td}><Value id={s.id} secretKey={s.key} canUse={canUse} reveal={reveal} /></td>
      <td className={`${td} hidden md:table-cell`}>
        <span className="tabular-nums text-console-ink">v{s.currentVersion}</span>
        {s.currentVersion < latest && <span className="mt-0.5 block text-xs text-brand-amber">Switched back from v{latest}</span>}
      </td>
      <td className={`${td} hidden lg:table-cell`}>
        <span className="text-console-ink-2">{timeAgo(s.updatedAt, now)}</span>
        {current && <span className="mt-0.5 block max-w-[14rem] truncate text-xs text-console-ink-3" title={current.createdBy}>v{current.version} by {current.createdBy}</span>}
      </td>
      <td className={`${td} whitespace-nowrap text-right`}>
        <span className="inline-flex items-center gap-1">
          <button type="button" aria-expanded={historyOpen} onClick={onHistory}
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-console-ink-3 hover:bg-white/5 hover:text-console-ink">
            <History className="h-3.5 w-3.5" aria-hidden /><span className="hidden sm:inline">History</span><span className="sr-only sm:hidden">History of {s.key}</span>
            <span className="tabular-nums text-console-ink-3">{s.versions.length}</span>
          </button>
          {canUse && (
            <Dropdown>
              <Dropdown.Trigger aria-label={`More for ${s.key}`} className="grid h-7 w-7 place-items-center rounded-md text-console-ink-3 outline-none hover:bg-white/5 hover:text-console-ink data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-[var(--al-accent)]">
                <Ellipsis className="h-4 w-4" />
              </Dropdown.Trigger>
              <Dropdown.Popover placement="bottom end" className="min-w-52 font-console">
                <Dropdown.Menu aria-label={`Actions for ${s.key}`} onAction={(k) => (k === "edit" ? onEdit() : k === "override" ? onOverride() : onDelete())}>
                  <Dropdown.Item id="edit" textValue="New value">New value…</Dropdown.Item>
                  <Dropdown.Item id="override" textValue="Use my own value">{overridden ? "Change my override…" : "Use my own value…"}</Dropdown.Item>
                  <Dropdown.Item id="delete" textValue="Delete" className="text-[var(--al-red)]">Delete…</Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          )}
        </span>
      </td>
    </tr>
  );
}

function Value({ id, secretKey, version, canUse, reveal }: { id: string; secretKey: string; version?: number; canUse: boolean; reveal: Reveal }) {
  const k = slot(id, version);
  const value = reveal.shown[k];
  const busy = reveal.busy[k];
  const label = `${secretKey}${version ? ` v${version}` : ""}`;
  return (
    <span className="flex min-w-0 items-start gap-1">
      <span aria-hidden={value === undefined} className={`min-w-0 flex-1 pt-1 font-console-mono text-xs ${value !== undefined ? "line-clamp-3 break-all text-console-ink" : "hidden select-none text-console-ink-3 sm:block"}`}>
        {value !== undefined ? value : MASK}
      </span>
      {canUse && (
        <span className="-mt-0.5 inline-flex shrink-0">
          <Tooltip delay={300}>
            <Button isIconOnly size="sm" variant="ghost" className={iconBtn} isDisabled={busy} onPress={() => void reveal.toggle(id, version)}
              aria-label={value !== undefined ? `Hide ${label}` : `Reveal ${label}`}>
              {busy ? <RotateCw className="h-3.5 w-3.5 animate-spin" /> : value !== undefined ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </Button>
            <Tooltip.Content>{value !== undefined ? "Hide" : "Reveal (audited)"}</Tooltip.Content>
          </Tooltip>
          <Tooltip delay={300}>
            <Button isIconOnly size="sm" variant="ghost" className={iconBtn} isDisabled={busy} onPress={() => void reveal.copy(id, secretKey, version)} aria-label={`Copy ${label}`}>
              <Copy className="h-3.5 w-3.5" />
            </Button>
            <Tooltip.Content>Copy (audited)</Tooltip.Content>
          </Tooltip>
        </span>
      )}
    </span>
  );
}

function HistoryRow({ secret: s, now, canUse, reveal }: { secret: SecretMetadata; now: number; canUse: boolean; reveal: Reveal }) {
  const { notify } = useConsole();
  const refresh = useSecretsRefresh();
  const [confirm, setConfirm] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => {
    if (confirm === null) return;
    const t = setTimeout(() => setConfirm(null), 5000);
    return () => clearTimeout(t);
  }, [confirm]);

  const makeCurrent = async (version: number) => {
    setConfirm(null);
    setBusy(version);
    try {
      await apiFetch(`/api/secrets/${s.id}/rollback`, { method: "POST", body: JSON.stringify({ targetVersion: version }) });
      await refresh();
      notify("ok", `${s.key} is back on v${version}`);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const versions = [...s.versions].sort((a, b) => b.version - a.version);
  return (
    <tr className="border-b border-console-line bg-black/20">
      <td colSpan={5} className="px-4 pb-4 pt-2">
        <ol aria-label={`Versions of ${s.key}`} className="divide-y divide-console-line rounded-lg border border-console-line">
          {versions.map((v) => {
            const isCurrent = v.version === s.currentVersion;
            return (
              <li key={v.id} className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-start gap-3 px-3 py-2 sm:grid-cols-[3.5rem_minmax(0,14rem)_minmax(0,1fr)_auto]">
                <span className="pt-1 tabular-nums text-console-ink">v{v.version}</span>
                <span className="hidden min-w-0 pt-1 text-xs text-console-ink-3 sm:block">
                  <span className="block truncate" title={v.createdBy}>{v.createdBy}</span>
                  {timeAgo(v.createdAt, now)}
                </span>
                <Value id={s.id} secretKey={s.key} version={v.version} canUse={canUse} reveal={reveal} />
                <span className="flex items-center justify-end pt-0.5">
                  {isCurrent ? (
                    <span className="px-2 text-xs text-[var(--al-green)]">Current</span>
                  ) : canUse && (
                    confirm === v.version ? (
                      <button type="button" onClick={() => void makeCurrent(v.version)} className="h-7 rounded-md bg-[var(--al-accent)] px-2.5 text-xs font-medium text-black hover:brightness-110">
                        Switch to v{v.version}
                      </button>
                    ) : (
                      <button type="button" disabled={busy !== null} onClick={() => setConfirm(v.version)}
                        className="h-7 rounded-md px-2.5 text-xs text-console-ink-2 hover:bg-white/5 hover:text-console-ink disabled:opacity-50">
                        {busy === v.version ? "Switching…" : "Make current"}
                      </button>
                    )
                  )}
                </span>
              </li>
            );
          })}
        </ol>
        {canUse && versions.length > 1 && (
          <p className="mt-2 text-xs text-console-ink-3">Making an older version current keeps every version. Apps get it the next time they fetch secrets.</p>
        )}
      </td>
    </tr>
  );
}

function Overrides({ overrides, shared, now, canUse, isLoading, isError, retry, onReplace }: {
  overrides: PersonalOverrideRecord[]; shared: SecretMetadata[]; now: number; canUse: boolean;
  isLoading: boolean; isError: boolean; retry: () => void; onReplace: (key: string) => void;
}) {
  const { env, notify } = useConsole();
  const refresh = useSecretsRefresh();
  const [busy, setBusy] = useState<string | null>(null);
  const byKey = new Map(shared.map((s) => [s.key, s]));

  const remove = async (o: PersonalOverrideRecord) => {
    setBusy(o.id);
    try {
      await apiFetch(`/api/secrets/personal-overrides/${o.id}`, { method: "DELETE" });
      await refresh();
      notify("ok", `Removed your ${o.key} override`);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (isLoading) return <Loading label="Loading overrides" />;
  if (isError) return <LoadError what="Your overrides" retry={retry} />;
  if (!overrides.length) {
    return (
      <div className="px-6 py-12 text-center">
        <p className="text-console-ink-2">You have no overrides in {ENV_LABEL[env]}.</p>
        <p className="mx-auto mt-1 max-w-md text-console-ink-3">
          An override is your own value for a key, such as a local database URL. Only your own <span className="font-console-mono text-xs">aegislease run</span> and <span className="font-console-mono text-xs">export</span> use it.
        </p>
      </div>
    );
  }
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse text-[13px]" aria-label={`Your overrides in ${ENV_LABEL[env]}`}>
        <thead>
          <tr className="border-b border-console-line">
            <th scope="col" className={th}>Key</th>
            <th scope="col" className={th}>Instead of</th>
            <th scope="col" className={`${th} hidden md:table-cell`}>Set</th>
            <th scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {overrides.map((o) => {
            const s = byKey.get(o.key);
            return (
              <tr key={o.id} className="border-b border-console-line last:border-b-0">
                <td className={`${td} font-console-mono text-xs font-medium text-console-ink`}>{o.key}</td>
                <td className={`${td} text-console-ink-2`}>{s ? <>Shared v{s.currentVersion}</> : <span className="text-console-ink-3">No shared value, only you get this key</span>}</td>
                <td className={`${td} hidden text-console-ink-2 md:table-cell`}>{timeAgo(o.updatedAt, now)}</td>
                <td className={`${td} whitespace-nowrap text-right`}>
                  {canUse && (
                    <span className="inline-flex items-center gap-1">
                      <button type="button" onClick={() => onReplace(o.key)} className="h-7 rounded-md px-2.5 text-xs text-console-ink-2 hover:bg-white/5 hover:text-console-ink">Replace</button>
                      <button type="button" disabled={busy === o.id} onClick={() => void remove(o)}
                        className="h-7 rounded-md px-2.5 text-xs text-[var(--al-red)] hover:bg-[var(--al-red)]/10 disabled:opacity-50">{busy === o.id ? "Removing…" : "Remove"}</button>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ExportMenu({ env, disabled }: { env: EnvironmentName; disabled: boolean }) {
  const { activeProject, notify } = useConsole();
  const run = async (format: "dotenv" | "json") => {
    if (!activeProject) return;
    try {
      const r = await apiFetch<{ dotenv?: string; secrets: Record<string, string>; secretCount: number }>(
        `/api/projects/${activeProject.id}/environments/${env}/export?format=${format}`,
      );
      const text = format === "dotenv" ? r.dotenv ?? "" : `${JSON.stringify(r.secrets, null, 2)}\n`;
      const url = URL.createObjectURL(new Blob([text], { type: format === "dotenv" ? "text/plain;charset=utf-8" : "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${activeProject.name}.${env}.${format === "dotenv" ? "env" : "json"}`;
      a.click();
      URL.revokeObjectURL(url);
      notify("ok", `Downloaded ${r.secretCount} ${ENV_LABEL[env]} secrets`);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };
  return (
    <Dropdown>
      <Dropdown.Trigger isDisabled={disabled} aria-label="Export"
        className="button button--secondary button--sm inline-flex flex-row items-center gap-1.5 whitespace-nowrap">
        <Download className="h-3.5 w-3.5" aria-hidden />Export<ChevronDown className="h-3.5 w-3.5 text-console-ink-3" aria-hidden />
      </Dropdown.Trigger>
      <Dropdown.Popover placement="bottom end" className="min-w-64 font-console">
        <Dropdown.Menu aria-label="Export format" onAction={(k) => void run(k as "dotenv" | "json")}>
          <Dropdown.Item id="dotenv" textValue=".env file">
            <span className="block">.env file</span>
            <span className="block text-xs text-console-ink-3">References like ${"{API_HOST}"} filled in</span>
          </Dropdown.Item>
          <Dropdown.Item id="json" textValue="JSON">
            <span className="block">JSON</span>
            <span className="block text-xs text-console-ink-3">One object, key to value</span>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

function DeleteDialog({ env, secret, onClose }: { env: EnvironmentName; secret: SecretMetadata | null; onClose: () => void }) {
  const { notify } = useConsole();
  const refresh = useSecretsRefresh();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setTyped(""), [secret]);
  const mustType = env === "prod";

  const submit = async () => {
    if (!secret || (mustType && typed !== secret.key)) return;
    setBusy(true);
    try {
      await apiFetch(`/api/secrets/${secret.id}`, { method: "DELETE" });
      await refresh();
      notify("ok", `Deleted ${secret.key} from ${ENV_LABEL[env]}`);
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const n = secret?.versions.length ?? 0;
  return (
    <FormModal open={!!secret} onClose={onClose} onSubmit={() => void submit()} busy={busy} busyLabel="Deleting…" danger
      disabled={mustType && typed !== secret?.key}
      title={`Delete ${secret?.key ?? ""} from ${ENV_LABEL[env]}?`} submitLabel="Delete secret"
      description={`${n === 1 ? "Its only version is" : `All ${n} versions are`} deleted for good. Apps that read it stop getting it the next time they fetch secrets.`}>
      {mustType && secret && (
        <label className="block">Type <span className="font-console-mono text-console-ink">{secret.key}</span> to confirm
          <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} autoComplete="off" className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
        </label>
      )}
    </FormModal>
  );
}

function Loading({ label }: { label: string }) {
  return <div className="space-y-px" role="status" aria-label={label}>{[0, 1, 2, 3].map((i) => <div key={i} className="h-14 animate-pulse bg-white/[0.02]" />)}</div>;
}

function LoadError({ what, retry }: { what: string; retry: () => void }) {
  return (
    <p role="alert" className="px-4 py-10 text-center text-console-ink-2">
      {what} could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={retry}>Try again</button>
    </p>
  );
}
