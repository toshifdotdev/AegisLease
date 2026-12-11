import { createInterface } from "node:readline";
import { AegisApiClient } from "@aegislease/sdk";

/**
 * AegisLease MCP server — exposes ephemeral credential leasing to AI agents
 * over the Model Context Protocol (stdio transport, JSON-RPC 2.0, implemented
 * by hand so the package carries zero runtime dependencies beyond the SDK).
 *
 * Configuration (set in the agent's MCP server config):
 *   AEGIS_API_URL   — API base URL
 *   AEGIS_API_TOKEN — agl_pat_... / agl_st_... (prefer an env-locked service token)
 *   AEGIS_MCP_ALLOW_DB_CREDENTIALS=1 — also offer aegis_lease_database, which
 *     puts a temporary database password into the conversation. Off by default.
 *   AEGIS_MCP_READ_ONLY=1 or --read-only — expose only read tools, overriding
 *     the credential-tool opt-in.
 *
 * Design rule: no tool returns a secret value by default. Agents read data
 * through aegis_query (the server runs the statement and the credential never
 * leaves AegisLease), call APIs through aegis_proxy_call, and get burn links
 * and metadata. Leases this process issued are revoked when the session ends.
 */

const PROTOCOL_VERSION = "2024-11-05";
const MAX_QUERY_OUTPUT_CHARS = 20_000;

export interface McpHandlerOptions {
  /** Offer aegis_lease_database, which returns a database password. */
  allowCredentialTools?: boolean;
  /** Limit discovery and dispatch to tools explicitly marked read-only. */
  readOnly?: boolean;
  /** Called with every lease the tools issue, so the session can end them. */
  onLeaseIssued?: (leaseId: string) => void;
  /** Dead-man interval for issued leases; set when the session sends heartbeats. */
  heartbeatIntervalSeconds?: number;
}

function buildClient(): AegisApiClient {
  const apiUrl = process.env.AEGIS_API_URL ?? "http://localhost:4000";
  const apiToken = process.env.AEGIS_API_TOKEN ?? "";
  if (!apiToken) {
    throw new Error(
      "AEGIS_API_TOKEN is not set — configure an agl_pat_ or (preferred) an environment-locked agl_st_ token in your MCP server config"
    );
  }
  return new AegisApiClient({ apiUrl, apiToken });
}

interface McpTool {
  name: string;
  /** The tool only reads data and keeps credentials on the server. */
  readOnly?: true;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>) => Promise<string>;
}

function text(result: string) {
  return { content: [{ type: "text", text: result }] };
}

