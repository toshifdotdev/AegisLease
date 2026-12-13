"use client";

import { EmptyMark } from "../empty-mark";

import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@heroui/react";
import { Bot, Copy, Plus, Sparkles } from "lucide-react";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import { useServerNow } from "@/lib/server-clock";
import type { AgentIdentityRecord, AgentUsageReport, LeaseRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { formatDuration, isLive, secondsLeft, timeAgo } from "../leases/lease-model";
import { RevokeGrantPreview } from "../leases/revoke-grant-preview";
import { PageHeader } from "../section-page";
import { sectionHref } from "../sections";
import { EnvDot, fieldClass, Holder, Segmented, Tag } from "../ui";
import { useProjectLeases } from "../use-attention";
import { CreateProxyDialog } from "./create-proxy-dialog";
import { denialBreakdown, denialLabel } from "./denials";
import { forecastCap, type SpendSample } from "./spend-forecast";
import { useSpendSamples } from "./use-spend-forecast";

type Tab = "tokens" | "agents" | "connect";
const th = "px-4 py-2.5 text-left text-xs font-medium text-console-ink-3";
const td = "px-4 py-3 align-middle";
type LeaseUsage = NonNullable<AgentUsageReport["agents"][number]["leases"]>[number];

/** AI proxy & MCP: tokens agents call APIs with, the agents themselves, and how to connect one. */
export function ProxyPage() {
  const { activeProject, activeOrg, canManage } = useConsole();
  const pid = activeProject?.id;
  const leases = useProjectLeases();
  const agents = useQuery({
    queryKey: ["agents", pid], enabled: Boolean(pid),
    queryFn: () => apiFetch<{ agents: AgentIdentityRecord[] }>(`/api/projects/${pid}/agents?limit=200`).then((r) => r.agents ?? []),
  });
  const usage = useQuery({
    queryKey: ["agent-usage", pid], enabled: Boolean(pid), refetchInterval: 15_000,
    queryFn: () => apiFetch<AgentUsageReport>(`/api/projects/${pid}/agent-usage`),
  });
  const now = useServerNow();
  const samples = useSpendSamples(pid, usage.data);
  const [tab, setTab] = useState<Tab>("tokens");
  const [creating, setCreating] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [labelFilter, setLabelFilter] = useState("");

  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("view");
    if (v === "agents" || v === "connect") setTab(v);
  }, []);
  const go = (t: Tab) => { setTab(t); window.history.replaceState(null, "", t === "tokens" ? sectionHref("proxy") : `${sectionHref("proxy")}?view=${t}`); };

  const tokens = useMemo(() => (leases.data ?? []).filter((l) => l.type === "SCOPED_PROXY" && isLive(l)).sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt)), [leases.data]);
  const labelQuery = labelFilter.trim().toLowerCase();
  const matchingTokens = labelQuery
    ? tokens.filter((token) => token.labels?.some((label) => label.toLowerCase().includes(labelQuery)))
    : tokens;
  const usageByLease = useMemo(() => new Map((usage.data?.agents ?? []).flatMap((a) => (a.leases ?? []).map((l) => [l.leaseId, l] as const))), [usage.data]);
  const allowed = activeOrg?.quotas.allowScopedProxy !== false;
  const liveAgents = (agents.data ?? []).filter((a) => !a.revokedAt);

  if (!activeProject) {
    return (<><PageHeader id="proxy" /><p className="rounded-xl border border-dashed border-console-line-strong px-6 py-14 text-center text-console-ink-3">Create or pick a project to give agents API access.</p></>);
  }

  return (
    <>
      <PageHeader id="proxy" actions={
        <div className="flex items-center gap-2">
          {canManage && <Button size="sm" variant="secondary" onPress={() => setRegistering(true)}><Plus className="h-3.5 w-3.5" />Register agent</Button>}
          <Button size="sm" variant="primary" isDisabled={!allowed} onPress={() => setCreating(true)}><Bot className="h-3.5 w-3.5" />Create proxy token</Button>
        </div>
      } />

      {!allowed && (
        <div className="mb-4 flex items-center gap-3 rounded-lg border border-[var(--al-accent)]/25 bg-[var(--al-accent)]/[0.05] px-4 py-2.5">
          <Sparkles className="h-4 w-4 shrink-0 text-[var(--al-accent)]" aria-hidden />
          <p className="flex-1">Proxy tokens come with the Ward plan and above. <span className="text-console-ink-2">Agents can still read databases through <code className="font-console-mono text-xs">aegis_query</code>.</span></p>
          <Link href={`${sectionHref("billing")}?upgrade=WARD`} className="shrink-0 font-medium hover:underline">See plans</Link>
        </div>
      )}

      <div role="tablist" aria-label="AI proxy and MCP" className="mb-4 flex gap-5 border-b border-console-line">
        {([["tokens", "Proxy tokens", tokens.length], ["agents", "Agents", liveAgents.length], ["connect", "Connect an agent", null]] as const).map(([id, label, n]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => go(id)}
            className={`relative -mb-px flex h-9 items-center gap-1.5 border-b-2 font-medium transition-colors ${tab === id ? "border-[var(--al-accent)] text-console-ink" : "border-transparent text-console-ink-3 hover:text-console-ink-2"}`}>
            {label}{n !== null && <span className="text-xs tabular-nums text-console-ink-3">{n}</span>}
          </button>
        ))}
      </div>

      {tab === "tokens" && (
        <section role="tabpanel" aria-label="Proxy tokens" className="overflow-hidden console-card">
          {tokens.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-console-line px-4 py-3">
              <label htmlFor="proxy-label-filter" className="text-xs text-console-ink-2">Filter by label</label>
              <input id="proxy-label-filter" type="search" placeholder="e.g. ticket=OPS-12" value={labelFilter}
                onChange={(e) => setLabelFilter(e.target.value)} className={`${fieldClass} w-44! font-console-mono text-xs`} />
              {labelQuery && <span role="status" className="text-xs text-console-ink-3">{matchingTokens.length} of {tokens.length} token{tokens.length === 1 ? "" : "s"}</span>}
            </div>
          )}
          {leases.isLoading ? (
            <div className="space-y-px" role="status" aria-label="Loading tokens">{[0, 1].map((i) => <div key={i} className="h-14 animate-pulse bg-white/[0.02]" />)}</div>
          ) : leases.isError && !leases.data ? (
            <div className="space-y-2 px-6 py-12 text-center">
              <p className="text-console-ink-3">Couldn’t load proxy tokens.</p>
              <Button size="sm" variant="secondary" onPress={() => void leases.refetch()}>Try again</Button>
            </div>
          ) : tokens.length === 0 ? (
            <div className="px-6 py-9 text-center text-console-ink-3">
              <EmptyMark kind="proxy" />
              No live proxy tokens. Create one, or let an agent create its own through <code className="font-console-mono text-xs">aegis_proxy_call</code>.
            </div>
          ) : matchingTokens.length === 0 ? (
            <div className="space-y-2 px-6 py-12 text-center">
              <p className="text-console-ink-3">No live tokens match this label.</p>
              <Button size="sm" variant="secondary" onPress={() => setLabelFilter("")}>Clear filter</Button>
            </div>
          ) : <TokenTable tokens={matchingTokens} usage={usageByLease} samples={samples} now={now} />}
        </section>
      )}
      {tab === "agents" && <AgentsTable agents={agents.data ?? []} usage={usage.data} loading={agents.isLoading} now={now} />}
      {tab === "connect" && <ConnectPanel />}

      <CreateProxyDialog open={creating} onClose={() => setCreating(false)} agents={agents.data ?? []} />
      <RegisterAgentDialog open={registering} onClose={() => setRegistering(false)} />
    </>
  );
}

