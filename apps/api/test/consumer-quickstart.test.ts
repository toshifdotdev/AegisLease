import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { Client } from "pg";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const run = promisify(execFile);
const targetFixtureUrl = process.env.AEGIS_SECOND_POSTGRES_TARGET_URL;
const source = resolve(__dirname, "../../..");
const consumerCheck = `
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { Client } = require(process.env.AEGIS_FIXTURE_PG);
(async () => {
  assert.equal(process.env.CONSUMER_MESSAGE, 'hello fixture');
  assert.equal(process.env.AEGIS_LEASE_ACTIVE, '1');
  assert.equal(process.env.AEGIS_API_TOKEN, undefined);
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const { rows: [result] } = await db.query('SELECT current_user AS role, current_database() AS database');
    assert.equal(result.database, process.env.AEGIS_FIXTURE_DATABASE);
    fs.writeFileSync('seen-role', result.role);
    console.log('consumer database check passed');
  } finally { await db.end(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
`;

describe.runIf(Boolean(targetFixtureUrl) && process.platform === "linux")("Clean AegisLease consumer quickstart", () => {
  afterAll(async () => {
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("uses the API, CLI and composite action entry points from a fresh project", async () => {
    const target = new URL(targetFixtureUrl!);
    const previousRoutes = env.AEGIS_PG_TARGET_ROUTES;
    const { address } = await lookup(target.hostname, { family: 4 });
    env.AEGIS_PG_TARGET_ROUTES = JSON.stringify({ [`${target.hostname}:${target.port || "5432"}`]: address });
    const scratch = await mkdtemp(join(tmpdir(), "aegis-quickstart-"));
    const consumer = join(scratch, "fresh-consumer");
    const checkout = join(scratch, "pinned-source");
    const actionPath = join(checkout, "integrations", "github-action");
    const server = createApp().listen(0, "127.0.0.1");
    const adminDb = new Client({ connectionString: target.href });
    try {
      await new Promise<void>((resolve, reject) => server.once("listening", resolve).once("error", reject));
      const serverAddress = server.address();
      if (!serverAddress || typeof serverAddress === "string") throw new Error("Expected a local API socket");
      const api = request(`http://127.0.0.1:${serverAddress.port}`);
      const account = (await api.post("/api/auth/register").send({ name: "Quickstart Owner",
        email: "quickstart-owner@example.test", password: "SyntheticQuickstartPass123!" }).expect(201)).body;
      const owner = `Bearer ${account.accessToken}`;
      const projectId = (await api.post("/api/projects").set("Authorization", owner)
        .send({ organizationId: account.organization.id, name: "fresh-consumer" }).expect(201)).body.id;
      const targetId = (await api.post(`/api/projects/${projectId}/db-targets`).set("Authorization", owner)
        .send({ name: "consumer-postgres", environment: "staging", adminConnectionUrl: target.href }).expect(201)).body.id;
      await api.post("/api/secrets").set("Authorization", owner)
        .send({ projectId, environment: "staging", key: "CONSUMER_MESSAGE", value: "hello fixture" }).expect(201);
      const token = (await api.post(`/api/projects/${projectId}/service-tokens`).set("Authorization", owner)
        .send({ name: "quickstart-ci", environment: "staging", allowDynamicDb: true }).expect(201)).body.rawToken;
      const direct = (await api.post("/api/leases").set("x-api-key", token)
        .send({ projectId, environment: "staging", databaseTargetId: targetId, ttlSeconds: 120 }).expect(201)).body;
      const wire = new Client({ connectionString: direct.credentials.connectionUrl });
      await wire.connect();
      try { expect((await wire.query("SELECT current_database() AS db")).rows[0].db).toBe(target.pathname.slice(1)); }
      finally { await wire.end(); }
      await api.post(`/api/leases/${direct.lease.id}/revoke`).set("x-api-key", token).expect(200);
      await adminDb.connect();
      const assertRoleRemoved = async (role: string) => {
        expect((await adminDb.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role])).rowCount).toBe(0);
      };
      await assertRoleRemoved(direct.credentials.username);

      await mkdir(consumer);
      await writeFile(join(consumer, "package.json"), JSON.stringify({ private: true, scripts: { test: "node check.cjs" } }));
      await writeFile(join(consumer, "check.cjs"), consumerCheck);
      for (const entry of ["package.json", "package-lock.json", "tsconfig.base.json", "packages/shared", "packages/sdk",
        "packages/cli", "packages/mcp-server/package.json", "apps/api/package.json", "apps/web/package.json", "integrations/github-action"]) {
        const destination = join(checkout, entry);
        await mkdir(dirname(destination), { recursive: true });
        await cp(join(source, entry), destination, { recursive: true });
      }
      await run("npm", ["ci", "--offline", "--workspace=@aegislease/shared", "--workspace=@aegislease/sdk", "--workspace=@aegislease/cli"],
        { cwd: checkout, env: { ...process.env, npm_config_audit: "false", npm_config_fund: "false" }, timeout: 60_000 });

      const cliEnv = { ...process.env, AEGIS_API_TOKEN: token, AEGIS_API_URL: `http://127.0.0.1:${serverAddress.port}`,
        AEGIS_FIXTURE_DATABASE: target.pathname.slice(1), AEGIS_FIXTURE_PG: require.resolve("pg") };
      const tsx = join(checkout, "node_modules", ".bin", "tsx");
      const cli = join(checkout, "packages", "cli", "src", "bin.ts");
      const cliOptions = { cwd: consumer, env: cliEnv, timeout: 30_000 };
      expect(JSON.parse((await run(tsx, [cli, "whoami"], cliOptions)).stdout))
        .toMatchObject({ authType: "SERVICE_TOKEN", scopedEnvironment: "staging" });
      const cliResult = await run(tsx, [cli, "run", "-p", projectId, "-e", "staging", "--db", "--db-target", targetId,
        "--", "npm", "test"], cliOptions);
      expect(cliResult.stdout).toContain("consumer database check passed");
      const cliRole = await readFile(join(consumer, "seen-role"), "utf8");
      await assertRoleRemoved(cliRole);

      const actionResult = await run("sh", [join(actionPath, "run.sh")], { ...cliOptions, env: { ...cliEnv,
        GITHUB_ACTION_PATH: actionPath, AEGIS_PROJECT: projectId, AEGIS_ENVIRONMENT: "staging", AEGIS_TTL: "120",
        AEGIS_DB: "true", AEGIS_DB_TARGET: targetId, AEGIS_HEARTBEAT: "30", AEGIS_COMMAND: 'npm test && printf "%s\\n" "action caller check passed"',
      } });
      expect(actionResult.stdout).toContain("consumer database check passed");
      expect(actionResult.stdout).toContain("action caller check passed");
      const actionRole = await readFile(join(consumer, "seen-role"), "utf8");
      expect(actionRole).not.toBe(cliRole);
      await assertRoleRemoved(actionRole);
    } finally {
      env.AEGIS_PG_TARGET_ROUTES = previousRoutes;
      await adminDb.end().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(scratch, { recursive: true, force: true });
    }
  }, 120_000);
});
