"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Copy, Cpu, Plus, Trash2 } from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import { NoirSelect } from "@/components/noir-select";
import type {
  AgentIdentityRecord,
  AgentUsageReport,
  CopyFn,
  NotifyFn,
  ProjectSummary,
} from "./types";

export function AiProxyAndAgentsView({
  project,
  selectedEnv,
  notify,
  copyText,
}: {
  project: ProjectSummary | undefined;
  selectedEnv: EnvironmentName;
  notify: NotifyFn;
  copyText: CopyFn;
}) {
  const [agents, setAgents] = useState<AgentIdentityRecord[]>([]);
  const [usageReport, setUsageReport] = useState<AgentUsageReport | null>(null);
  const [agentName, setAgentName] = useState("");
  const [agentDesc, setAgentDesc] = useState("");

  // Scoped proxy form
  const [secretKey, setSecretKey] = useState("LLM_GATEWAY_KEY");
  const [upstreamBaseUrl, setUpstreamBaseUrl] = useState(
    "https://llm-gateway.example.com"
  );
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [allowedPath, setAllowedPath] = useState("/v1/chat/completions");
  const [maxRequests, setMaxRequests] = useState(250);
  const [maxRpm, setMaxRpm] = useState(60);
  const [costPerReq, setCostPerReq] = useState("0.02");
  const [spendCap, setSpendCap] = useState("5.00");
  const [methods, setMethods] = useState<string[]>(["GET", "POST"]);
  const [mintedProxy, setMintedProxy] = useState<{
    proxyToken: string;
    proxyBaseUrl: string;
    tokenHeader: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    if (!project) return;
    try {
      const [agRes, usgRes] = await Promise.all([
        apiFetch<{ agents: AgentIdentityRecord[] }>(
          `/api/projects/${project.id}/agents`
        ),
        apiFetch<AgentUsageReport>(`/api/projects/${project.id}/agent-usage`),
      ]);
      setAgents(agRes.agents ?? []);
      setUsageReport(usgRes);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [project, notify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!project) {
    return (
      <div className="console-panel rounded-2xl p-10 text-center text-xs text-neutral-400">
        Select a project to configure AI-agent firewall proxies and MCP tools.
      </div>
    );
  }

  const toggleMethod = (verb: string) => {
    setMethods((prev) =>
      prev.includes(verb)
        ? prev.length > 1
          ? prev.filter((m) => m !== verb)
          : prev
        : [...prev, verb]
    );
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/projects/${project.id}/agents`, {
        method: "POST",
        body: JSON.stringify({
          name: agentName.trim(),
          description: agentDesc.trim() || undefined,
        }),
      });
      setAgentName("");
      setAgentDesc("");
      await loadData();
      notify("ok", "Registered autonomous agent identity");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleRevokeAgent = async (agentId: string) => {
    try {
      await apiFetch(`/api/projects/${project.id}/agents/${agentId}`, {
        method: "DELETE",
      });
      await loadData();
      notify("ok", "Revoked agent identity & active proxy leases");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const handleMintProxy = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{
        proxy: { proxyToken: string; proxyUrlPath: string; tokenHeader: string };
      }>("/api/leases/scoped-proxy", {
        method: "POST",
        body: JSON.stringify({
          projectId: project.id,
          environment: selectedEnv,
          secretKey: secretKey.trim().toUpperCase(),
          upstreamBaseUrl: upstreamBaseUrl.trim(),
          allowedMethods: methods,
          allowedPathPrefixes: allowedPath
            .split(",")
            .map((p) => p.trim())
            .filter(Boolean),
          maxRequests,
          maxRequestsPerMinute: maxRpm,
          costPerRequestUsd: Number(costPerReq) || undefined,
          spendCapUsd: Number(spendCap) || undefined,
          agentId: selectedAgentId || undefined,
          ttlSeconds: 3600,
        }),
      });
      setMintedProxy({
        proxyToken: res.proxy.proxyToken,
        proxyBaseUrl: `${API_BASE_URL}${res.proxy.proxyUrlPath}`,
        tokenHeader: res.proxy.tokenHeader,
      });
      await loadData();
      notify("ok", "Proxy token created");
    } catch (err) {
      notify("err", (err as Error).message);
    }
  };

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        aegislease: {
          command: "npx",
          args: ["-y", "@aegislease/mcp-server"],
          env: {
            AEGIS_API_URL: API_BASE_URL,
            AEGIS_API_TOKEN: "agl_pat_<YOUR_TOKEN>",
            AEGIS_PROJECT_ID: project.id,
          },
        },
      },
    },
    null,
    2
  );

  return (
    <div className="space-y-6">
      {mintedProxy && (
        <div className="specular-card rounded-2xl border border-white/30 bg-[#08080b] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs font-semibold text-white">
              Proxy token ready. The real {secretKey} stays in the vault. Copy the token now; it is shown once.
            </span>
            <button
              type="button"
              onClick={() => copyText(mintedProxy.proxyToken, "Proxy token")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy token
            </button>
          </div>
          <pre className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-black/70 p-3.5 font-mono text-xs text-neutral-100">
            {`curl -X POST "${mintedProxy.proxyBaseUrl}/v1/chat/completions" \\\n  -H "${mintedProxy.tokenHeader}: ${mintedProxy.proxyToken}" \\\n  -H "Content-Type: application/json"`}
          </pre>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Mint Policy-Aware AI Proxy */}
        <form
          onSubmit={handleMintProxy}
          className="console-panel space-y-4 rounded-2xl p-5 lg:col-span-7"
        >
          <div>
            <h3 className="text-sm font-semibold text-white">
              Mint Policy-Aware AI / Contractor API Proxy ({selectedEnv})
            </h3>
            <p className="text-xs text-neutral-400">
              Checked in one Redis Lua call before every request: allowed
              methods, allowed paths, requests per minute, total requests and
              an estimated spend limit (requests × your price per call).
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block font-mono text-[10px] uppercase text-neutral-400">
                Vault Secret Key
              </label>
              <input
                required
                value={secretKey}
                onChange={(e) => setSecretKey(e.target.value.toUpperCase())}
                className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label className="block font-mono text-[10px] uppercase text-neutral-400">
                Upstream Base Origin
              </label>
              <input
                required
                value={upstreamBaseUrl}
                onChange={(e) => setUpstreamBaseUrl(e.target.value)}
                className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label className="block font-mono text-[10px] uppercase text-neutral-400">
                Allowed Path Prefixes
              </label>
              <input
                required
                value={allowedPath}
                onChange={(e) => setAllowedPath(e.target.value)}
                className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block font-mono text-[10px] uppercase text-neutral-400">
                Bind to Agent Identity
              </label>
              <NoirSelect
                mono
                value={selectedAgentId}
                onChange={(v) => setSelectedAgentId(v)}
                options={[
                  { value: "", label: "Unbound / Ad-hoc" },
                  ...agents
                    .filter((a) => !a.revokedAt)
                    .map((a) => ({
                      value: a.id,
                      label: a.name,
                    })),
                ]}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-mono text-[10px] uppercase text-neutral-400">
                  Max Calls
                </label>
                <input
                  type="number"
                  value={maxRequests}
                  onChange={(e) => setMaxRequests(Number(e.target.value))}
                  className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-neutral-400">
                  Max RPM
                </label>
                <input
                  type="number"
                  value={maxRpm}
                  onChange={(e) => setMaxRpm(Number(e.target.value))}
                  className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-mono text-[10px] uppercase text-neutral-400">
                  $/Call Est
                </label>
                <input
                  value={costPerReq}
                  onChange={(e) => setCostPerReq(e.target.value)}
                  className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-neutral-400">
                  Est. limit ($)
                </label>
                <input
                  value={spendCap}
                  onChange={(e) => setSpendCap(e.target.value)}
                  className="noir-input mt-1 w-full rounded-lg px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(["GET", "POST", "PUT", "PATCH", "DELETE"] as const).map((verb) => (
              <button
                key={verb}
                type="button"
                onClick={() => toggleMethod(verb)}
                className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold transition ${
                  methods.includes(verb)
                    ? "bg-white text-neutral-950"
                    : "border border-white/10 bg-white/3 text-neutral-400"
                }`}
              >
                {verb}
              </button>
            ))}
          </div>

          <button
            type="submit"
            className="w-full rounded-xl bg-white py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
          >
            Create proxy token
          </button>
        </form>

        {/* Agent Identity Registry + MCP Snippet */}
        <div className="space-y-5 lg:col-span-5">
          <div className="console-panel space-y-3.5 rounded-2xl p-5">
            <h3 className="text-sm font-semibold text-white">
              Agent Identity Registry
            </h3>
            <form onSubmit={handleCreateAgent} className="flex gap-2">
              <input
                required
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="autonomous-deploy-agent"
                className="noir-input flex-1 rounded-lg px-3 py-2 font-mono text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-neutral-950"
              >
                <Plus className="h-3.5 w-3.5" />
                Register
              </button>
            </form>

            {agents.length > 0 && (
              <div className="divide-y divide-white/6 rounded-xl border border-white/8 bg-black/40">
                {agents.map((ag) => (
                  <div
                    key={ag.id}
                    className="flex items-center justify-between px-3.5 py-2 font-mono text-xs"
                  >
                    <span
                      className={
                        ag.revokedAt
                          ? "text-neutral-500 line-through"
                          : "text-white"
                      }
                    >
                      {ag.name}
                    </span>
                    {!ag.revokedAt ? (
                      <button
                        type="button"
                        onClick={() => handleRevokeAgent(ag.id)}
                        className="text-neutral-400 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <span className="text-[10px] text-rose-400">REVOKED</span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {usageReport && usageReport.agents.length > 0 && (
              <div className="pt-1 font-mono text-[11px] text-neutral-400 tabular-nums">
                {usageReport.agents.map((u) => (
                  <div
                    key={u.name}
                    className="flex justify-between py-0.5 text-neutral-300"
                  >
                    <span>{u.name}</span>
                    <span>
                      {u.totalUsed} calls used · {u.activeLeases} active
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="console-panel space-y-3 rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Cpu className="h-4 w-4" />
                <span>MCP Agent Server Config</span>
              </div>
              <button
                type="button"
                onClick={() => copyText(mcpSnippet, "mcp.json")}
                className="font-mono text-[11px] text-neutral-300 hover:text-white"
              >
                Copy JSON
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl border border-white/8 bg-black/60 p-3 font-mono text-[10px] leading-relaxed text-neutral-300">
              {mcpSnippet}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