function Meter({ used, max, label }: { used: number; max: number; label: string }) {
  const ratio = max > 0 ? Math.min(1, used / max) : 0;
  const hot = ratio >= 0.9;
  return (
    <div className="min-w-[120px] max-sm:min-w-0">
      <div className={`tabular-nums ${hot ? "text-brand-amber" : "text-console-ink"}`}>{label}</div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
        <div className={`h-full rounded-full ${hot ? "bg-brand-amber" : "bg-[linear-gradient(90deg,var(--al-teal),var(--al-blue))]"}`} style={{ width: `${Math.max(ratio * 100, 1.5)}%` }} />
      </div>
    </div>
  );
}

const tokensText = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** Settled spend, plus what calls in flight are holding, against the cap. */
function SpendMeter({ u, cap }: { u: LeaseUsage; cap: number }) {
  const spent = u.spentUsd ?? 0;
  const held = u.reservedUsd ?? 0;
  const ratio = Math.min(1, (spent + held) / cap);
  const hot = ratio >= 0.9;
  const tokens = (u.inputTokens ?? 0) + (u.outputTokens ?? 0);
  return (
    <div className="min-w-[140px] max-sm:min-w-0" title={u.meter === "requests" ? "Fixed price per request" : `Metered from the provider's token usage${held ? `; $${held.toFixed(4)} held for calls in flight` : ""}`}>
      <div className={`tabular-nums ${hot ? "text-brand-amber" : "text-console-ink"}`}>${spent.toFixed(2)} of ${cap.toFixed(2)}</div>
      <div className="relative mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
        <div className="absolute inset-y-0 left-0 rounded-full bg-white/15 transition-[width] duration-500" style={{ width: `${ratio * 100}%` }} />
        <div className={`console-grow-x absolute inset-y-0 left-0 rounded-full ${hot ? "bg-brand-amber" : "bg-[linear-gradient(90deg,var(--al-teal),var(--al-blue))]"}`} style={{ width: `${Math.max((spent / cap) * 100, 1.5)}%` }} />
      </div>
      <div className="mt-1 text-[11px] tabular-nums text-console-ink-3">{u.meter === "requests" ? "per request" : tokens ? `${tokensText(tokens)} tokens` : "tokens metered"}</div>
    </div>
  );
}

