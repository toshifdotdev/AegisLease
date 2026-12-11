"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Dropdown, Modal } from "@heroui/react";
import { Check, Copy, Ellipsis } from "lucide-react";
import type { OrgRole } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import type { OrgInviteRecord, OrgMemberRecord } from "@/components/dashboard/types";
import { UserAvatar } from "../avatars";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { timeAgo } from "../leases/lease-model";
import { ConsoleSelect, fieldClass, Holder } from "../ui";
import { assignableRoles, canManageMember, daysLeft, ROLE_HINT, ROLE_LABEL } from "./team-model";

const th = "px-4 py-2.5 text-left text-xs font-medium text-console-ink-3";
const td = "px-4 py-3 align-middle";

export function useMembers() {
  const { activeOrg, canManage } = useConsole();
  const members = useQuery({
    queryKey: ["members", activeOrg?.id],
    enabled: Boolean(activeOrg),
    queryFn: () => apiFetch<{ members: OrgMemberRecord[] }>(`/api/orgs/${activeOrg!.id}/members?limit=200`).then((r) => r.members ?? []),
  });
  // Pending invites are visible to admins only.
  const invites = useQuery({
    queryKey: ["invites", activeOrg?.id],
    enabled: Boolean(activeOrg) && canManage,
    queryFn: () => apiFetch<{ invites: OrgInviteRecord[] }>(`/api/orgs/${activeOrg!.id}/invites?limit=200`).then((r) => r.invites ?? []),
  });
  return { members, invites };
}

function useRefresh() {
  const { activeOrg } = useConsole();
  const queryClient = useQueryClient();
  return () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["members", activeOrg?.id] }),
    queryClient.invalidateQueries({ queryKey: ["invites", activeOrg?.id] }),
  ]);
}

