"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@heroui/react";
import { WEBHOOK_EVENTS, type WebhookEvent } from "@aegislease/shared";
import { ApiError, apiFetch } from "@/lib/api";
import type { WebhookRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { ShownOnce, type ShownCredential } from "../credential-dialog";
import { fieldClass } from "../ui";

/** What each event means, in the order the dialog lists them. */
export const EVENT_INFO: Record<WebhookEvent, { label: string; hint: string }> = {
  ACCESS_REQUEST_CREATED: { label: "Access requested", hint: "Someone asked for break-glass access, with a link to review it" },
  ACCESS_REQUEST_FIRST_APPROVAL: { label: "First of two approvals", hint: "A production request needs one more approval, with a link to review it" },
  CANARY_TRIGGERED: { label: "Canary used", hint: "A canary key or honey burn link was called" },
  KILL_SWITCH_TRIGGERED: { label: "Kill switch", hint: "Every lease in the project was ended at once" },
  LEASE_REVOKED: { label: "Lease revoked", hint: "Access was ended early, by a person, the kill switch or missed heartbeats" },
  SECRET_CREATED: { label: "Secret added", hint: "A new key was stored" },
  SECRET_ROTATED: { label: "Secret changed", hint: "A key got a new value or was switched to another version" },
  SECRET_DELETED: { label: "Secret deleted", hint: "A key and its history were deleted" },
  DB_TARGET_ROTATED: { label: "Database password rotated", hint: "A database's admin password was replaced" },
  REVOCATION_RECEIPT_ISSUED: { label: "Revocation confirmed", hint: "The database confirmed a lease's login and sessions are gone; carries the signed receipt" },
  REVOCATION_DRILL_FAILED: { label: "Revocation drill failed", hint: "A scheduled or manual drill showed revoking access on a database may not work" },
  LEASE_REVOCATION_STALLED: { label: "Revocation not confirmed", hint: "A lease still isn't confirmed gone several minutes after it should have ended" },
};
const DEFAULT_EVENTS: WebhookEvent[] = ["CANARY_TRIGGERED", "KILL_SWITCH_TRIGGERED", "LEASE_REVOKED", "LEASE_REVOCATION_STALLED"];

/** Node.js check for the X-Aegis-Signature header. */
export const verifySnippet = (secret: string) => `// X-Aegis-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>
const [t, v1] = req.headers["x-aegis-signature"].slice(2).split(",v1=");
const expected = crypto.createHmac("sha256", "${secret}")
  .update(\`\${t}.\${rawBody}\`).digest("hex");
const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
const valid = fresh && v1?.length === expected.length &&
  crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected));`;

const errorText = (err: unknown) =>
  err instanceof ApiError && err.code === "HTTP_DESTINATION_DENIED"
    ? "This address isn't approved for webhooks. Whoever runs your AegisLease server has to allow it first (AEGIS_HTTP_EGRESS_ROUTES), and it must be HTTPS on a public address."
    : (err as Error).message;

/** Adds a webhook, or edits one when `editing` is set. */
export function WebhookDialog({ open, editing, onClose }: { open: boolean; editing: WebhookRecord | null; onClose: () => void }) {
  const { activeProject, notify } = useConsole();
  const queryClient = useQueryClient();
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [events, setEvents] = useState<WebhookEvent[]>(DEFAULT_EVENTS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<ShownCredential | null>(null);

  useEffect(() => {
    if (!open) return;
    setUrl(editing?.url ?? "");
    setDescription(editing?.description ?? "");
    setEvents(editing ? (editing.events.filter((e) => (WEBHOOK_EVENTS as readonly string[]).includes(e)) as WebhookEvent[]) : DEFAULT_EVENTS);
    setError(null);
    setSecret(null);
  }, [open, editing]);

  const validUrl = (() => { try { return ["https:", "http:"].includes(new URL(url.trim()).protocol); } catch { return false; } })();
  const valid = (editing || validUrl) && events.length > 0;
  const toggle = (e: WebhookEvent) => setEvents((cur) => (cur.includes(e) ? cur.filter((x) => x !== e) : [...cur, e]));

  const submit = async () => {
    if (!activeProject || !valid) return;
    setBusy(true);
    setError(null);
    try {
      const base = `/api/projects/${activeProject.id}/webhooks`;
      if (editing) {
        await apiFetch(`${base}/${editing.id}`, { method: "PATCH", body: JSON.stringify({ description: description.trim() || null, events }) });
        notify("ok", "Webhook saved");
        onClose();
      } else {
        const r = await apiFetch<{ signingSecret: string; url: string }>(base, {
          method: "POST",
          body: JSON.stringify({ url: url.trim(), events, ...(description.trim() && { description: description.trim() }) }),
        });
        setSecret({
          title: "Webhook added",
          subtitle: `Deliveries to ${new URL(r.url).host} are signed with this secret`,
          note: "Copy it now: it is shown once. If it leaks, give the webhook a new signing secret.",
          rows: [{ label: "Signing secret", value: r.signingSecret }, { label: "Verify a delivery (Node.js)", value: verifySnippet(r.signingSecret) }],
        });
      }
      await queryClient.invalidateQueries({ queryKey: ["webhooks", activeProject.id] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={open} onOpenChange={(o) => !o && onClose()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="lg">
          <Modal.Dialog aria-label={secret ? "Webhook added" : editing ? "Edit webhook" : "Add a webhook"} className="font-console sm:max-w-[600px]">
            {secret ? <ShownOnce credential={secret} onDone={onClose} /> : (
              <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
                <Modal.Header className="flex flex-col items-start gap-1">
                  <Modal.Heading className="text-[15px] font-semibold">{editing ? "Edit webhook" : "Add a webhook"}</Modal.Heading>
                  <p className="text-[13px] text-console-ink-3">
                    {editing
                      ? <>Deliveries go to <span className="font-console-mono text-console-ink-2">{editing.url}</span>. To send them somewhere else, add a new webhook.</>
                      : "AegisLease sends a signed JSON POST for each event you pick. A delivery that fails is retried 4 more times, waiting longer each time."}
                  </p>
                </Modal.Header>
                <Modal.Body className="max-h-[calc(100dvh-14rem)] space-y-5 overflow-y-auto py-4 text-[13px]">
                  {!editing && (
                    <label className="block">Address
                      <input autoFocus required type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://ops.example.com/hooks/aegislease" spellCheck={false}
                        className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
                      <span className="mt-1.5 block text-xs text-console-ink-3">HTTPS on a public address, approved by whoever runs your AegisLease server.</span>
                    </label>
                  )}
                  <label className="block">Note <span className="text-console-ink-3">(optional)</span>
                    <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={160} placeholder="PagerDuty bridge for on-call" className={`mt-1.5 ${fieldClass}`} />
                  </label>
                  <fieldset>
                    <legend className="mb-2 text-console-ink-2">Send these events</legend>
                    <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                      {WEBHOOK_EVENTS.map((e) => (
                        <label key={e} className="flex cursor-pointer items-start gap-2.5" title={e}>
                          <input type="checkbox" checked={events.includes(e)} onChange={() => toggle(e)} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--al-accent)]" />
                          <span className="min-w-0">
                            <span className="block text-console-ink">{EVENT_INFO[e].label}</span>
                            <span className="block text-xs leading-snug text-console-ink-3">{EVENT_INFO[e].hint}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                    {events.length === 0 && <p className="mt-1.5 text-xs text-[var(--al-red)]">Pick at least one event.</p>}
                  </fieldset>
                  {error && <p role="alert" className="rounded-lg bg-[var(--al-red)]/[0.08] px-3 py-2 text-xs text-console-ink-2">{error}</p>}
                </Modal.Body>
                <Modal.Footer className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onPress={onClose}>Cancel</Button>
                  <Button type="submit" variant="primary" size="sm" isDisabled={busy || !valid}>{busy ? "Saving…" : editing ? "Save" : "Add webhook"}</Button>
                </Modal.Footer>
              </form>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
