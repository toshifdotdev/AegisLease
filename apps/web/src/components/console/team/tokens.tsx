"use client";

import { EmptyMark } from "../empty-mark";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@heroui/react";
import type { EnvironmentName } from "@aegislease/shared";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import type { CliApiTokenRecord, ServiceTokenRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { ShownOnce, type ShownCredential } from "../credential-dialog";
import { FormModal } from "../form-modal";
import { ENV_LABEL, timeAgo } from "../leases/lease-model";
import { EnvDot, fieldClass, Holder, Segmented } from "../ui";
import { daysLeft, EXPIRY_CHOICES } from "./team-model";

const th = "px-4 py-2.5 text-left text-xs font-medium text-console-ink-3";
const td = "px-4 py-3 align-middle";
const ENVS: EnvironmentName[] = ["prod", "staging", "dev"];

type Revocable = { kind: "cli"; token: CliApiTokenRecord } | { kind: "service"; token: ServiceTokenRecord };

function Expiry({ at, now }: { at: string; now: number }) {
  const left = daysLeft(at, now);
  if (left <= 0) return <span className="text-console-ink-3">Expired</span>;
  return <span className={left <= 7 ? "text-brand-amber" : "text-console-ink-2"}>{left === 1 ? "Tomorrow" : `In ${left} days`}</span>;
}

function LastUsed({ at, now }: { at: string | null; now: number }) {
  return <span className="text-console-ink-2">{at ? timeAgo(at, now) : <span className="text-console-ink-3">Never</span>}</span>;
}

// ── CLI tokens ───────────────────────────────────────────────────────────────

export function useCliTokens() {
  const { activeOrg } = useConsole();
  return useQuery({
    queryKey: ["cli-tokens", activeOrg?.id],
    enabled: Boolean(activeOrg),
    queryFn: () => apiFetch<{ tokens: CliApiTokenRecord[] }>(`/api/orgs/${activeOrg!.id}/tokens`).then((r) => r.tokens ?? []),
  });
}

export function CliTokensPanel({ now, onRevoke }: { now: number; onRevoke: (r: Revocable) => void }) {
  const { profile, canManage } = useConsole();
  const tokens = useCliTokens();
  const list = tokens.data ?? [];
  return (
    <section role="tabpanel" aria-label="CLI tokens">
      <div className="overflow-hidden console-card">
        {tokens.isLoading ? (
          <div className="space-y-px" role="status" aria-label="Loading CLI tokens">{[0, 1].map((i) => <div key={i} className="h-14 animate-pulse bg-white/[0.02]" />)}</div>
        ) : tokens.isError ? (
          <p role="alert" className="px-4 py-10 text-center text-console-ink-2">CLI tokens could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void tokens.refetch()}>Try again</button></p>
        ) : !list.length ? (
          <p className="px-6 py-9 text-center text-console-ink-3"><EmptyMark kind="tokens" />No CLI tokens yet. Create one to use <span className="font-console-mono text-xs">aegislease run</span> on your machine.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse text-[13px]" aria-label="CLI tokens">
              <thead>
                <tr className="border-b border-console-line">
                  <th scope="col" className={th}>Token</th>
                  {canManage && <th scope="col" className={`${th} hidden md:table-cell`}>Belongs to</th>}
                  <th scope="col" className={`${th} hidden sm:table-cell`}>Last used</th>
                  <th scope="col" className={th}>Expires</th>
                  <th scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {list.map((t) => {
                  const mine = !t.user || t.user.id === profile.id;
                  return (
                    <tr key={t.id} className="border-b border-console-line last:border-b-0 hover:bg-white/[0.025]">
                      <td className={td}>
                        <span className="block text-console-ink">{t.name}</span>
                        <span className="block font-console-mono text-xs text-console-ink-3">{t.tokenPrefix}…</span>
                      </td>
                      {canManage && <td className={`${td} hidden md:table-cell`}>{t.user ? <Holder issuedTo={t.user.email} sub={mine ? "You" : t.user.name} /> : "—"}</td>}
                      <td className={`${td} hidden sm:table-cell`}><LastUsed at={t.lastUsedAt} now={now} /></td>
                      <td className={td}><Expiry at={t.expiresAt} now={now} /></td>
                      <td className={`${td} text-right`}>
                        {(mine || canManage) && (
                          <button type="button" onClick={() => onRevoke({ kind: "cli", token: t })} aria-label={`Revoke ${t.name}`}
                            className="h-7 rounded-md px-2.5 text-xs font-medium text-[var(--al-red)] hover:bg-[var(--al-red)]/10">Revoke</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-console-ink-3">
        A CLI token acts as you, with your role, in this workspace only. {canManage ? "Admins see everyone's tokens and can revoke any of them." : "Only you and admins can see yours."}
      </p>
    </section>
  );
}

export function CreateCliTokenDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeOrg, notify } = useConsole();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [days, setDays] = useState("90");
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<ShownCredential | null>(null);
  useEffect(() => { if (open) { setName(""); setDays("90"); setShown(null); } }, [open]);
  const valid = name.trim().length >= 2;

  const submit = async () => {
    if (!activeOrg || !valid) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ rawToken: string; name: string }>(`/api/orgs/${activeOrg.id}/tokens`, { method: "POST", body: JSON.stringify({ name: name.trim(), expiresInDays: Number(days) }) });
      await queryClient.invalidateQueries({ queryKey: ["cli-tokens", activeOrg.id] });
      setShown({
        title: "CLI token created",
        subtitle: `${r.name} acts as you in ${activeOrg.name} for ${days} days`,
        note: "Copy it now: it is shown once. Revoke it here if the machine is lost.",
        rows: [{ label: "Token", value: r.rawToken }, { label: "Sign in the CLI", value: `npx aegislease login --token ${r.rawToken} --url ${API_BASE_URL}` }],
      });
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={open} onOpenChange={(o) => !o && onClose()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="md">
          <Modal.Dialog aria-label={shown ? "CLI token created" : "Create a CLI token"} className="font-console">
            {shown ? <ShownOnce credential={shown} onDone={onClose} /> : (
              <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
                <Modal.Header className="flex flex-col items-start gap-1">
                  <Modal.Heading className="text-[15px] font-semibold">Create a CLI token</Modal.Heading>
                  <p className="text-[13px] text-console-ink-3">For <span className="font-console-mono text-console-ink-2">aegislease</span> on your own machine. It can do what your role can do here, nothing more. For CI, use a service token instead.</p>
                </Modal.Header>
                <Modal.Body className="space-y-5 py-4 text-[13px]">
                  <label className="block">Name
                    <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} maxLength={64} placeholder="work laptop" className={`mt-1.5 ${fieldClass}`} />
                  </label>
                  <div className="space-y-1.5">
                    <div className="text-console-ink-2">Expires after</div>
                    <Segmented label="Expires after" value={days} onChange={setDays} options={EXPIRY_CHOICES.map((d) => ({ id: String(d), label: d === 365 ? "1 year" : `${d} days` }))} />
                  </div>
                </Modal.Body>
                <Modal.Footer className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onPress={onClose}>Cancel</Button>
                  <Button type="submit" variant="primary" size="sm" isDisabled={busy || !valid}>{busy ? "Creating…" : "Create token"}</Button>
                </Modal.Footer>
              </form>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

// ── Service tokens ───────────────────────────────────────────────────────────

export function useServiceTokens() {
  const { activeProject } = useConsole();
  return useQuery({
    queryKey: ["service-tokens", activeProject?.id],
    enabled: Boolean(activeProject),
    queryFn: () => apiFetch<{ serviceTokens: ServiceTokenRecord[] }>(`/api/projects/${activeProject!.id}/service-tokens?limit=200`).then((r) => r.serviceTokens ?? []),
  });
}

/** Admins revoke any; developers revoke the non-production ones they created. */
export function useCanRevokeService() {
  const { profile, activeOrg, canManage } = useConsole();
  return (t: ServiceTokenRecord) => canManage || (activeOrg?.role === "DEVELOPER" && t.environmentName !== "prod" && t.createdBy?.id === profile.id);
}

export function ServiceTokensPanel({ now, onRevoke }: { now: number; onRevoke: (r: Revocable) => void }) {
  const { activeProject } = useConsole();
  const tokens = useServiceTokens();
  const canRevoke = useCanRevokeService();
  const [showEnded, setShowEnded] = useState(false);
  const all = tokens.data ?? [];
  const active = (t: ServiceTokenRecord) => !t.revokedAt && Date.parse(t.expiresAt) > now;
  const list = all.filter((t) => showEnded || active(t));
  const ended = all.length - all.filter(active).length;

  return (
    <section role="tabpanel" aria-label="Service tokens">
      <div className="mb-3 flex items-center gap-3">
        <span className="text-console-ink-2">For CI and servers in <span className="font-console-mono text-xs text-console-ink">{activeProject?.name}</span>. Each one reads a single environment.</span>
        {ended > 0 && (
          <label className="ml-auto flex cursor-pointer items-center gap-2 text-console-ink-2">
            <input type="checkbox" checked={showEnded} onChange={(e) => setShowEnded(e.target.checked)} className="h-4 w-4 accent-[var(--al-accent)]" />
            Show revoked and expired ({ended})
          </label>
        )}
      </div>
      <div className="overflow-hidden console-card">
        {tokens.isLoading ? (
          <div className="space-y-px" role="status" aria-label="Loading service tokens">{[0, 1].map((i) => <div key={i} className="h-14 animate-pulse bg-white/[0.02]" />)}</div>
        ) : tokens.isError ? (
          <p role="alert" className="px-4 py-10 text-center text-console-ink-2">Service tokens could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void tokens.refetch()}>Try again</button></p>
        ) : !list.length ? (
          <p className="px-6 py-9 text-center text-console-ink-3"><EmptyMark kind="tokens" />No live service tokens in this project.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse text-[13px]" aria-label="Service tokens">
              <thead>
                <tr className="border-b border-console-line">
                  <th scope="col" className={th}>Token</th>
                  <th scope="col" className={th}>Reads</th>
                  <th scope="col" className={`${th} hidden md:table-cell`}>Created by</th>
                  <th scope="col" className={`${th} hidden sm:table-cell`}>Last used</th>
                  <th scope="col" className={th}>Expires</th>
                  <th scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {list.map((t) => (
                  <tr key={t.id} className={`border-b border-console-line last:border-b-0 hover:bg-white/[0.025] ${active(t) ? "" : "opacity-60"}`}>
                    <td className={td}>
                      <span className="block text-console-ink">{t.name}</span>
                      <span className="block font-console-mono text-xs text-console-ink-3">{t.tokenPrefix}…</span>
                    </td>
                    <td className={td}>
                      <span className="flex items-center gap-2 text-console-ink-2"><EnvDot env={t.environmentName} />{ENV_LABEL[t.environmentName]}</span>
                      <span className="mt-0.5 block text-xs text-console-ink-3">{t.allowDynamicDb ? "Secrets and database leases" : "Secrets only"}</span>
                    </td>
                    <td className={`${td} hidden md:table-cell`}>{t.createdBy ? <Holder issuedTo={t.createdBy.email} /> : "—"}</td>
                    <td className={`${td} hidden sm:table-cell`}><LastUsed at={t.lastUsedAt} now={now} /></td>
                    <td className={td}>{t.revokedAt ? <span className="text-console-ink-3">Revoked {timeAgo(t.revokedAt, now)}</span> : <Expiry at={t.expiresAt} now={now} />}</td>
                    <td className={`${td} text-right`}>
                      {active(t) && canRevoke(t) && (
                        <button type="button" onClick={() => onRevoke({ kind: "service", token: t })} aria-label={`Revoke ${t.name}`}
                          className="h-7 rounded-md px-2.5 text-xs font-medium text-[var(--al-red)] hover:bg-[var(--al-red)]/10">Revoke</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-console-ink-3">
        Service tokens only read: they can't change secrets or settings, and can't see other environments or projects. Production tokens need an admin; developers create and revoke their own for staging and development.
      </p>
    </section>
  );
}

export function CreateServiceTokenDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeProject, activeOrg, canManage, env: consoleEnv, notify } = useConsole();
  const queryClient = useQueryClient();
  const [env, setEnv] = useState<EnvironmentName>("dev");
  const [name, setName] = useState("");
  const [db, setDb] = useState(false);
  const [days, setDays] = useState("90");
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<ShownCredential | null>(null);
  const developer = activeOrg?.role === "DEVELOPER" || canManage;
  const allowed = (e: EnvironmentName) => (e === "prod" ? canManage : developer);
  useEffect(() => {
    if (!open) return;
    setEnv(allowed(consoleEnv) ? consoleEnv : "dev"); setName(""); setDb(false); setDays("90"); setShown(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const valid = name.trim().length >= 2 && allowed(env);

  const submit = async () => {
    if (!activeProject || !valid) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ rawToken: string; name: string }>(`/api/projects/${activeProject.id}/service-tokens`, {
        method: "POST", body: JSON.stringify({ environment: env, name: name.trim(), allowDynamicDb: db, expiresInDays: Number(days) }),
      });
      await queryClient.invalidateQueries({ queryKey: ["service-tokens", activeProject.id] });
      setShown({
        title: "Service token created",
        subtitle: `${r.name} reads ${ENV_LABEL[env]} in ${activeProject.name}${db ? " and can open database leases there" : ""}`,
        note: "Copy it now: it is shown once. Store it in your CI's secret settings, not in the repository.",
        rows: [
          { label: "Token", value: r.rawToken },
          { label: "In CI", value: `# Set AEGIS_API_TOKEN as a CI secret, then:\nexport AEGIS_API_URL=${API_BASE_URL}\nnpx aegislease run --project ${activeProject.id} --env ${env}${db ? " --db" : ""} -- npm test` },
        ],
      });
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={open} onOpenChange={(o) => !o && onClose()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="md">
          <Modal.Dialog aria-label={shown ? "Service token created" : "Create a service token"} className="font-console">
            {shown ? <ShownOnce credential={shown} onDone={onClose} /> : (
              <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
                <Modal.Header className="flex flex-col items-start gap-1">
                  <Modal.Heading className="text-[15px] font-semibold">Create a service token</Modal.Heading>
                  <p className="text-[13px] text-console-ink-3">For CI or a server. It reads one environment of {activeProject?.name} and nothing else.</p>
                </Modal.Header>
                <Modal.Body className="space-y-5 py-4 text-[13px]">
                  <div className="space-y-1.5">
                    <div className="text-console-ink-2">Environment</div>
                    <Segmented label="Environment" value={env} onChange={setEnv}
                      options={ENVS.map((e) => ({ id: e, label: <><EnvDot env={e} />{ENV_LABEL[e]}</>, disabled: !allowed(e) }))} />
                    {!canManage && <p className="text-xs text-console-ink-3">Production tokens need an admin.</p>}
                  </div>
                  <label className="block">Name
                    <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} maxLength={64} placeholder="github-actions-deploy" spellCheck={false} className={`mt-1.5 ${fieldClass}`} />
                  </label>
                  <label className="flex cursor-pointer items-start gap-3">
                    <input type="checkbox" checked={db} onChange={(e) => setDb(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--al-accent)]" />
                    <span>
                      <span className="block text-console-ink">Can also open database leases</span>
                      <span className="block text-xs text-console-ink-3">For jobs that run migrations or tests against a database in {ENV_LABEL[env]}. Each lease still ends on its own.</span>
                    </span>
                  </label>
                  <div className="space-y-1.5">
                    <div className="text-console-ink-2">Expires after</div>
                    <Segmented label="Expires after" value={days} onChange={setDays} options={EXPIRY_CHOICES.map((d) => ({ id: String(d), label: d === 365 ? "1 year" : `${d} days` }))} />
                  </div>
                </Modal.Body>
                <Modal.Footer className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onPress={onClose}>Cancel</Button>
                  <Button type="submit" variant="primary" size="sm" isDisabled={busy || !valid}>{busy ? "Creating…" : "Create token"}</Button>
                </Modal.Footer>
              </form>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

export function RevokeTokenDialog({ target, onClose }: { target: Revocable | null; onClose: () => void }) {
  const { activeOrg, activeProject, notify } = useConsole();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!target) return;
    setBusy(true);
    try {
      if (target.kind === "cli") {
        await apiFetch(`/api/orgs/${activeOrg!.id}/tokens/${target.token.id}`, { method: "DELETE" });
        await queryClient.invalidateQueries({ queryKey: ["cli-tokens", activeOrg!.id] });
      } else {
        await apiFetch(`/api/projects/${activeProject!.id}/service-tokens/${target.token.id}`, { method: "DELETE" });
        await queryClient.invalidateQueries({ queryKey: ["service-tokens", activeProject!.id] });
      }
      notify("ok", `Revoked ${target.token.name}`);
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const what = target?.kind === "service" ? "Jobs using it start failing on their next request" : "The CLI signed in with it stops working on its next request";
  return (
    <FormModal open={!!target} onClose={onClose} onSubmit={() => void submit()} busy={busy} busyLabel="Revoking…" danger
      title={`Revoke ${target?.token.name ?? ""}?`} submitLabel="Revoke token"
      description={`${what}. Leases it already opened end on their own schedule.`} />
  );
}

export type { Revocable };
