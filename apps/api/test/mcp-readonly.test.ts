import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { expect, it } from "vitest";

const READ_TOOLS = [
  "aegis_whoami",
  "aegis_list_projects",
  "aegis_list_secret_keys",
  "aegis_query",
  "aegis_list_agents",
];
const STANDARD_TOOLS = [
  "aegis_revoke_lease",
  "aegis_heartbeat",
  "aegis_proxy_call",
  "aegis_share_burn_link",
];
const CREDENTIAL_TOOL = "aegis_lease_database";

interface Reply {
  id: number;
  result?: { tools: Array<{ name: string }> };
  error?: { code: number; message: string };
}

async function probeStdio(args: string[], readOnlyEnv: boolean, allowCredentials: boolean, hidden: string[]) {
  const child = spawn(process.execPath, ["--import", "tsx", require.resolve("@aegislease/mcp-server"), ...args], {
    env: {
      ...process.env,
      AEGIS_API_TOKEN: "stdio-test-only",
      AEGIS_API_URL: "http://127.0.0.1:1",
      AEGIS_MCP_READ_ONLY: readOnlyEnv ? "1" : "",
      AEGIS_MCP_ALLOW_DB_CREDENTIALS: allowCredentials ? "1" : "",
    },
    stdio: ["pipe", "pipe", "pipe"],
    signal: AbortSignal.timeout(15_000),
  });
  const exited = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += String(chunk); });

  const messages = [
    { id: 1, method: "tools/list" },
    ...hidden.map((name, index) => ({ id: index + 2, method: "tools/call", params: { name, arguments: {} } })),
  ];
  const replies = new Map<number, Reply>();
  try {
    child.stdin.write(messages.map((message) => JSON.stringify({ jsonrpc: "2.0", ...message })).join("\n") + "\n");
    for await (const line of lines) {
      const reply = JSON.parse(line) as Reply;
      replies.set(reply.id, reply);
      if (replies.size === messages.length) break;
    }
  } finally {
    child.stdin.end();
    lines.close();
    const [code] = await exited;
    expect(code, stderr).toBe(0);
  }
  return replies;
}

it.each([
  { mode: "standard", args: [], readOnlyEnv: false, allowCredentials: false, expected: [...READ_TOOLS, ...STANDARD_TOOLS], hidden: [CREDENTIAL_TOOL] },
  { mode: "local credential opt-in", args: [], readOnlyEnv: false, allowCredentials: true, expected: [...READ_TOOLS, ...STANDARD_TOOLS, CREDENTIAL_TOOL], hidden: [] },
  { mode: "read-only flag", args: ["--read-only"], readOnlyEnv: false, allowCredentials: true, expected: READ_TOOLS, hidden: [...STANDARD_TOOLS, CREDENTIAL_TOOL] },
  { mode: "read-only environment", args: [], readOnlyEnv: true, allowCredentials: true, expected: READ_TOOLS, hidden: [...STANDARD_TOOLS, CREDENTIAL_TOOL] },
])("enforces $mode over stdio", async ({ args, readOnlyEnv, allowCredentials, expected, hidden }) => {
  const replies = await probeStdio(args, readOnlyEnv, allowCredentials, hidden);
  expect(replies.get(1)?.result?.tools.map((tool) => tool.name).sort()).toEqual([...expected].sort());
  for (const [index, name] of hidden.entries()) {
    expect(replies.get(index + 2)).toEqual({
      jsonrpc: "2.0", id: index + 2, error: { code: -32602, message: `Unknown tool: ${name}` },
    });
  }
});