const forecastTime = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function TokenTable({ tokens, usage, samples, now }: {
  tokens: LeaseRecord[]; usage: Map<string, LeaseUsage>; samples: Map<string, SpendSample[]>; now: number;
}) {
  const { notify, activeProject } = useConsole();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<string | null>(null);
  const selectedToken = tokens.find((token) => token.id === confirming);
  const revoke = async (l: LeaseRecord) => {
    setConfirming(null);
    try {
      await apiFetch(`/api/leases/${l.id}/revoke`, { method: "POST", body: JSON.stringify({ reason: "console_manual_revoke" }) });
      notify("ok", "Proxy token revoked. Its next request is refused.");
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      await queryClient.invalidateQueries({ queryKey: ["leases", activeProject?.id] });
      await queryClient.invalidateQueries({ queryKey: ["agent-usage", activeProject?.id] });
    }
  };
  return (
    <div className="relative overflow-x-auto">
      <table role="table" className="w-full border-collapse text-[13px] max-sm:block" aria-label="Live proxy tokens">
        <thead role="rowgroup" className="max-sm:sr-only">
          <tr role="row" className="border-b border-console-line">
            <th role="columnheader" scope="col" className={th}>Held by</th>
            <th role="columnheader" scope="col" className={th}>Requests</th>
            <th role="columnheader" scope="col" className={`${th} hidden max-sm:table-cell md:table-cell`}>Spend</th>
            <th role="columnheader" scope="col" className={th}>Time left</th>
            <th role="columnheader" scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="max-sm:block max-sm:space-y-2 max-sm:p-2">
          {tokens.map((l) => {
            const u = usage.get(l.id);
            const capAt = u?.spendCapUsd ? forecastCap(samples.get(l.id) ?? [], u.spendCapUsd, Date.parse(l.expiresAt), now) : null;
            const forecast = capAt !== null ? `Cap around ${forecastTime.format(capAt)} UTC at this rate` : null;
            return (
              <tr key={l.id} role="row" className="border-b border-console-line hover:bg-white/[0.025] max-sm:grid max-sm:grid-cols-2 max-sm:rounded-lg max-sm:border sm:last:border-b-0">
                <td role="cell" className={`${td} max-sm:col-span-2 max-sm:min-w-0 max-sm:border-b max-sm:border-console-line`}>
                  <Holder issuedTo={l.issuedTo} sub={<span className="flex items-center gap-1.5"><EnvDot env={l.environment.name} />{l.environment.name}{l.heartbeatIntervalSeconds ? ` · heartbeat ${l.heartbeatIntervalSeconds}s` : ""}</span>} />
                  {Boolean(l.labels?.length) && (
                    <div className="mt-1.5 flex max-w-[13rem] flex-wrap gap-1 pl-[38px] sm:max-w-sm">
                      {l.labels?.map((label) => (
                        <Tag key={label} className="h-auto! max-w-full py-1 font-console-mono">
                          <span className="break-all whitespace-normal">{label}</span>
                        </Tag>
                      ))}
                    </div>
                  )}
                  {u?.secretEcho && <div className="mt-1.5 pl-[38px]" title="The provider sent the real key back in a response. AegisLease removed it before the agent saw it."><Tag tone="warn">Credential echo blocked</Tag></div>}
                  {u?.denials && u.denials.total > 0 && (
                    <div className="mt-1.5 pl-[38px]" title={`Refused: ${denialBreakdown(u.denials.byCode)}`}>
                      <Tag tone="warn">{u.denials.total} refused{u.denials.lastCode ? ` · last: ${denialLabel(u.denials.lastCode)}` : ""}</Tag>
                    </div>
                  )}
                  {forecast && <p className="mt-1.5 max-w-52 pl-[38px] text-xs text-console-ink-2 max-sm:hidden md:hidden">{forecast}</p>}
                </td>
                <td role="cell" className={`${td} max-sm:min-w-0`}>
                  <span aria-hidden className="mb-1 hidden text-xs text-console-ink-3 max-sm:block">Requests</span>
                  {u?.maxRequests ? <Meter used={u.usedRequests ?? 0} max={u.maxRequests} label={`${u.usedRequests ?? 0} of ${u.maxRequests}`} /> : <span className="text-console-ink-3">—</span>}
                </td>
                <td role="cell" className={`${td} hidden max-sm:block max-sm:min-w-0 md:table-cell`}>
                  <span aria-hidden className="mb-1 hidden text-xs text-console-ink-3 max-sm:block">Spend</span>
                  {u?.spendCapUsd ? <SpendMeter u={u} cap={u.spendCapUsd} />
                    : <span className="text-console-ink-3">{u?.spentUsd ? `$${u.spentUsd.toFixed(2)} · no cap` : "No cap set"}</span>}
                  {forecast && <p className="mt-1 max-w-48 text-xs text-console-ink-2">{forecast}</p>}
                </td>
                <td role="cell" className={`${td} tabular-nums text-console-ink-2 max-sm:border-t max-sm:border-console-line`}>
                  <span aria-hidden className="mb-1 hidden text-xs text-console-ink-3 max-sm:block">Time left</span>
                  {formatDuration(secondsLeft(l, now))}
                </td>
                <td role="cell" className={`${td} whitespace-nowrap text-right max-sm:flex max-sm:items-center max-sm:justify-end max-sm:border-t max-sm:border-console-line`}>
                  <button type="button" onClick={() => setConfirming(l.id)} className="h-7 rounded-md px-2.5 text-xs font-medium text-[var(--al-red)] hover:bg-[var(--al-red)]/10">Revoke</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {selectedToken && <RevokeGrantPreview lease={selectedToken} busy={false} onClose={() => setConfirming(null)} onConfirm={() => void revoke(selectedToken)} />}
    </div>
  );
}

function AgentsTable({ agents, usage, loading, now }: { agents: AgentIdentityRecord[]; usage?: AgentUsageReport; loading: boolean; now: number }) {
  const { canManage, notify, activeProject } = useConsole();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<string | null>(null);
  const byAgent = new Map((usage?.agents ?? []).filter((a) => a.agentId).map((a) => [a.agentId!, a]));
  const live = agents.filter((a) => !a.revokedAt);
  const selectedAgent = live.find((agent) => agent.id === confirming);
  const tokenCount = selectedAgent ? byAgent.get(selectedAgent.id)?.activeLeases : undefined;
  const countLabel = tokenCount === 1 ? "1 token" : `${tokenCount} tokens`;

  const revoke = async (a: AgentIdentityRecord) => {
    setConfirming(null);
    try {
      const res = await apiFetch<{ revokedLeases?: number }>(`/api/projects/${activeProject!.id}/agents/${a.id}`, { method: "DELETE" });
      notify("ok", `Revoked ${a.name}${res.revokedLeases ? ` and its ${res.revokedLeases} live token${res.revokedLeases === 1 ? "" : "s"}` : ""}.`);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      await Promise.all(["agents", "agent-usage", "leases"].map((k) => queryClient.invalidateQueries({ queryKey: [k, activeProject?.id] })));
    }
  };

  return (
    <section role="tabpanel" aria-label="Agents" className="overflow-hidden console-card">
      {loading ? (
        <div className="space-y-px" role="status" aria-label="Loading agents">{[0, 1].map((i) => <div key={i} className="h-14 animate-pulse bg-white/[0.02]" />)}</div>
      ) : live.length === 0 ? (
        <div className="px-6 py-12 text-center text-console-ink-3">
          No agents registered. Registering one gives its tokens a name in usage reports and lets you revoke everything it holds at once.
        </div>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full border-collapse text-[13px]" aria-label="Agents">
            <thead>
              <tr className="border-b border-console-line">
                <th scope="col" className={th}>Agent</th>
                <th scope="col" className={`${th} text-right`}>Live tokens</th>
                <th scope="col" className={`${th} text-right`}>Requests used</th>
                <th scope="col" className={`${th} hidden md:table-cell`}>Registered</th>
                <th scope="col" className={`${th} w-px`}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {live.map((a) => {
                const u = byAgent.get(a.id);
                return (
                  <tr key={a.id} className="border-b border-console-line last:border-b-0 hover:bg-white/[0.025]">
                    <td className={td}><Holder issuedTo={`agent:${a.name}`} sub={a.description ?? undefined} /></td>
                    <td className={`${td} text-right tabular-nums`}>{u?.activeLeases ?? 0}</td>
                    <td className={`${td} text-right tabular-nums text-console-ink-2`}>{u?.totalUsed ?? 0}</td>
                    <td className={`${td} hidden text-console-ink-3 md:table-cell`}>{timeAgo(a.createdAt, now)}</td>
                    <td className={`${td} whitespace-nowrap text-right`}>
                      {canManage && <button type="button" onClick={() => setConfirming(a.id)} className="h-7 rounded-md px-2.5 text-xs font-medium text-[var(--al-red)] hover:bg-[var(--al-red)]/10">Revoke</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {selectedAgent && canManage && <FormModal open danger busy={false}
        title={`Revoke ${selectedAgent.name}?`}
        description="The agent identity and its active proxy tokens will be revoked. Future requests with those tokens will be refused."
        submitLabel={tokenCount ? `Revoke agent and ${countLabel}` : "Confirm revoke"}
        onClose={() => setConfirming(null)} onSubmit={() => void revoke(selectedAgent)}>
        <div className="rounded-lg border border-console-line p-3">
          <Holder issuedTo={`agent:${selectedAgent.name}`} />
          <p className="mt-2 text-xs text-console-ink-3">{tokenCount === undefined
            ? "Live token count unavailable from the usage report." : `${countLabel} shown as active in the usage report.`}</p>
        </div>
      </FormModal>}
    </section>
  );
}

type McpMode = "standard" | "read-only";
const TOOLS = [
  ["aegis_query", "Runs one read-only SQL statement and returns rows without a password.", "both"],
  ["aegis_whoami", "Shows the token’s identity and scope.", "both"],
  ["aegis_list_projects", "Lists visible projects and environments.", "both"],
  ["aegis_list_secret_keys", "Lists secret names and metadata.", "both"],
  ["aegis_list_agents", "Lists registered agents.", "both"],
  ["aegis_proxy_call", "Makes an upstream API request using a proxy lease.", "standard"],
  ["aegis_revoke_lease", "Ends a lease early.", "standard"],
  ["aegis_heartbeat", "Keeps a lease alive.", "standard"],
  ["aegis_share_burn_link", "Creates a one-time link.", "standard"],
  ["aegis_lease_database", "Issues a database login and returns its password.", "local"],
] as const;

function ConnectPanel() {
  const { copyText } = useConsole();
  const [mode, setMode] = useState<McpMode>("standard");
  const readOnly = mode === "read-only";
  const stdio = JSON.stringify({
    mcpServers: { aegislease: { command: "npx", args: ["-y", "@aegislease/mcp-server", ...(readOnly ? ["--read-only"] : [])], env: { AEGIS_API_URL: API_BASE_URL, AEGIS_API_TOKEN: "agl_st_…" } } },
  }, null, 2);
  const readOnlyHeader = readOnly ? "\nX-Aegis-MCP-Read-Only: 1" : "";
  const hosted = `POST ${API_BASE_URL}/api/mcp\nAuthorization: Bearer agl_st_…\nContent-Type: application/json${readOnlyHeader}\n\n{"jsonrpc":"2.0","id":1,"method":"tools/list"}`;
  const block = (title: string, text: string, value: string, label: string) => (
    <div className="console-card">
      <div className="flex items-center justify-between border-b border-console-line px-4 py-2.5">
        <div><div className="font-medium">{title}</div><div className="text-xs text-console-ink-3">{text}</div></div>
        <button type="button" aria-label={`Copy ${label}`} onClick={() => copyText(value, label)} className="flex shrink-0 items-center gap-1.5 text-xs text-[var(--al-accent)] hover:underline"><Copy className="h-3 w-3" aria-hidden />Copy</button>
      </div>
      <pre className="overflow-x-auto px-4 py-3 font-console-mono text-xs leading-relaxed text-console-ink-2">{value}</pre>
    </div>
  );
  return (
    <section role="tabpanel" aria-label="Connect an agent" className="space-y-4">
      <Segmented label="MCP mode" value={mode} onChange={setMode} options={[
        { id: "standard", label: "Standard" },
        { id: "read-only", label: "Read-only" },
      ]} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {block("Local agent", "For Claude, Cursor and VS Code.", stdio, "MCP config")}
        {block("Hosted endpoint", readOnly ? "Send the read-only header on every request." : "JSON-RPC over HTTPS.", hosted, "MCP request")}
      </div>
      <div className="overflow-hidden console-card">
        <table className="w-full table-fixed border-collapse text-[13px]" aria-label="MCP tools">
          <thead><tr className="border-b border-console-line"><th scope="col" className={`${th} w-1/2 sm:w-2/5`}>Tool</th><th scope="col" className={th}>What it does</th></tr></thead>
          <tbody>
            {TOOLS.map(([name, what, availability]) => (
              <tr key={name} className={`border-b border-console-line last:border-b-0 transition-opacity ${readOnly && availability !== "both" ? "opacity-45" : ""}`}>
                <td className={td}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {/* Wrap long names after an underscore on phones, never mid-word. */}
                    <code className="min-w-0 font-console-mono text-xs text-console-ink">
                      {name.split("_").map((part, i) => <Fragment key={i}>{i > 0 && <>_<wbr /></>}{part}</Fragment>)}
                    </code>
                    <Tag tone={availability === "both" && readOnly ? "ok" : "neutral"}>
                      {availability === "both" ? "Both modes" : availability === "standard" ? "Standard only" : "Local opt-in"}
                    </Tag>
                  </div>
                </td>
                <td className={`${td} text-console-ink-2`}>{what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-console-ink-3">
        Use an environment-locked <Link href={sectionHref("team")} className="text-[var(--al-accent)] hover:underline">service token</Link>.
        Read-only mode limits MCP tools. Token permissions still apply.
        The database password tool requires standard local mode with <code className="break-all font-console-mono text-xs">AEGIS_MCP_ALLOW_DB_CREDENTIALS=1</code>.
      </p>
    </section>
  );
}

function RegisterAgentDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeProject, notify } = useConsole();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => { onClose(); setName(""); setDescription(""); };
  const submit = async () => {
    if (!activeProject) return;
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${activeProject.id}/agents`, { method: "POST", body: JSON.stringify({ name: name.trim(), description: description.trim() || undefined }) });
      await queryClient.invalidateQueries({ queryKey: ["agents", activeProject.id] });
      notify("ok", `Registered ${name.trim()}.`);
      close();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen={open} onOpenChange={(o) => !o && close()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="sm">
          <Modal.Dialog aria-label="Register agent" className="font-console">
            <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              <Modal.Header className="flex flex-col items-start gap-1">
                <Modal.Heading className="text-[15px] font-semibold">Register agent</Modal.Heading>
                <p className="text-[13px] text-console-ink-3">A named identity for one agent. Its tokens are reported under this name, and revoking it ends all of them.</p>
              </Modal.Header>
              <Modal.Body className="space-y-4 py-4 text-[13px]">
                <label className="block">Name<input required autoFocus value={name} onChange={(e) => setName(e.target.value)} pattern="[A-Za-z0-9][A-Za-z0-9:_\-]{1,63}" title="2–64 letters, numbers, ':', '_' or '-'" placeholder="support-triage" className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} /></label>
                <label className="block">What it does <span className="text-console-ink-3">(optional)</span><input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Answers billing tickets from the replica" className={`mt-1.5 ${fieldClass}`} /></label>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onPress={close}>Cancel</Button>
                <Button type="submit" variant="primary" size="sm" isDisabled={busy || name.trim().length < 2}>{busy ? "Registering…" : "Register agent"}</Button>
              </Modal.Footer>
            </form>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