function buildTools(
  client: AegisApiClient,
  options: McpHandlerOptions = {},
  proxyLeaseCache: Map<
    string,
    { proxyToken: string; leaseId: string; expiresAtMs: number }
  > = new Map()
): McpTool[] {
  const track = (leaseId: string) => options.onLeaseIssued?.(leaseId);
  const ensureProxyLease = async (args: Record<string, unknown>) => {
    const cacheKey = JSON.stringify([
      args.projectId,
      args.environment,
      args.secretKey,
      args.upstreamBaseUrl,
      args.agentId ?? null,
    ]);
    const cached = proxyLeaseCache.get(cacheKey);
    if (cached && cached.expiresAtMs > Date.now() + 30_000) {
      return cached;
    }
    const res = await client.issueScopedProxyLease({
      projectId: String(args.projectId),
      environment: String(args.environment ?? "dev") as "dev" | "staging" | "prod",
      secretKey: String(args.secretKey),
      upstreamBaseUrl: String(args.upstreamBaseUrl),
      headerName: "Authorization",
      headerPrefix: "Bearer ",
      maxRequests: Number(args.maxRequests ?? 50),
      ttlSeconds: Number(args.ttlSeconds ?? 900),
      agentId: args.agentId ? String(args.agentId) : undefined,
      heartbeatIntervalSeconds: options.heartbeatIntervalSeconds,
    });
    track(res.lease.id);
    const entry = {
      proxyToken: res.proxy.proxyToken,
      leaseId: res.lease.id,
      expiresAtMs: Date.now() + res.proxy.ttlSeconds * 1000,
    };
    proxyLeaseCache.set(cacheKey, entry);
    return entry;
  };

  return [
    {
      name: "aegis_whoami",
      readOnly: true,
      description:
        "Verify the AegisLease identity and token scope behind this MCP server.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      handler: async () => JSON.stringify(await client.verifyWhoami(), null, 2),
    },
    {
      name: "aegis_list_projects",
      readOnly: true,
      description:
        "List the projects (with environments) visible to this token. Use a project id with the leasing tools.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      handler: async () => {
        const who = await client.verifyWhoami();
        const chunks: string[] = [];
        for (const org of who.organizations) {
          const res = await client.listOrgProjects(org.id);
          for (const project of res.projects) {
            const envs = (project.environments ?? [])
              .map((e) => e.name)
              .join(", ");
            chunks.push(`${project.id}  ${org.name}/${project.name}  [${envs}]`);
          }
        }
        return chunks.length > 0 ? chunks.join("\n") : "No projects visible.";
      },
    },
    {
      name: "aegis_list_secret_keys",
      readOnly: true,
      description:
        "List secret KEY NAMES (plus folder/tags) for a project environment. Never returns values — safe for model context.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "Project UUID" },
          environment: {
            type: "string",
            enum: ["dev", "staging", "prod"],
            description: "Environment name",
          },
        },
        required: ["projectId", "environment"],
        additionalProperties: false,
      },
      handler: async (args) => {
        const res = await client.listEnvironmentSecretMetadata({
          projectId: String(args.projectId),
          environment: String(args.environment) as "dev" | "staging" | "prod",
        });
        return res.secrets.length > 0
          ? res.secrets
              .map(
                (s) =>
                  `${s.key}  folder=${s.folder ?? "-"}  tags=[${s.tags.join(",")}]  v${s.currentVersion}`
              )
              .join("\n")
          : "No secrets in this environment.";
      },
    },
    {
      name: "aegis_query",
      readOnly: true,
      description:
        "Run ONE read-only SQL statement (SELECT, WITH … SELECT, or VALUES) on a project's PostgreSQL database and get the rows back. No credential enters this conversation: AegisLease issues a 60-second read-only login, runs the statement in a read-only transaction, returns at most maxRows rows and revokes the login.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "Project UUID" },
          environment: {
            type: "string",
            enum: ["dev", "staging", "prod"],
            description: "Environment whose database is queried",
          },
          sql: { type: "string", description: "A single SELECT, WITH … SELECT, or VALUES statement" },
          maxRows: { type: "integer", description: "Row limit, 1–1000 (default 100)" },
          databaseTargetId: { type: "string", description: "Database UUID when the environment has more than one" },
          grantRole: { type: "string", description: "Approved existing role to read as, e.g. analytics_ro" },
        },
        required: ["projectId", "environment", "sql"],
        additionalProperties: false,
      },
      handler: async (args) => {
        const res = await client.queryDatabase({
          projectId: String(args.projectId),
          environment: String(args.environment) as "dev" | "staging" | "prod",
          sql: String(args.sql),
          maxRows: args.maxRows === undefined ? undefined : Number(args.maxRows),
          databaseTargetId: args.databaseTargetId ? String(args.databaseTargetId) : undefined,
          grantRole: args.grantRole ? String(args.grantRole) : undefined,
        });
        const summary = `${res.rowCount} row${res.rowCount === 1 ? "" : "s"}${res.truncated ? " (more rows exist; narrow the query or raise maxRows)" : ""} in ${res.durationMs} ms. ` +
          `Temporary login ${res.revocation.state === "CONFIRMED" ? "revoked and confirmed gone" : "revocation pending"} (lease ${res.leaseId}).`;
        let body = JSON.stringify({ columns: res.columns, rows: res.rows });
        if (body.length > MAX_QUERY_OUTPUT_CHARS) body = `${body.slice(0, MAX_QUERY_OUTPUT_CHARS)}…(output truncated)`;
        return `${summary}\n${body}`;
      },
    },
    ...(options.allowCredentialTools ? [{
      name: "aegis_lease_database",
      description:
        "Lease a temporary PostgreSQL login and RETURN ITS PASSWORD into this conversation. Prefer aegis_query, which keeps the credential out of the conversation. Use this only when a tool you run needs a connection string. The login ends when this session ends, at TTL end, or with aegis_revoke_lease.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "Project UUID" },
          environment: {
            type: "string",
            enum: ["dev", "staging", "prod"],
            description: "Environment whose database target is leased",
          },
          scope: {
            type: "string",
            enum: ["READ_ONLY", "READ_WRITE"],
            description: "Grant scope — prefer READ_ONLY",
          },
          ttlSeconds: {
            type: "integer",
            description: "Lease lifetime in seconds (short is better)",
          },
        },
        required: ["projectId", "environment"],
        additionalProperties: false,
      },
      handler: async (args: Record<string, unknown>) => {
        const res = await client.issueDynamicPostgresLease({
          projectId: String(args.projectId),
          environment: String(args.environment) as "dev" | "staging" | "prod",
          scope: (String(args.scope ?? "READ_ONLY") === "READ_WRITE"
            ? "READ_WRITE"
            : "READ_ONLY") as "READ_ONLY" | "READ_WRITE",
          ttlSeconds: Number(args.ttlSeconds ?? 900),
          heartbeatIntervalSeconds: options.heartbeatIntervalSeconds,
        });
        track(res.lease.id);
        return [
          `leaseId: ${res.lease.id}`,
          `role: ${res.credentials.username}`,
          `expires: ${res.credentials.expiresAt} (ttl ${res.credentials.ttlSeconds}s)`,
          `connectionUrl: ${res.credentials.connectionUrl}`,
          `Revoke with aegis_revoke_lease (leaseId ${res.lease.id}) when done. It is also revoked when this session ends.`,
        ].join("\n");
      },
    } satisfies McpTool] : []),
    {
      name: "aegis_revoke_lease",
      description:
        "Immediately terminate a leased credential (terminates DB sessions and drops the role).",
      inputSchema: {
        type: "object",
        properties: {
          leaseId: { type: "string", description: "Lease UUID to revoke" },
        },
        required: ["leaseId"],
        additionalProperties: false,
      },
      handler: async (args) => {
        await client.revokeLease(String(args.leaseId), "mcp_agent_done");
        return `Lease ${String(args.leaseId)} revoked.`;
      },
    },
    {
      name: "aegis_heartbeat",
      description:
        "Send a heartbeat for an active lease (keeps the Dead-Man's Switch from reaping a still-running agent job).",
      inputSchema: {
        type: "object",
        properties: {
          leaseId: { type: "string", description: "Lease UUID" },
        },
        required: ["leaseId"],
        additionalProperties: false,
      },
      handler: async (args) => {
        const res = await client.sendLeaseHeartbeat(String(args.leaseId));
        return `Heartbeat accepted — status ${res.status}.`;
      },
    },
    {
      name: "aegis_proxy_call",
      description:
        "Call a third-party API (OpenAI, Stripe, ...) WITHOUT the API key entering this conversation: AegisLease injects the vault-stored credential server-side behind a policy firewall (method and path allowlists, request quota, rate limit). Returns the upstream response only.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "Project UUID" },
          environment: {
            type: "string",
            enum: ["dev", "staging", "prod"],
            description: "Environment whose vault secret is used",
          },
          secretKey: {
            type: "string",
            description:
              "Vault key holding the upstream credential (e.g. OPENAI_API_KEY)",
          },
          upstreamBaseUrl: {
            type: "string",
            description: "Upstream API origin, e.g. https://api.openai.com",
          },
          method: {
            type: "string",
            enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"],
            description: "HTTP method for the upstream call",
          },
          path: {
            type: "string",
            description: "Upstream path, e.g. /v1/chat/completions",
          },
          body: { type: "object", description: "JSON request body (optional)" },
          maxRequests: {
            type: "integer",
            description: "Total request quota for the underlying proxy lease",
          },
          ttlSeconds: {
            type: "integer",
            description: "Proxy lease lifetime in seconds",
          },
          agentId: {
            type: "string",
            description:
              "Registered agent identity (agent registry) for usage attribution",
          },
        },
        required: ["projectId", "secretKey", "upstreamBaseUrl", "path"],
        additionalProperties: false,
      },
      handler: async (args) => {
        let lease;
        try {
          lease = await ensureProxyLease(args);
        } catch {
          proxyLeaseCache.clear();
          lease = await ensureProxyLease(args);
        }
        let upstream;
        try {
          upstream = await client.proxyRequest({
            proxyToken: lease.proxyToken,
            path: String(args.path),
            method: args.method ? String(args.method) : "POST",
            body: args.body,
          });
        } catch {
          // Stale cached lease (expired/revoked) — mint a fresh one once.
          proxyLeaseCache.clear();
          lease = await ensureProxyLease(args);
          upstream = await client.proxyRequest({
            proxyToken: lease.proxyToken,
            path: String(args.path),
            method: args.method ? String(args.method) : "POST",
            body: args.body,
          });
        }
        const bodySnippet =
          upstream.bodyText.length > 4000
            ? upstream.bodyText.slice(0, 4000) + "…(truncated)"
            : upstream.bodyText;
        return `Upstream answered HTTP ${upstream.status}\n${bodySnippet}`;
      },
    },
    {
      name: "aegis_list_agents",
      readOnly: true,
      description:
        "List registered agent identities for a project (agent registry, used to attribute proxy usage).",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "Project UUID" },
        },
        required: ["projectId"],
        additionalProperties: false,
      },
      handler: async (args) => {
        const res = await client.listProjectAgents(String(args.projectId));
        return res.agents.length > 0
          ? res.agents
              .map(
                (a) =>
                  `${a.id}  ${a.name}${a.description ? ` — ${a.description}` : ""}`
              )
              .join("\n")
          : "No registered agents.";
      },
    },
    {
      name: "aegis_share_burn_link",
      description:
        "Create a one-time burn-after-reading secret link. The payload is encrypted in RAM and destroyed on first reveal.",
      inputSchema: {
        type: "object",
        properties: {
          payload: { type: "string", description: "Secret text to share" },
          label: { type: "string", description: "Optional label" },
          ttlSeconds: { type: "integer", description: "Link lifetime (30s–24h)" },
        },
        required: ["payload"],
        additionalProperties: false,
      },
      handler: async (args) => {
        const res = await client.createBurnLink({
          payload: String(args.payload),
          ttlSeconds: Number(args.ttlSeconds ?? 900),
          label: args.label ? String(args.label) : undefined,
        });
        return `One-time link created (token prefix ${res.tokenPrefix}, expires ${res.expiresAt}). Deliver the token to the recipient out-of-band; it self-destructs on first reveal.`;
      },
    },
  ];
}

