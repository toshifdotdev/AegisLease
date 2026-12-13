"use client";

import { EmptyMark } from "../empty-mark";

import { Fragment, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Dropdown } from "@heroui/react";
import { ChevronDown, CircleCheck, CircleX, Clock3, Ellipsis, Plus, RotateCw, Send } from "lucide-react";
import type { WebhookEvent } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import { useServerNow } from "@/lib/server-clock";
import type { WebhookDeliveryRecord, WebhookRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { CredentialDialog, type ShownCredential } from "../credential-dialog";
import { FormModal } from "../form-modal";
import { timeAgo } from "../leases/lease-model";
import { PlanNotice } from "../plan-notice";
import { PageHeader } from "../section-page";
import { Tag } from "../ui";
import { EVENT_INFO, verifySnippet, WebhookDialog } from "./webhook-dialog";

const th = "px-4 py-2.5 text-left text-xs font-medium text-console-ink-3";
const td = "px-4 py-3 align-top";

const split = (url: string) => { try { const u = new URL(url); return { host: u.host, path: u.pathname === "/" ? "" : u.pathname }; } catch { return { host: url, path: "" }; } };
const eventLabel = (e: string) => EVENT_INFO[e as WebhookEvent]?.label ?? (e === "WEBHOOK_TEST" ? "Test" : e);
const gaveUp = (d: WebhookDeliveryRecord) => !d.ok && d.attempt >= d.maxAttempts;

function useWebhookRefresh() {
  const { activeProject } = useConsole();
  const queryClient = useQueryClient();
  return (webhookId?: string) => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["webhooks", activeProject?.id] }),
    queryClient.invalidateQueries({ queryKey: ["inbox", activeProject?.id] }),
    ...(webhookId ? [queryClient.invalidateQueries({ queryKey: ["webhook-deliveries", webhookId] })] : []),
  ]);
}