export function MembersPanel({ now }: { now: number }) {
  const { activeOrg, profile, canManage } = useConsole();
  const { members, invites } = useMembers();
  const [removing, setRemoving] = useState<OrgMemberRecord | null>(null);
  const [owner, setOwner] = useState<OrgMemberRecord | null>(null);
  const me = activeOrg?.role;
  const list = members.data ?? [];
  const pending = invites.data ?? [];
  const seats = activeOrg?.quotas.maxSeats;

  return (
    <section role="tabpanel" aria-label="Members">
      <div className="overflow-hidden console-card">
        {members.isLoading ? (
          <div className="space-y-px" role="status" aria-label="Loading members">{[0, 1, 2].map((i) => <div key={i} className="h-14 animate-pulse bg-white/[0.02]" />)}</div>
        ) : members.isError ? (
          <p role="alert" className="px-4 py-10 text-center text-console-ink-2">Members could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void members.refetch()}>Try again</button></p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse text-[13px]" aria-label="Members">
              <thead>
                <tr className="border-b border-console-line">
                  <th scope="col" className={th}>Member</th>
                  <th scope="col" className={`${th} hidden w-48 sm:table-cell`}>Role</th>
                  <th scope="col" className={`${th} hidden md:table-cell`}>Joined</th>
                  <th scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {list.map((m) => (
                  <MemberRow key={m.id} member={m} now={now} isMe={m.userId === profile.id} editable={m.userId !== profile.id && canManageMember(me, m.role)}
                    onRemove={() => setRemoving(m)} onMakeOwner={() => setOwner(m)} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-console-ink-3">
        {seats ? <><span className="tabular-nums">{list.length + pending.length} of {seats}</span> seats used{pending.length ? `, counting ${pending.length} pending ${pending.length === 1 ? "invite" : "invites"}` : ""}. </> : null}
        Admins manage members ranked below them, and only owners can make or change an owner. Removing someone also revokes their CLI tokens here.
      </p>

      {canManage && (
        <div className="mt-8">
          <h2 className="mb-3 text-[13px] font-semibold">Pending invites</h2>
          <div className="overflow-hidden console-card">
            {!pending.length ? (
              <p className="px-4 py-6 text-center text-console-ink-3">No invites waiting. Invites last 7 days.</p>
            ) : (
              <table className="w-full border-collapse text-[13px]" aria-label="Pending invites">
                <tbody>
                  {pending.map((i) => <InviteRow key={i.id} invite={i} now={now} />)}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      <RemoveDialog member={removing} onClose={() => setRemoving(null)} />
      <OwnerDialog member={owner} onClose={() => setOwner(null)} />
    </section>
  );
}

function MemberRow({ member: m, now, isMe, editable, onRemove, onMakeOwner }: {
  member: OrgMemberRecord; now: number; isMe: boolean; editable: boolean; onRemove: () => void; onMakeOwner: () => void;
}) {
  const { activeOrg, notify } = useConsole();
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const roles = assignableRoles(activeOrg?.role);

  const change = async (role: OrgRole) => {
    if (role === m.role) return;
    if (role === "OWNER") return onMakeOwner();
    setBusy(true);
    try {
      await apiFetch(`/api/orgs/${activeOrg!.id}/members/${m.userId}`, { method: "PATCH", body: JSON.stringify({ role }) });
      await refresh();
      notify("ok", `${m.name} is now ${ROLE_LABEL[role].toLowerCase() === "admin" ? "an admin" : `a ${ROLE_LABEL[role].toLowerCase()}`}`);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Rendered in two places, but CSS shows only one at a time, so only one is ever announced.
  const role = () => editable ? (
    <ConsoleSelect label={`Role of ${m.name}`} hideLabel value={m.role} onChange={(v) => void change(v as OrgRole)}
      className={`w-40 [&_button]:h-8 ${busy ? "opacity-60" : ""}`}
      options={roles.map((r) => ({ id: r, textValue: ROLE_LABEL[r], label: ROLE_LABEL[r], hint: ROLE_HINT[r] }))} />
  ) : (
    <span className="text-console-ink-2" title={ROLE_HINT[m.role]}>{ROLE_LABEL[m.role]}</span>
  );

  return (
    <tr className="border-b border-console-line last:border-b-0 hover:bg-white/[0.025]">
      <td className={td}>
        <Holder issuedTo={m.email} avatar={<UserAvatar name={m.name} userId={m.userId} version={m.avatarVersion} size={28} />} sub={<>{m.name}{isMe ? " · You" : ""}{!m.emailVerified ? " · email not verified" : ""}</>} />
        {/* On phones the role sits under the name instead of in its own column. */}
        <div className="mt-2 pl-[38px] sm:hidden">{role()}</div>
      </td>
      <td className={`${td} hidden sm:table-cell`}>{role()}</td>
      <td className={`${td} hidden text-console-ink-2 md:table-cell`}>{timeAgo(m.createdAt, now)}</td>
      <td className={`${td} whitespace-nowrap text-right`}>
        {editable && (
          <Dropdown>
            <Dropdown.Trigger aria-label={`More for ${m.name}`} className="grid h-7 w-7 place-items-center rounded-md text-console-ink-3 outline-none hover:bg-white/5 hover:text-console-ink data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-[var(--al-accent)]">
              <Ellipsis className="h-4 w-4" />
            </Dropdown.Trigger>
            <Dropdown.Popover placement="bottom end" className="min-w-48 font-console">
              <Dropdown.Menu aria-label={`Actions for ${m.name}`} onAction={onRemove}>
                <Dropdown.Item id="remove" textValue="Remove from workspace" className="text-[var(--al-red)]">Remove from workspace…</Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        )}
      </td>
    </tr>
  );
}

function InviteRow({ invite: i, now }: { invite: OrgInviteRecord; now: number }) {
  const { activeOrg, notify, copyText } = useConsole();
  const refresh = useRefresh();
  const [busy, setBusy] = useState<"resend" | "revoke" | null>(null);
  const left = daysLeft(i.expiresAt, now);

  const act = async (kind: "resend" | "revoke") => {
    setBusy(kind);
    try {
      const base = `/api/orgs/${activeOrg!.id}/invites/${i.id}`;
      if (kind === "resend") {
        const r = await apiFetch<{ devInviteUrl?: string }>(`${base}/resend`, { method: "POST", body: "{}" });
        if (r.devInviteUrl) await copyText(r.devInviteUrl, "Invite link");
        else notify("ok", `Sent ${i.email} a new link. The old one no longer works.`);
      } else {
        await apiFetch(base, { method: "DELETE" });
        notify("ok", `Cancelled the invite for ${i.email}`);
      }
      await refresh();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <tr className="border-b border-console-line last:border-b-0">
      <td className={td}>
        <span className="block text-console-ink">{i.email}</span>
        <span className="block text-xs text-console-ink-3"><span className="sm:hidden">{ROLE_LABEL[i.role]} · </span>Invited {timeAgo(i.createdAt, now)} · {left <= 1 ? "expires today" : `expires in ${left} days`}</span>
      </td>
      <td className={`${td} hidden w-48 text-console-ink-2 sm:table-cell`}>{ROLE_LABEL[i.role]}</td>
      <td className={`${td} whitespace-nowrap text-right`}>
        <span className="inline-flex items-center gap-1">
          <button type="button" disabled={busy !== null} onClick={() => void act("resend")} className="h-7 rounded-md px-2.5 text-xs text-console-ink-2 hover:bg-white/5 hover:text-console-ink disabled:opacity-50">
            {busy === "resend" ? "Sending…" : "Send again"}
          </button>
          <button type="button" disabled={busy !== null} onClick={() => void act("revoke")} className="h-7 rounded-md px-2.5 text-xs text-[var(--al-red)] hover:bg-[var(--al-red)]/10 disabled:opacity-50">
            {busy === "revoke" ? "Cancelling…" : "Cancel"}
          </button>
        </span>
      </td>
    </tr>
  );
}

function RemoveDialog({ member, onClose }: { member: OrgMemberRecord | null; onClose: () => void }) {
  const { activeOrg, notify } = useConsole();
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!member) return;
    setBusy(true);
    try {
      await apiFetch(`/api/orgs/${activeOrg!.id}/members/${member.userId}`, { method: "DELETE" });
      await refresh();
      notify("ok", `Removed ${member.name} from ${activeOrg?.name}`);
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal open={!!member} onClose={onClose} onSubmit={() => void submit()} busy={busy} busyLabel="Removing…" danger
      title={`Remove ${member?.name ?? ""} from ${activeOrg?.name ?? "the workspace"}?`} submitLabel="Remove"
      description="They lose access to every project here at once, and their CLI tokens for this workspace are revoked. Leases they already hold end on their own schedule, so revoke those from Database leases if needed." />
  );
}

function OwnerDialog({ member, onClose }: { member: OrgMemberRecord | null; onClose: () => void }) {
  const { activeOrg, notify } = useConsole();
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!member) return;
    setBusy(true);
    try {
      await apiFetch(`/api/orgs/${activeOrg!.id}/members/${member.userId}`, { method: "PATCH", body: JSON.stringify({ role: "OWNER" }) });
      await refresh();
      notify("ok", `${member.name} is now an owner`);
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal open={!!member} onClose={onClose} onSubmit={() => void submit()} busy={busy}
      title={`Make ${member?.name ?? ""} an owner?`} submitLabel="Make owner"
      description="Owners can do everything you can, including changing billing, rotating the workspace key, and removing you. Only an owner can undo this." />
  );
}

export function InviteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeOrg, notify, copyText } = useConsole();
  const refresh = useRefresh();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrgRole>("DEVELOPER");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ email: string; url?: string } | null>(null);
  useEffect(() => { if (open) { setEmail(""); setRole("DEVELOPER"); setSent(null); } }, [open]);
  const roles = assignableRoles(activeOrg?.role);
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const submit = async () => {
    if (!activeOrg || !valid) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ email: string; inviteUrl?: string }>(`/api/orgs/${activeOrg.id}/invites`, { method: "POST", body: JSON.stringify({ email: email.trim(), role }) });
      await refresh();
      setSent({ email: r.email, url: r.inviteUrl });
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
          <Modal.Dialog aria-label={sent ? "Invite sent" : "Invite someone"} className="font-console">
            {sent ? (
              <>
                <Modal.Header className="flex flex-col items-start gap-1">
                  <Modal.Heading className="flex items-center gap-2 text-[15px] font-semibold">
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--al-green)]/15 text-[var(--al-green)]"><Check className="h-3 w-3" strokeWidth={3} /></span>
                    Invite sent to {sent.email}
                  </Modal.Heading>
                  <p className="text-[13px] text-console-ink-3">The link works once and for 7 days. They join as {ROLE_LABEL[role].toLowerCase()}.</p>
                </Modal.Header>
                {sent.url && (
                  <Modal.Body className="py-4 text-[13px]">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-console-ink-2">Or share the link yourself</span>
                      <button type="button" onClick={() => void copyText(sent.url!, "Invite link")} className="flex items-center gap-1.5 text-xs text-[var(--al-accent)] hover:underline"><Copy className="h-3 w-3" aria-hidden />Copy</button>
                    </div>
                    <pre className="whitespace-pre-wrap break-all rounded-lg border border-console-line-strong bg-black/30 px-3 py-2.5 font-console-mono text-xs text-console-ink">{sent.url}</pre>
                  </Modal.Body>
                )}
                <Modal.Footer className="flex justify-end"><Button variant="primary" size="sm" onPress={onClose}>Done</Button></Modal.Footer>
              </>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
                <Modal.Header className="flex flex-col items-start gap-1">
                  <Modal.Heading className="text-[15px] font-semibold">Invite someone to {activeOrg?.name}</Modal.Heading>
                  <p className="text-[13px] text-console-ink-3">They get an email with a link to sign up. If they already have an account, they paste the link under Join another workspace.</p>
                </Modal.Header>
                <Modal.Body className="space-y-5 py-4 text-[13px]">
                  <label className="block">Email
                    <input autoFocus required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@company.com" className={`mt-1.5 ${fieldClass}`} />
                  </label>
                  <fieldset>
                    <legend className="mb-2 text-console-ink-2">Role</legend>
                    <div role="radiogroup" aria-label="Role" className="divide-y divide-console-line rounded-lg border border-console-line-strong">
                      {roles.map((r) => (
                        <label key={r} className="flex cursor-pointer items-start gap-3 px-3 py-2 hover:bg-white/[0.02]">
                          <input type="radio" name="invite-role" checked={role === r} onChange={() => setRole(r)} className="mt-0.5 h-4 w-4 accent-[var(--al-accent)]" />
                          <span><span className="block text-console-ink">{ROLE_LABEL[r]}</span><span className="block text-xs text-console-ink-3">{ROLE_HINT[r]}</span></span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </Modal.Body>
                <Modal.Footer className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onPress={onClose}>Cancel</Button>
                  <Button type="submit" variant="primary" size="sm" isDisabled={busy || !valid}>{busy ? "Sending…" : "Send invite"}</Button>
                </Modal.Footer>
              </form>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

/** Accepts an invite link or its token while already signed in. */
export function JoinDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { notify, refreshProfile } = useConsole();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setValue(""); }, [open]);
  const token = /agl_inv_[0-9a-f]+/.exec(value)?.[0];

  const submit = async () => {
    if (!token) return;
    setBusy(true);
    try {
      await apiFetch("/api/orgs/invites/accept", { method: "POST", body: JSON.stringify({ token }) });
      await refreshProfile();
      notify("ok", "You joined the workspace. Switch to it from the menu at the top of the sidebar.");
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal open={open} onClose={onClose} onSubmit={() => void submit()} busy={busy} busyLabel="Joining…" disabled={!token}
      title="Join another workspace" submitLabel="Join"
      description="Paste the invite link from your email. It has to be sent to the address you're signed in with.">
      <label className="block">Invite link
        <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://…/register?invite=agl_inv_…" spellCheck={false} className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
        {value && !token && <span className="mt-1.5 block text-xs text-[var(--al-red)]">That doesn't look like an invite link.</span>}
      </label>
    </FormModal>
  );
}
