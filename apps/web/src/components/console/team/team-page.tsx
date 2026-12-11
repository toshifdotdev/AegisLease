"use client";

import { useEffect, useState } from "react";
import { Button } from "@heroui/react";
import { KeyRound, Plus, Send } from "lucide-react";
import { useServerNow } from "@/lib/server-clock";
import { useConsole } from "../console-context";
import { PageHeader } from "../section-page";
import { sectionHref } from "../sections";
import { InviteDialog, JoinDialog, MembersPanel, useMembers } from "./members";
import { CliTokensPanel, CreateCliTokenDialog, CreateServiceTokenDialog, RevokeTokenDialog, ServiceTokensPanel, useCliTokens, useServiceTokens, type Revocable } from "./tokens";

type Tab = "members" | "cli" | "service";

/** Who is in the workspace, and the tokens people and machines sign in with. */
export function TeamPage() {
  const { activeOrg, activeProject, canManage } = useConsole();
  const now = useServerNow(60_000);
  const [tab, setTab] = useState<Tab>("members");
  const [dialog, setDialog] = useState<"invite" | "join" | "cli" | "service" | null>(null);
  const [revoking, setRevoking] = useState<Revocable | null>(null);
  const { members } = useMembers();
  const cli = useCliTokens();
  const service = useServiceTokens();
  const developer = activeOrg?.role === "DEVELOPER" || canManage;

  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("view");
    if (v === "cli" || v === "service") setTab(v);
  }, []);
  const go = (t: Tab) => { setTab(t); window.history.replaceState(null, "", t === "members" ? sectionHref("team") : `${sectionHref("team")}?view=${t}`); };

  if (!activeOrg) return <PageHeader id="team" />;

  const liveService = (service.data ?? []).filter((t) => !t.revokedAt && Date.parse(t.expiresAt) > now).length;
  const action = tab === "members"
    ? (canManage
      ? <Button size="sm" variant="primary" onPress={() => setDialog("invite")}><Send className="h-3.5 w-3.5" />Invite someone</Button>
      : <Button size="sm" variant="secondary" onPress={() => setDialog("join")}>Join another workspace</Button>)
    : tab === "cli"
      ? <Button size="sm" variant="primary" onPress={() => setDialog("cli")}><KeyRound className="h-3.5 w-3.5" />Create CLI token</Button>
      : developer && activeProject && <Button size="sm" variant="primary" onPress={() => setDialog("service")}><Plus className="h-3.5 w-3.5" />Create service token</Button>;

  return (
    <>
      <PageHeader id="team" actions={<div className="flex items-center gap-2">{tab === "members" && canManage && <Button size="sm" variant="ghost" onPress={() => setDialog("join")}>Join another workspace</Button>}{action}</div>} />

      <div role="tablist" aria-label="Team and tokens" className="mb-4 flex gap-5 border-b border-console-line">
        {([["members", "Members", members.data?.length], ["cli", "CLI tokens", cli.data?.length], ["service", "Service tokens", activeProject ? liveService : undefined]] as const).map(([id, label, n]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => go(id)}
            className={`relative -mb-px flex h-9 items-center gap-1.5 border-b-2 font-medium transition-colors ${tab === id ? "border-[var(--al-accent)] text-console-ink" : "border-transparent text-console-ink-3 hover:text-console-ink-2"}`}>
            {label}{n !== undefined && <span className="text-xs tabular-nums text-console-ink-3">{n}</span>}
          </button>
        ))}
      </div>

      {tab === "members" && <MembersPanel now={now} />}
      {tab === "cli" && <CliTokensPanel now={now} onRevoke={setRevoking} />}
      {tab === "service" && (activeProject
        ? <ServiceTokensPanel now={now} onRevoke={setRevoking} />
        : <p className="rounded-xl border border-dashed border-console-line-strong px-6 py-14 text-center text-console-ink-3">Create or pick a project to give CI access to it.</p>)}

      <InviteDialog open={dialog === "invite"} onClose={() => setDialog(null)} />
      <JoinDialog open={dialog === "join"} onClose={() => setDialog(null)} />
      <CreateCliTokenDialog open={dialog === "cli"} onClose={() => setDialog(null)} />
      <CreateServiceTokenDialog open={dialog === "service"} onClose={() => setDialog(null)} />
      <RevokeTokenDialog target={revoking} onClose={() => setRevoking(null)} />
    </>
  );
}