export function createMcpMessageHandler(client: AegisApiClient, options: McpHandlerOptions = {}) {
  // Use the same registry for discovery and direct calls. New tools are
  // unavailable in read-only mode until explicitly classified.
  const tools = buildTools(client, options).filter((tool) => !options.readOnly || tool.readOnly);

  return async function handleMessage(
    message: Record<string, unknown>
  ): Promise<Record<string, unknown> | null> {
    const method = message.method as string | undefined;
    const id = message.id as number | string | undefined;

    // Notifications (no id) get no response.
    if (id === undefined || id === null) {
      return null;
    }

    try {
      if (method === "initialize") {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: {
              name: "aegislease-mcp",
              version: "0.1.0",
              title: "AegisLease — ephemeral credentials for agents",
            },
          },
        };
      }

      if (method === "tools/list") {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            tools: tools.map((t) => ({
              name: t.name,
              description: t.description,
              inputSchema: t.inputSchema,
            })),
          },
        };
      }

      if (method === "tools/call") {
        const params = (message.params ?? {}) as {
          name?: string;
          arguments?: Record<string, unknown>;
        };
        const tool = tools.find((t) => t.name === params.name);
        if (!tool) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown tool: ${params.name}` },
          };
        }
        const output = await tool.handler(params.arguments ?? {});
        return { jsonrpc: "2.0", id, result: text(output) };
      }

      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not supported: ${method}` },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: `AegisLease tool failed: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
          isError: true,
        },
      };
    }
  };
}

const SESSION_HEARTBEAT_SECONDS = 60;

/**
 * Keeps the leases a session issued alive while the session runs and revokes
 * them when it ends. If this process dies without cleaning up, the leases miss
 * their heartbeats and the server-side dead-man switch revokes them.
 */
export function createSessionLeaseTracker(client: AegisApiClient, heartbeatSeconds = SESSION_HEARTBEAT_SECONDS) {
  const leases = new Set<string>();
  const timer = setInterval(() => {
    for (const id of leases) {
      client.sendLeaseHeartbeat(id).catch((err: { status?: number }) => {
        // 404/409: the lease already ended. Stop tracking it.
        if (err?.status === 404 || err?.status === 409) leases.delete(id);
      });
    }
  }, (heartbeatSeconds * 1000) / 2);
  timer.unref();

  return {
    add: (leaseId: string) => { leases.add(leaseId); },
    get size() { return leases.size; },
    async endAll(timeoutMs = 5000): Promise<void> {
      clearInterval(timer);
      const ids = [...leases];
      leases.clear();
      await Promise.race([
        Promise.allSettled(ids.map((id) => client.revokeLease(id, "mcp_session_ended"))),
        new Promise((resolve) => setTimeout(resolve, timeoutMs).unref()),
      ]);
    },
  };
}

export async function runMcpServer(): Promise<void> {
  const client = buildClient();
  const tracker = createSessionLeaseTracker(client);
  const handleMessage = createMcpMessageHandler(client, {
    allowCredentialTools: process.env.AEGIS_MCP_ALLOW_DB_CREDENTIALS === "1",
    readOnly: process.argv.slice(2).includes("--read-only") || process.env.AEGIS_MCP_READ_ONLY === "1",
    onLeaseIssued: tracker.add,
    heartbeatIntervalSeconds: SESSION_HEARTBEAT_SECONDS,
  });

  let ending = false;
  const end = async (code: number) => {
    if (ending) return;
    ending = true;
    await tracker.endAll();
    process.exit(code);
  };
  process.on("SIGTERM", () => void end(0));
  process.on("SIGINT", () => void end(0));

  const rl = createInterface({ input: process.stdin, terminal: false });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(trimmed);
    } catch {
      return; // ignore malformed lines
    }
    void handleMessage(message)
      .then((response) => {
        if (response) {
          process.stdout.write(JSON.stringify(response) + "\n");
        }
      })
      .catch(() => undefined);
  });
  // The client closed stdin: the session is over, so end what it was given.
  rl.on("close", () => void end(0));
}

if (require.main === module) {
  runMcpServer().catch((err) => {
    console.error("[aegislease-mcp] fatal:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
