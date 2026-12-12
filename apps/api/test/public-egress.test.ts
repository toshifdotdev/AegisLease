import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { env } from "../src/config/env";
import { targetClientConfig } from "../src/modules/leases/target-egress";
import { requireApprovedHttpDestination } from "../src/utils/http-egress";
import { isPublicAddress, resolvePublicAddress } from "../src/utils/public-address";

// Every name resolves through this table, so no real DNS is used.
const dns = vi.hoisted(() => ({ answers: new Map<string, Array<{ address: string; family: number }>>() }));
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async (name: string) => {
    const found = dns.answers.get(name);
    if (!found) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
    return found;
  }),
}));


const webhook = { projectId: "synthetic-project", kind: "webhook" } as const;
const proxy = { projectId: "synthetic-project", kind: "proxy", environment: "prod" } as const;
const saved = { vault: env.DATABASE_URL, redis: env.REDIS_URL, sandbox: env.SANDBOX_TARGET_DATABASE_URL, routes: env.AEGIS_PG_TARGET_ROUTES };

beforeEach(() => {
  dns.answers.clear();
  dns.answers.set("hooks.slack.example", [{ address: "203.0.114.10", family: 4 }]);
  dns.answers.set("api.provider.example", [{ address: "2606:4700::6810:1", family: 6 }]);
  dns.answers.set("internal.example", [{ address: "10.0.0.7", family: 4 }]);
  dns.answers.set("metadata.example", [{ address: "169.254.169.254", family: 4 }]);
  dns.answers.set("mixed.example", [{ address: "203.0.114.11", family: 4 }, { address: "127.0.0.1", family: 4 }]);
  dns.answers.set("db.neon.example", [{ address: "203.0.114.20", family: 4 }]);
  dns.answers.set("vault.example", [{ address: "203.0.114.30", family: 4 }]);
  Object.assign(env, { DATABASE_URL: "postgresql://vault.example/vault", REDIS_URL: "redis://10.11.0.3",
    SANDBOX_TARGET_DATABASE_URL: "postgresql://demo:sample@10.11.0.4/demo", AEGIS_PG_TARGET_ROUTES: "{}" });
  vi.stubEnv("AEGIS_HTTP_EGRESS_ROUTES", "{}");
  vi.stubEnv("AEGIS_TEST_SANDBOX_TARGET", "");
});
afterEach(() => {
  Object.assign(env, { DATABASE_URL: saved.vault, REDIS_URL: saved.redis, SANDBOX_TARGET_DATABASE_URL: saved.sandbox, AEGIS_PG_TARGET_ROUTES: saved.routes });
  vi.unstubAllEnvs();
});

it.each(["10.1.2.3", "172.16.0.1", "192.168.1.1", "100.64.0.1", "127.0.0.1", "169.254.169.254", "0.0.0.0",
  "::1", "::ffff:10.0.0.1", "fc00::1", "fe80::1", "fe80::1%eth0", "2001:db8::1", "224.0.0.1"])(
  "treats %s as not public", (address) => expect(isPublicAddress(address)).toBe(false));

it("accepts public names for webhooks and proxy upstreams without an operator route", async () => {
  await expect(requireApprovedHttpDestination("https://hooks.slack.example/services/T/B/x", webhook)).resolves.toBeUndefined();
  await expect(requireApprovedHttpDestination("https://api.provider.example/v1", proxy)).resolves.toBeUndefined();
  expect(await resolvePublicAddress("api.provider.example")).toEqual({ address: "2606:4700::6810:1", family: 6 });
});

it.each([
  ["plain http", "http://hooks.slack.example/x"],
  ["an IP address instead of a name", "https://203.0.114.10/x"],
  ["a private address", "https://internal.example/x"],
  ["cloud metadata", "https://metadata.example/latest"],
  ["a name with any internal record", "https://mixed.example/x"],
  ["a name that doesn't resolve", "https://missing.example/x"],
  ["embedded credentials", "https://user:pass@hooks.slack.example/x"],
])("refuses %s", async (_case, url) => {
  await expect(requireApprovedHttpDestination(url, webhook)).rejects.toMatchObject({ code: "HTTP_DESTINATION_DENIED" });
});

it("refuses every unpinned destination in allowlist mode", async () => {
  vi.stubEnv("AEGIS_EGRESS_MODE", "allowlist");
  await expect(requireApprovedHttpDestination("https://hooks.slack.example/x", webhook)).rejects.toMatchObject({ code: "HTTP_DESTINATION_DENIED" });
  await expect(targetClientConfig("postgresql://u:p@db.neon.example/app?sslmode=require")).rejects.toMatchObject({ code: "DB_TARGET_DENIED" });
});

it("connects a public PostgreSQL host to its resolved address and keeps the hostname for TLS", async () => {
  expect(await targetClientConfig("postgresql://u:p@db.neon.example/app?sslmode=verify-full")).toMatchObject({
    host: "203.0.114.20", ssl: { rejectUnauthorized: true, servername: "db.neon.example" },
  });
});

it("refuses PostgreSQL hosts that are private, unresolvable or the vault itself", async () => {
  for (const host of ["internal.example", "metadata.example", "mixed.example", "missing.example", "10.0.0.9", "vault.example"]) {
    await expect(targetClientConfig(`postgresql://u:p@${host}/app`)).rejects.toMatchObject({ code: "DB_TARGET_DENIED" });
  }
});
