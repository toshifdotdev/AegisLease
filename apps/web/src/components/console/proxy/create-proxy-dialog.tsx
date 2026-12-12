"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@heroui/react";
import { Bot } from "lucide-react";
import { ProxyLabelsSchema, type EnvironmentName } from "@aegislease/shared";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import type { AgentIdentityRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { ShownOnce, type ShownCredential } from "../credential-dialog";
import { ENV_LABEL, formatLength } from "../leases/lease-model";
import { ConsoleSelect, EnvDot, fieldClass, Segmented } from "../ui";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const LENGTHS = [900, 3600, 4 * 3600, 86400];
type HeaderPreset = "bearer" | "x-api-key" | "custom";

/** A scoped proxy token: an agent calls an API through AegisLease without ever holding the real key. */
export function CreateProxyDialog({ open, onClose, agents }: { open: boolean; onClose: () => void; agents: AgentIdentityRecord[] }) {
  const { activeProject, activeOrg, env: consoleEnv, notify } = useConsole();
  const queryClient = useQueryClient();
  const [env, setEnv] = useState<EnvironmentName>(consoleEnv);
  const [secretKey, setSecretKey] = useState("");
  const [upstream, setUpstream] = useState("https://api.openai.com");
  const [preset, setPreset] = useState<HeaderPreset>("bearer");
  const [customHeader, setCustomHeader] = useState("");
  const [methods, setMethods] = useState<string[]>(["POST"]);
  const [paths, setPaths] = useState("/v1/chat/completions");
  const [maxRequests, setMaxRequests] = useState("200");
  const [rpm, setRpm] = useState("60");
  const [length, setLength] = useState(3600);
  const [agentId, setAgentId] = useState("");
  const [labels, setLabels] = useState("");
  const [meter, setMeter] = useState<"tokens" | "requests">("tokens");
  const [price, setPrice] = useState("");
  const [cap, setCap] = useState("");
  const [perCall, setPerCall] = useState("");
  const [heartbeat, setHeartbeat] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<ShownCredential | null>(null);

  useEffect(() => { if (open) { setEnv(consoleEnv); setIssued(null); } }, [open, consoleEnv]);

  const keys = useQuery({
    queryKey: ["secret-keys", activeProject?.id, env],
    enabled: open && Boolean(activeProject),
    queryFn: () => apiFetch<{ secrets: Array<{ key: string }> }>(`/api/projects/${activeProject!.id}/environments/${env}/secrets?limit=200`)
      .then((r) => r.secrets.map((s) => s.key)),
  });
  useEffect(() => {
    if (keys.data && !keys.data.includes(secretKey)) setSecretKey(keys.data.find((k) => /OPENAI|ANTHROPIC|LLM|API_KEY/.test(k)) ?? keys.data[0] ?? "");
  }, [keys.data, secretKey]);

  const maxLength = activeOrg?.quotas.maxLeaseTtlSeconds ?? 86400;
  const header = preset === "bearer" ? { headerName: "Authorization", headerPrefix: "Bearer " }
    : preset === "x-api-key" ? { headerName: "x-api-key", headerPrefix: "" }
      : { headerName: customHeader.trim(), headerPrefix: "" };
  const [blockedPaths, setBlockedPaths] = useState("");
  const pathList = paths.split(",").map((p) => p.trim()).filter(Boolean);
  const parsedLabels = ProxyLabelsSchema.safeParse(labels.split(/\r?\n/).map((label) => label.trim()).filter(Boolean));
  const labelError = parsedLabels.success ? null : parsedLabels.error.issues[0]?.message;
  const valid = !!secretKey && /^https?:\/\//.test(upstream.trim()) && !!header.headerName && methods.length > 0 && pathList.length > 0 && Number(maxRequests) >= 1;
  const close = () => { onClose(); setIssued(null); setLabels(""); };

  const submit = async () => {
    if (!activeProject || !valid || !parsedLabels.success) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ lease: { id: string; issuedTo: string }; proxy: { proxyToken: string; proxyUrlPath: string; tokenHeader: string } }>("/api/leases/scoped-proxy", {
        method: "POST",
        body: JSON.stringify({
          projectId: activeProject.id, environment: env, secretKey, upstreamBaseUrl: upstream.trim(), ...header,
          allowedMethods: methods, allowedPathPrefixes: pathList, blockedPathPrefixes: blockedPaths.split(",").map((p) => p.trim()).filter(Boolean), maxRequests: Number(maxRequests),
          ...(Number(rpm) > 0 && { maxRequestsPerMinute: Number(rpm) }),
          ttlSeconds: Math.min(length, maxLength),
          ...(agentId && { agentId }),
          ...(parsedLabels.data.length > 0 && { labels: parsedLabels.data }),
          ...(meter === "requests" && Number(price) > 0 && { costPerRequestUsd: Number(price) }),
          ...(meter === "tokens" && Number(perCall) > 0 && { maxCostPerCallUsd: Number(perCall) }),
          ...(Number(cap) > 0 && { spendCapUsd: Number(cap) }),
          ...(heartbeat && { heartbeatIntervalSeconds: 60 }),
        }),
      });
      const base = `${API_BASE_URL}${res.proxy.proxyUrlPath}`;
      const examplePath = pathList[0]!.replace(/\/$/, "");
      setIssued({
        title: "Proxy token created",
        subtitle: `${secretKey} stays in the vault; this token reaches ${new URL(upstream.trim()).host}${examplePath} for ${res.lease.issuedTo}`,
        rows: [
          { label: "Proxy token", value: res.proxy.proxyToken },
          { label: "Base URL", value: base },
          { label: "Example", value: `curl -X ${methods[0]} "${base}${examplePath}" \\\n  -H "${res.proxy.tokenHeader}: ${res.proxy.proxyToken}" \\\n  -H "Content-Type: application/json"` },
        ],
      });
      await queryClient.invalidateQueries({ queryKey: ["leases", activeProject.id] });
      await queryClient.invalidateQueries({ queryKey: ["agent-usage", activeProject.id] });
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (m: string) => setMethods((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m]));

  return (
    <Modal isOpen={open} onOpenChange={(o) => !o && close()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="lg">
          <Modal.Dialog aria-label="Create proxy token" className="font-console sm:max-w-[640px]">
            {issued ? <ShownOnce credential={issued} onDone={close} /> : (
              <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
                <Modal.Header className="flex shrink-0 flex-col items-start gap-1">
                  <Modal.Heading className="text-[15px] font-semibold">Create proxy token</Modal.Heading>
                  <p className="text-[13px] text-console-ink-3">The agent sends requests to AegisLease with this token. AegisLease checks the limits below, adds the real key and forwards the call. The key never leaves the vault.</p>
                </Modal.Header>
                <Modal.Body className="min-h-0 flex-1 space-y-5 overflow-y-auto py-4 text-[13px]">
                  <Segmented label="Environment" value={env} onChange={setEnv}
                    options={(["prod", "staging", "dev"] as EnvironmentName[]).map((e) => ({ id: e, label: <><EnvDot env={e} />{e === "prod" ? "Prod" : e === "staging" ? "Staging" : "Dev"}</> }))} />

                  <div className="grid gap-4 sm:grid-cols-2">
                    {keys.data && keys.data.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-console-line-strong px-3 py-2 text-console-ink-3 sm:col-span-2">
                        No secrets in {ENV_LABEL[env]} yet. Add the API key under Secrets first.
                      </p>
                    ) : (
                      <ConsoleSelect label="API key from the vault" value={secretKey} onChange={setSecretKey} placeholder={keys.isLoading ? "Loading…" : "Choose a secret"}
                        options={(keys.data ?? []).map((k) => ({ id: k, textValue: k, label: <span className="font-console-mono text-xs">{k}</span> }))} />
                    )}
                    <label className="block">API base URL
                      <input required value={upstream} onChange={(e) => setUpstream(e.target.value)} placeholder="https://api.openai.com" className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-console-ink-2">How the key is sent</div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Segmented label="Key header" value={preset} onChange={setPreset} options={[
                        { id: "bearer", label: "Authorization: Bearer" }, { id: "x-api-key", label: "x-api-key" }, { id: "custom", label: "Other header" },
                      ]} />
                      {preset === "custom" && <input aria-label="Header name" value={customHeader} onChange={(e) => setCustomHeader(e.target.value)} placeholder="X-Api-Token" className={`${fieldClass} w-44 font-console-mono text-xs`} />}
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-[auto_1fr]">
                    <div className="space-y-1.5">
                      <div className="text-console-ink-2">Allowed methods</div>
                      <div role="group" aria-label="Allowed methods" className="flex gap-1">
                        {METHODS.map((m) => (
                          <button key={m} type="button" aria-pressed={methods.includes(m)} onClick={() => toggle(m)}
                            className={`h-7 rounded-md px-2 font-console-mono text-[11px] transition-colors ${methods.includes(m) ? "bg-console-raised text-console-ink shadow-[inset_0_0_0_1px_var(--al-line-strong)]" : "text-console-ink-3 hover:text-console-ink-2"}`}>{m}</button>
                        ))}
                      </div>
                    </div>
                    <label className="block">Allowed paths <span className="text-console-ink-3">(comma-separated prefixes)</span>
                      <input value={paths} onChange={(e) => setPaths(e.target.value)} className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
                    </label>
                  </div>

                  <div>
                    <label className="block">Blocked paths <span className="text-console-ink-3">(optional)</span>
                      <input value={blockedPaths} onChange={(e) => setBlockedPaths(e.target.value)} placeholder="/oauth/token, /v1/tokens" aria-describedby="blocked-paths-hint" className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
                    </label>
                    <p id="blocked-paths-hint" className="mt-1 text-xs text-console-ink-3">Refused before they reach the provider, even inside an allowed path. Use this for endpoints that issue new keys.</p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <label className="block">Total requests<input type="number" min={1} value={maxRequests} onChange={(e) => setMaxRequests(e.target.value)} className={`mt-1.5 ${fieldClass} tabular-nums`} /></label>
                    <label className="block">Per minute <span className="text-console-ink-3">(0 = no limit)</span><input type="number" min={0} value={rpm} onChange={(e) => setRpm(e.target.value)} className={`mt-1.5 ${fieldClass} tabular-nums`} /></label>
                    <ConsoleSelect label="Agent" value={agentId || "none"} onChange={(v) => setAgentId(v === "none" ? "" : v)}
                      options={[{ id: "none", textValue: "Not linked", label: "Not linked" }, ...agents.filter((a) => !a.revokedAt).map((a) => ({ id: a.id, textValue: a.name, label: <span className="flex items-center gap-2"><Bot className="h-3.5 w-3.5 text-[#a7abff]" />{a.name}</span> }))]} />
                  </div>

                  <div>
                    <label htmlFor="proxy-labels">Labels <span className="text-console-ink-3">(optional)</span></label>
                    <textarea id="proxy-labels" rows={2} value={labels} onChange={(e) => setLabels(e.target.value)}
                      placeholder={"ticket=OPS-12\nrun=nightly"}
                      aria-invalid={Boolean(labelError)} aria-describedby={labelError ? "proxy-labels-help proxy-labels-error" : "proxy-labels-help"}
                      className={`mt-1.5 ${fieldClass} h-auto! min-h-16 resize-y py-2 font-console-mono text-xs`} />
                    <p id="proxy-labels-help" className="mt-1 text-xs text-console-ink-3">Up to 20 labels, one key=value per line. Labels appear in the audit log. Keep secrets out.</p>
                    {labelError && <p id="proxy-labels-error" className="mt-1 text-xs text-[var(--al-red)]">{labelError}</p>}
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-console-ink-2">Ends after</div>
                    <Segmented label="Length" value={String(length)} onChange={(v) => setLength(Number(v))}
                      options={LENGTHS.map((l) => ({ id: String(l), label: formatLength(l), disabled: l > maxLength }))} />
                  </div>

                  <details className="group rounded-lg border border-console-line-strong px-3 py-2">
                    <summary className="cursor-pointer select-none text-console-ink-2">Spend cap and heartbeat</summary>
                    <div className="mt-3 space-y-3">
                      <Segmented label="Count spend by" size="sm" value={meter} onChange={setMeter} options={[
                        { id: "tokens", label: "Tokens used" }, { id: "requests", label: "Fixed price per request" },
                      ]} />
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block">Stop at ($)<input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} placeholder="5.00" className={`mt-1.5 ${fieldClass} tabular-nums`} /></label>
                        {meter === "tokens"
                          ? <label className="block">Most one call may cost ($)<input inputMode="decimal" value={perCall} onChange={(e) => setPerCall(e.target.value)} placeholder="1.00" className={`mt-1.5 ${fieldClass} tabular-nums`} /></label>
                          : <label className="block">Price per request ($)<input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.02" className={`mt-1.5 ${fieldClass} tabular-nums`} /></label>}
                      </div>
                      <p className="text-xs leading-relaxed text-console-ink-3">
                        {meter === "tokens"
                          ? "Each call holds the most it could cost (its prompt plus max_tokens) before it's sent, then pays what OpenAI or Anthropic report it used. Calls running at once can't pass the cap together. A call that sets no max_tokens, or uses a model AegisLease has no price for, holds and pays the per-call amount."
                          : "Every request counts the same price, for APIs that don't report token usage."}
                      </p>
                      <label className="flex cursor-pointer items-start gap-3">
                        <input type="checkbox" checked={heartbeat} onChange={(e) => setHeartbeat(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--al-accent)]" />
                        <span><span className="block text-console-ink">End early if the agent goes quiet</span><span className="block text-xs text-console-ink-3">The agent sends a heartbeat every minute; three missed beats revoke the token. The AegisLease MCP server does this for you.</span></span>
                      </label>
                    </div>
                  </details>
                </Modal.Body>
                <Modal.Footer className="flex shrink-0 justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onPress={close}>Cancel</Button>
                  <Button type="submit" variant="primary" size="sm" isDisabled={busy || !valid || !parsedLabels.success}>{busy ? "Creating…" : "Create token"}</Button>
                </Modal.Footer>
              </form>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
