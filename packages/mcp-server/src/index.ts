import { AegisApiClient } from "@aegislease/sdk";
import { createInterface } from "node:readline";

/**
 * AegisLease MCP server — exposes ephemeral credential leasing to AI agents
 * over the Model Context Protocol (stdio transport, JSON-RPC 2.0, implemented
 * by hand so the package carries zero runtime dependencies beyond the SDK).
 *
 * Configuration (set in the agent's MCP server config):
 *   AEGIS_API_URL   — API base URL
 *   AEGIS_API_TOKEN — agl_pat_... / agl_st_... (prefer an env-locked service token)
 *
 * Design rule: NO tool ever returns a static secret value. Agents get
 * ephemeral PostgreSQL roles (auto-expiring, connection-capped, revocable),
 * burn-link URLs, and metadata — the raw upstream API keys stay inside
 * AegisLease, unreachable from the model context.
 */

const PROTOCOL_VERSION = "2024-11-05";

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
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>) => Promise<string>;
}

function text(result: string) {
  return { content: [{ type: "text", text: result }] };
}

function buildTools(
  client: AegisApiClient,
  proxyLeaseCache: Map<
    string,
    { proxyToken: string; leaseId: string; expiresAtMs: number }
  > = new Map()
): McpTool[] {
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
    });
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
      description:
        "Verify the AegisLease identity and token scope behind this MCP server.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      handler: async () => JSON.stringify(await client.verifyWhoami(), null, 2),
    },
    {
      name: "aegis_list_projects",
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
      name: "aegis_lease_database",
      description:
        "Lease an EPHEMERAL PostgreSQL role (least-privilege, connection-capped, auto-expiring). Returns a connection URL that dies at TTL end — run your query now, then call aegis_revoke_lease when finished.",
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
      handler: async (args) => {
        const res = await client.issueDynamicPostgresLease({
          projectId: String(args.projectId),
          environment: String(args.environment) as "dev" | "staging" | "prod",
          scope: (String(args.scope ?? "READ_ONLY") === "READ_WRITE"
            ? "READ_WRITE"
            : "READ_ONLY") as "READ_ONLY" | "READ_WRITE",
          ttlSeconds: Number(args.ttlSeconds ?? 900),
        });
        return [
          `role: ${res.credentials.username}`,
          `expires: ${res.credentials.expiresAt} (ttl ${res.credentials.ttlSeconds}s)`,
          `connectionUrl: ${res.credentials.connectionUrl}`,
          "Revoke with aegis_revoke_lease when done — or let the TTL reaper drop it.",
        ].join("\n");
      },
    },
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
        "Call a third-party API (OpenAI, Stripe, ...) WITHOUT the API key entering this conversation: AegisLease injects the vault-stored credential server-side behind a policy firewall (method/path allowlists, quota, spend cap). Returns the upstream response only.",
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
              "Registered agent identity (agent registry) for spend attribution",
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
      description:
        "List registered agent identities for a project (agent registry — named spend attribution).",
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

export function createMcpMessageHandler(client: AegisApiClient) {
  const tools = buildTools(client);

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

export async function runMcpServer(): Promise<void> {
  const client = buildClient();
  const handleMessage = createMcpMessageHandler(client);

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
  rl.on("close", () => {
    process.exit(0);
  });
}

if (require.main === module) {
  runMcpServer().catch((err) => {
    console.error("[aegislease-mcp] fatal:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