export function WebhooksPage() {
  const { activeOrg, activeProject, canManage } = useConsole();
  const now = useServerNow(30_000);
  const webhooks = useQuery({
    queryKey: ["webhooks", activeProject?.id],
    enabled: Boolean(activeProject),
    refetchInterval: 30_000,
    queryFn: () => apiFetch<{ webhooks: WebhookRecord[] }>(`/api/projects/${activeProject!.id}/webhooks?limit=200`).then((r) => r.webhooks ?? []),
  });
  const [dialog, setDialog] = useState<{ kind: "add" } | { kind: "edit" | "rekey" | "delete"; webhook: WebhookRecord } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [secret, setSecret] = useState<ShownCredential | null>(null);

  if (!activeProject) {
    return (
      <>
        <PageHeader id="webhooks" />
        <p className="rounded-xl border border-dashed border-console-line-strong px-6 py-14 text-center text-console-ink-3">Create or pick a project to add webhooks.</p>
      </>
    );
  }

  const list = webhooks.data ?? [];
  const close = () => setDialog(null);
  const included = activeOrg?.quotas.allowWebhooks !== false;
  return (
    <>
      <PageHeader id="webhooks" actions={canManage && <Button size="sm" variant="primary" isDisabled={!included} onPress={() => setDialog({ kind: "add" })}><Plus className="h-3.5 w-3.5" />Add webhook</Button>} />

      {!included && (
        <PlanNotice tier="WARD">
          Webhooks come with the Ward plan and above.{" "}
          <span className="text-console-ink-2">{list.length ? "These webhooks are kept, but nothing is sent to them on this plan." : "Admins still get alert emails for canary trips and failed revocations."}</span>
        </PlanNotice>
      )}

      <div className="overflow-hidden console-card">
        {webhooks.isLoading ? (
          <div className="space-y-px" role="status" aria-label="Loading webhooks">{[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse bg-white/[0.02]" />)}</div>
        ) : webhooks.isError ? (
          <p role="alert" className="px-4 py-10 text-center text-console-ink-2">
            Webhooks could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void webhooks.refetch()}>Try again</button>
          </p>
        ) : !list.length ? (
          <div className="mx-auto max-w-lg px-6 py-9 text-center">
            <EmptyMark kind="webhook" />
            <p className="text-console-ink-2">No webhooks in {activeProject.name} yet.</p>
            <p className="mt-1 text-console-ink-3">Send canary trips, kill switch runs and secret changes to your own alerting or chat, signed so the receiver can check they came from AegisLease.</p>
            {canManage && included && <Button size="sm" variant="primary" className="mx-auto mt-4" onPress={() => setDialog({ kind: "add" })}><Plus className="h-3.5 w-3.5" />Add webhook</Button>}
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse text-[13px]" aria-label="Webhooks">
              <thead>
                <tr className="border-b border-console-line">
                  <th scope="col" className={th}>Endpoint</th>
                  <th scope="col" className={`${th} hidden lg:table-cell`}>Events</th>
                  <th scope="col" className={`${th} hidden sm:table-cell`}>Last delivery</th>
                  <th scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {list.map((w) => (
                  <Fragment key={w.id}>
                    <WebhookRow webhook={w} now={now} canManage={canManage} expanded={expanded === w.id}
                      onToggle={() => setExpanded((e) => (e === w.id ? null : w.id))}
                      onAction={(kind) => setDialog({ kind, webhook: w })} />
                    {canManage && expanded === w.id && <DeliveriesRow webhook={w} now={now} canManage={canManage} />}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-console-ink-3">
        Each delivery is a POST with an <span className="font-console-mono">X-Aegis-Event</span> header and an <span className="font-console-mono">X-Aegis-Signature</span> of <span className="font-console-mono">t=…,v1=…</span>: an HMAC-SHA256 of the timestamp and the body.
        Failed deliveries are retried 4 more times, waiting longer each time.
      </p>

      <WebhookDialog open={dialog?.kind === "add" || dialog?.kind === "edit"} editing={dialog?.kind === "edit" ? dialog.webhook : null} onClose={close} />
      <RekeyDialog webhook={dialog?.kind === "rekey" ? dialog.webhook : null} onClose={close} onDone={setSecret} />
      <DeleteDialog webhook={dialog?.kind === "delete" ? dialog.webhook : null} onClose={close} />
      <CredentialDialog credential={secret} onClose={() => setSecret(null)} />
    </>
  );
}

function WebhookRow({ webhook: w, now, canManage, expanded, onToggle, onAction }: {
  webhook: WebhookRecord; now: number; canManage: boolean; expanded: boolean; onToggle: () => void; onAction: (k: "edit" | "rekey" | "delete") => void;
}) {
  const { activeProject, notify } = useConsole();
  const refresh = useWebhookRefresh();
  const [busy, setBusy] = useState<"test" | "pause" | null>(null);
  const { host, path: fullPath } = split(w.url);
  // Readers get only the origin: the path of a Slack or Teams URL is its secret.
  const path = w.urlPathHidden ? "/…" : fullPath;
  const failing = w.lastStatusCode !== null && (w.lastStatusCode < 200 || w.lastStatusCode >= 300);
  const base = `/api/projects/${activeProject?.id}/webhooks/${w.id}`;

  const test = async () => {
    setBusy("test");
    try {
      const d = await apiFetch<WebhookDeliveryRecord>(`${base}/test`, { method: "POST", body: "{}" });
      notify(d.ok ? "ok" : "err", d.ok ? `Test delivered: ${host} answered HTTP ${d.statusCode}` : `Test failed: ${d.error ?? `HTTP ${d.statusCode}`}`);
      await refresh(w.id);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const pause = async () => {
    setBusy("pause");
    try {
      await apiFetch(base, { method: "PATCH", body: JSON.stringify({ isActive: !w.isActive }) });
      notify("ok", w.isActive ? `Paused deliveries to ${host}` : `Deliveries to ${host} resumed`);
      await refresh();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const events = w.events.map(eventLabel);
  return (
    <tr className={`border-b border-console-line hover:bg-white/[0.025] ${expanded ? "" : "last:border-b-0"}`}>
      <td className={`${td} max-w-[12.5rem] sm:max-w-[20rem]`}>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-console-mono text-xs" title={w.url}>
            <span className="font-medium text-console-ink">{host}</span><span className="text-console-ink-3">{path}</span>
          </span>
          {!w.isActive && <Tag>Paused</Tag>}
        </span>
        <span className="mt-1 block truncate text-xs text-console-ink-3">{w.description ?? `Added ${timeAgo(w.createdAt, now)}`}</span>
        <span className="mt-1 block text-xs text-console-ink-3 sm:hidden"><LastDelivery webhook={w} now={now} failing={failing} /></span>
      </td>
      <td className={`${td} hidden max-w-[18rem] lg:table-cell`}>
        <span className="text-console-ink-2" title={w.events.join(", ")}>{events.slice(0, 3).join(", ")}</span>
        {events.length > 3 && <span className="text-console-ink-3"> and {events.length - 3} more</span>}
      </td>
      <td className={`${td} hidden sm:table-cell`}><LastDelivery webhook={w} now={now} failing={failing} /></td>
      <td className={`${td} whitespace-nowrap text-right`}>
        <span className="inline-flex items-center gap-1">
          {/* Delivery bodies carry event details, so only admins can open them. */}
          {canManage && (
            <button type="button" aria-expanded={expanded} onClick={onToggle}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-console-ink-3 hover:bg-white/5 hover:text-console-ink">
              <span className="hidden sm:inline">Deliveries</span><span className="sr-only sm:hidden">Deliveries</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden />
              <span className="sr-only"> to {host}</span>
            </button>
          )}
          {canManage && w.isActive && (
            <Button size="sm" variant="secondary" className="hidden h-7 text-xs sm:inline-flex" isDisabled={busy !== null} onPress={() => void test()} aria-label={`Send a test to ${host}`}>
              {busy === "test" ? <RotateCw className="h-3 w-3 animate-spin" aria-hidden /> : <Send className="h-3 w-3" aria-hidden />}Send test
            </Button>
          )}
          {canManage && (
            <Dropdown>
              <Dropdown.Trigger aria-label={`More for ${host}`} className="grid h-7 w-7 place-items-center rounded-md text-console-ink-3 outline-none hover:bg-white/5 hover:text-console-ink data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-[var(--al-accent)]">
                <Ellipsis className="h-4 w-4" />
              </Dropdown.Trigger>
              <Dropdown.Popover placement="bottom end" className="min-w-56 font-console">
                <Dropdown.Menu aria-label={`Actions for ${host}`} onAction={(k) => {
                  if (k === "test") void test();
                  else if (k === "pause") void pause();
                  else onAction(k as "edit" | "rekey" | "delete");
                }}>
                  {w.isActive ? <Dropdown.Item id="test" textValue="Send test" className="sm:hidden">Send test</Dropdown.Item> : null}
                  <Dropdown.Item id="edit" textValue="Edit events and note">Edit events and note…</Dropdown.Item>
                  <Dropdown.Item id="pause" textValue={w.isActive ? "Pause deliveries" : "Resume deliveries"}>{w.isActive ? "Pause deliveries" : "Resume deliveries"}</Dropdown.Item>
                  <Dropdown.Item id="rekey" textValue="New signing secret">New signing secret…</Dropdown.Item>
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

function LastDelivery({ webhook: w, now, failing }: { webhook: WebhookRecord; now: number; failing: boolean }) {
  if (!w.lastTriggeredAt) return <span className="text-console-ink-3">Nothing sent yet</span>;
  return (
    <span className="block">
      <span className={`flex items-center gap-1.5 ${failing ? "text-[var(--al-red)]" : "text-console-ink-2"}`}>
        {failing ? <CircleX className="h-3.5 w-3.5" aria-hidden /> : <CircleCheck className="h-3.5 w-3.5 text-[var(--al-green)]" aria-hidden />}
        {w.lastStatusCode ? `HTTP ${w.lastStatusCode}` : "No answer"}
      </span>
      <span className="mt-0.5 block text-xs text-console-ink-3">{timeAgo(w.lastTriggeredAt, now)}</span>
    </span>
  );
}

function DeliveriesRow({ webhook, now, canManage }: { webhook: WebhookRecord; now: number; canManage: boolean }) {
  const { activeProject, notify } = useConsole();
  const refresh = useWebhookRefresh();
  const deliveries = useQuery({
    queryKey: ["webhook-deliveries", webhook.id],
    refetchInterval: 15_000,
    queryFn: () => apiFetch<{ deliveries: WebhookDeliveryRecord[] }>(`/api/projects/${activeProject!.id}/webhooks/${webhook.id}/deliveries?limit=50`).then((r) => r.deliveries ?? []),
  });
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const retry = async (d: WebhookDeliveryRecord) => {
    setBusy(d.id);
    try {
      const r = await apiFetch<WebhookDeliveryRecord>(`/api/projects/${activeProject!.id}/webhooks/${webhook.id}/deliveries/${d.id}/retry`, { method: "POST", body: "{}" });
      notify(r.ok ? "ok" : "err", r.ok ? `Delivered on attempt ${r.attempt}` : `Still failing: ${r.error ?? `HTTP ${r.statusCode}`}`);
      await refresh(webhook.id);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const list = deliveries.data ?? [];
  return (
    <tr className="border-b border-console-line bg-black/20 last:border-b-0">
      <td colSpan={4} className="px-4 pb-4 pt-2">
        {deliveries.isLoading ? (
          <div className="h-16 animate-pulse rounded-lg bg-white/[0.02]" role="status" aria-label="Loading deliveries" />
        ) : deliveries.isError ? (
          <p role="alert" className="text-console-ink-2">Deliveries could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void deliveries.refetch()}>Try again</button></p>
        ) : !list.length ? (
          <p className="rounded-lg border border-dashed border-console-line-strong px-3 py-4 text-center text-console-ink-3">Nothing has been sent yet. {canManage && webhook.isActive && "Send a test to check the receiver."}</p>
        ) : (
          <ol aria-label={`Deliveries to ${split(webhook.url).host}`} className="divide-y divide-console-line rounded-lg border border-console-line">
            {list.map((d) => (
              <li key={d.id}>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 px-3 py-2 sm:grid-cols-[9rem_minmax(0,1fr)_6rem_auto]">
                  <button type="button" aria-expanded={open === d.id} onClick={() => setOpen((o) => (o === d.id ? null : d.id))} className="min-w-0 truncate text-left text-console-ink hover:underline">
                    {eventLabel(d.event)}<span className="sr-only">, show the body</span>
                  </button>
                  <span className="order-3 col-span-2 text-xs text-console-ink-3 sm:order-none sm:col-span-1">
                    <Result delivery={d} />
                  </span>
                  <span className="hidden text-xs text-console-ink-3 sm:block">{timeAgo(d.lastAttemptAt ?? d.createdAt, now)}</span>
                  <span className="flex justify-end">
                    {canManage && gaveUp(d) && webhook.isActive ? (
                      <button type="button" disabled={busy === d.id} onClick={() => void retry(d)}
                        className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-brand-amber hover:bg-brand-amber/10 disabled:opacity-50">
                        <RotateCw className={`h-3 w-3 ${busy === d.id ? "animate-spin" : ""}`} aria-hidden />Retry
                      </button>
                    ) : <span className="text-xs text-console-ink-3 sm:hidden">{timeAgo(d.lastAttemptAt ?? d.createdAt, now)}</span>}
                  </span>
                </div>
                {open === d.id && (
                  <pre className="mx-3 mb-3 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-console-line-strong bg-black/30 px-3 py-2.5 font-console-mono text-xs text-console-ink-2">
                    {pretty(d.payload)}
                  </pre>
                )}
              </li>
            ))}
          </ol>
        )}
      </td>
    </tr>
  );
}

const pretty = (s?: string) => { if (!s) return "No body recorded."; try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } };

function Result({ delivery: d }: { delivery: WebhookDeliveryRecord }) {
  const tries = d.maxAttempts > 1 || d.attempt > 1 ? ` · attempt ${d.attempt} of ${Math.max(d.attempt, d.maxAttempts)}` : "";
  if (d.ok) return <span className="flex items-center gap-1.5"><CircleCheck className="h-3.5 w-3.5 shrink-0 text-[var(--al-green)]" aria-hidden />HTTP {d.statusCode}{tries}</span>;
  const why = d.statusCode ? `HTTP ${d.statusCode}` : d.error ?? "No answer";
  if (gaveUp(d)) return <span className="flex min-w-0 items-center gap-1.5 text-[var(--al-red)]"><CircleX className="h-3.5 w-3.5 shrink-0" aria-hidden /><span className="truncate" title={d.error ?? undefined}>Gave up · {why}{tries}</span></span>;
  return <span className="flex min-w-0 items-center gap-1.5 text-brand-amber"><Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden /><span className="truncate" title={d.error ?? undefined}>Retrying · {why}{tries}</span></span>;
}

function RekeyDialog({ webhook, onClose, onDone }: { webhook: WebhookRecord | null; onClose: () => void; onDone: (c: ShownCredential) => void }) {
  const { activeProject, notify } = useConsole();
  const [busy, setBusy] = useState(false);
  const host = webhook ? split(webhook.url).host : "";
  const submit = async () => {
    if (!webhook) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ signingSecret: string }>(`/api/projects/${activeProject!.id}/webhooks/${webhook.id}/rotate-secret`, { method: "POST", body: "{}" });
      onClose();
      onDone({
        title: "New signing secret",
        subtitle: `Deliveries to ${host} are now signed with this secret`,
        note: "Copy it now: it is shown once. Update your receiver, since the old secret no longer verifies.",
        rows: [{ label: "Signing secret", value: r.signingSecret }, { label: "Verify a delivery (Node.js)", value: verifySnippet(r.signingSecret) }],
      });
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal open={!!webhook} onClose={onClose} onSubmit={() => void submit()} busy={busy} busyLabel="Replacing…"
      title={`New signing secret for ${host}?`} submitLabel="Replace secret"
      description="The current secret stops verifying as soon as you replace it, so deliveries fail your receiver's check until you update it. Do this when the secret may have leaked." />
  );
}

function DeleteDialog({ webhook, onClose }: { webhook: WebhookRecord | null; onClose: () => void }) {
  const { activeProject, notify } = useConsole();
  const refresh = useWebhookRefresh();
  const [busy, setBusy] = useState(false);
  const host = webhook ? split(webhook.url).host : "";
  const submit = async () => {
    if (!webhook) return;
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${activeProject!.id}/webhooks/${webhook.id}`, { method: "DELETE" });
      await refresh();
      notify("ok", `Deleted the webhook to ${host}`);
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal open={!!webhook} onClose={onClose} onSubmit={() => void submit()} busy={busy} busyLabel="Deleting…" danger
      title={`Delete the webhook to ${host}?`} submitLabel="Delete webhook"
      description="Nothing more is sent there, and its delivery history is deleted with it. To stop deliveries for a while instead, pause it." />
  );
}
