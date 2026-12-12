import { lookup } from "node:dns/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { env } from "../src/config/env";
import { targetClient, targetClientConfig } from "../src/modules/leases/target-egress";

const original = { routes: env.AEGIS_PG_TARGET_ROUTES, vault: env.DATABASE_URL,
  redis: env.REDIS_URL, sandbox: env.SANDBOX_TARGET_DATABASE_URL };
const url = "postgresql://reader:sample@orders.example.test:5544/orders";
const key = "orders.example.test:5544";
const approve = (ip: string) => { env.AEGIS_PG_TARGET_ROUTES = JSON.stringify({ [key]: ip }); };

beforeEach(() => {
  // Operator routes only; public mode is covered in public-egress.test.ts.
  vi.stubEnv("AEGIS_EGRESS_MODE", "allowlist");
  vi.stubEnv("AEGIS_TEST_SANDBOX_TARGET", "");
  env.DATABASE_URL = "postgresql://10.11.0.2/vault";
  env.REDIS_URL = "redis://10.11.0.3";
  env.SANDBOX_TARGET_DATABASE_URL = "postgresql://demo:sample@10.11.0.4/demo";
  approve("10.11.0.5");
});
afterEach(() => {
  Object.assign(env, { DATABASE_URL: original.vault, REDIS_URL: original.redis,
    SANDBOX_TARGET_DATABASE_URL: original.sandbox, AEGIS_PG_TARGET_ROUTES: original.routes });
  vi.unstubAllEnvs();
});

it("dials the operator's IP and preserves the approved TLS hostname", async () => {
  expect(await targetClientConfig(url + "?sslmode=verify-full")).toMatchObject({
    host: "10.11.0.5", port: 5544, database: "orders", user: "reader",
    ssl: { rejectUnauthorized: true, servername: "orders.example.test" },
  });
});
it("requires a current exact route for each customer connection", async () => {
  await expect(targetClientConfig(url.replace("5544", "5545"))).rejects.toMatchObject({ code: "DB_TARGET_DENIED" });
  await expect(targetClientConfig(url + "?host=other.example.test")).rejects.toMatchObject({ code: "DB_TARGET_DENIED" });
  await targetClientConfig(url);
  env.AEGIS_PG_TARGET_ROUTES = "{}";
  await expect(targetClientConfig(url)).rejects.toMatchObject({ code: "DB_TARGET_DENIED" });
});
it.each(["127.0.0.1","169.254.1.1","::1","::ffff:127.0.0.1","fe80::1","10.11.0.2","10.11.0.3","10.11.0.4"])(
  "denies a route pinned to protected address %s", async address => {
    approve(address);
    await expect(targetClientConfig(url)).rejects.toMatchObject({ code: "DB_TARGET_DENIED" });
  });
it("uses the configured demo endpoint only for sandbox leases", async () => {
  await expect(targetClientConfig(env.SANDBOX_TARGET_DATABASE_URL)).rejects.toMatchObject({ code: "DB_TARGET_DENIED" });
  expect((await targetClientConfig(env.SANDBOX_TARGET_DATABASE_URL, true)).host).toBe("10.11.0.4");
  await expect(targetClientConfig(url, true)).rejects.toMatchObject({ code: "DB_TARGET_DENIED" });
});

// In the disposable Compose run, use the target service as a customer database.
it.runIf(process.env.AEGIS_DOCKER_EGRESS_CHECK === "1")("connects to an approved PostgreSQL target and rejects the vault IP", async () => {
  env.DATABASE_URL = original.vault;
  env.REDIS_URL = original.redis;
  env.SANDBOX_TARGET_DATABASE_URL = "postgresql://demo:sample@127.0.0.1/demo";
  const customer = new URL(original.sandbox);
  const { address } = await lookup(customer.hostname, { family: 4 });
  customer.hostname = "approved.example.test";
  const route = customer.hostname + ":" + (customer.port || "5432");
  env.AEGIS_PG_TARGET_ROUTES = JSON.stringify({ [route]: address });
  const client = await targetClient(customer.href);
  await client.connect();
  try { expect((await client.query("SELECT current_database() AS db")).rows[0].db).toBe("aegislease_sandbox"); }
  finally { await client.end(); }
  const vault = await lookup(new URL(original.vault).hostname, { family: 4 });
  env.AEGIS_PG_TARGET_ROUTES = JSON.stringify({ [route]: vault.address });
  await expect(targetClient(customer.href)).rejects.toMatchObject({ code: "DB_TARGET_DENIED" });
});
