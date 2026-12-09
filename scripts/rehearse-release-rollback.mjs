import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const images = ["AEGIS_CHECKS_IMAGE", "AEGIS_RC_IMAGE", "AEGIS_PREVIOUS_IMAGE", "AEGIS_LEGACY_IMAGE"].map((key) => {
  const value = process.env[key];
  if (!value || value.startsWith("-")) throw new Error(`Set ${key} to a local image tag`);
  return value;
});
const [checksImage, candidateImage, previousImage, legacyImage] = images;
const project = "aegis-release-rollback-" + randomUUID();
const scratch = mkdtempSync(join(tmpdir(), "aegis-release-"));
const override = join(scratch, "images.json");
const driver = `${project}-driver`;
const fixtures = new Set();
const compose = ["compose", "--project-name", project, "--file", "compose.backend-test.yml", "--file", override];
const prisma = "/app/node_modules/.bin/prisma";
const priorSchema = "/tmp/prior-schema/prisma/schema.prisma";
const currentSchema = "/app/apps/api/prisma/schema.prisma";
const database = "postgresql://aegis_vault:phase1_vault_fixture@vault:5432/aegislease_vault?schema=public";
const restored = database.replace("/aegislease_vault?", "/aegislease_rollback?");
const demo = "postgresql://aegis_admin:aegis_admin_dev@target:5432/aegislease_sandbox";

function docker(args, { capture = false, includeStderr = false, input, timeout = 120_000 } = {}) {
  const result = spawnSync("docker", args, {
    cwd: root, input, timeout,
    stdio: [input ? "pipe" : "ignore", capture ? "pipe" : "inherit", includeStderr ? "pipe" : "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Local Docker ${args[0]} failed with status ${result.status}`);
  return includeStderr ? Buffer.concat([result.stdout, result.stderr]) : result.stdout;
}

function boot(alias, image, route, { db = database, redisDb = 0, probe = false } = {}) {
  const name = `${project}-${alias}`;
  const settings = {
    NODE_ENV: "test", DATABASE_URL: db, REDIS_URL: `redis://redis:6379/${redisDb}`,
    SANDBOX_TARGET_DATABASE_URL: demo, AEGIS_PG_TARGET_ROUTES: route, AEGIS_MASTER_KEK: "ab".repeat(32),
    JWT_SECRET: "synthetic-isolated-rollback-signing-key", RESEND_API_KEY: "", DODO_PAYMENTS_API_KEY: "",
  };
  const args = ["run", "--detach", "--pull", "never", "--name", name,
    "--network", `${project}_default`, "--network-alias", alias];
  for (const [key, value] of Object.entries(settings)) args.push("--env", `${key}=${value}`);
  args.push(image);
  if (probe) args.push("node", "-e", 'require("./apps/api/dist/src/app").createApp().listen(4000)');
  else args.push("node", "apps/api/dist/src/index.js");
  docker(args, { capture: true });
  fixtures.add(name);
  return name;
}

function stop(name) {
  docker(["stop", "--time", "15", name], { capture: true });
  assert.equal(docker(["inspect", "--format", "{{.State.ExitCode}}", name], { capture: true }).toString().trim(), "0");
  docker(["rm", name], { capture: true });
  fixtures.delete(name);
}

function step(stage, alias) {
  docker(["exec", driver, "node", "test/fixtures/release-rollback.cjs", stage, alias]);
}

try {
  console.log(`Isolated release rollback project ${project}`);
  for (const image of images) docker(["image", "inspect", "--format", "{{.Id}}", image]);
  writeFileSync(override, JSON.stringify({ services: { checks: { image: checksImage, pull_policy: "never" } } }));
  const cfg = JSON.parse(docker([...compose, "config", "--format", "json"], { capture: true }));
  assert.equal(cfg.networks.default.internal, true);
  assert.ok(Object.values(cfg.services).every((service) => !service.ports?.length));
  docker([...compose, "up", "-d", "--wait", "--wait-timeout", "90", "--pull", "never", "--no-build", "vault", "target", "target-prod", "redis"]);
  docker([...compose, "run", "--detach", "--no-deps", "--pull", "never", "--name", driver, "checks", "sleep", "3600"], { capture: true });
  fixtures.add(driver);
  const tar = docker(["run", "--rm", "--pull", "never", "--network", "none", "--entrypoint", "tar", legacyImage,
    "-C", "/app/apps/api", "-cf", "-", "prisma"], { capture: true });
  docker(["exec", driver, "mkdir", "-p", "/tmp/prior-schema"]);
  docker(["exec", "-i", driver, "tar", "-xf", "-", "-C", "/tmp/prior-schema"], { input: tar });

  docker(["exec", driver, prisma, "migrate", "deploy", "--schema", priorSchema]);
  const legacy = boot("legacy", legacyImage, "{}");
  step("seed", "legacy");
  stop(legacy);
  const psql = (...args) => docker([...compose, "exec", "-T", "vault", ...args]);
  const archive = "/tmp/pre-release.dump";
  psql("pg_dump", "-U", "aegis_vault", "-Fc", "-f", archive, "aegislease_vault");

  docker(["exec", driver, prisma, "migrate", "deploy", "--schema", currentSchema]);
  const pin = docker(["exec", driver, "node", "-e", 'require("node:dns").lookup("target-prod",{family:4},(e,a)=>{if(e) throw e; console.log(a)})'], { capture: true }).toString().trim();
  assert.match(pin, /^(\d{1,3}\.){3}\d{1,3}$/);
  const route = JSON.stringify({ "target-prod:5432": pin });
  const candidate = boot("candidate", candidateImage, route);
  step("upgrade", "candidate");
  stop(candidate);

  const previous = boot("previous", previousImage, route);
  step("previous", "previous");
  stop(previous);

  const probe = boot("legacy-probe", legacyImage, "{}", { probe: true });
  step("legacy-probe", "legacy-probe");
  const probeLogs = docker(["logs", probe], { capture: true, includeStderr: true }).toString();
  assert.match(probeLogs, /DB_TARGET_ENVIRONMENT_ASSIGNED.*not found in enum/i);
  docker(["rm", "--force", probe], { capture: true });
  fixtures.delete(probe);

  psql("createdb", "-U", "aegis_vault", "aegislease_rollback");
  psql("pg_restore", "--exit-on-error", "--single-transaction", "-U", "aegis_vault", "-d", "aegislease_rollback", archive);
  docker(["exec", driver, prisma, "migrate", "diff", "--from-url", restored,
    "--to-schema-datamodel", priorSchema, "--exit-code"]);
  const recovered = boot("restored", legacyImage, "{}", { db: restored, redisDb: 1 });
  step("restored", "restored");
  stop(recovered);
  console.log("Local app rollback and pre-migration restore verified.");
} finally {
  const cleanup = (args) => {
    try { docker(args, { timeout: 10_000 }); }
    catch (error) {
      console.error(`Fixture cleanup for ${project} failed: ${error.message}`);
      process.exitCode = 1;
    }
  };
  for (const name of fixtures) cleanup(["rm", "--force", name]);
  cleanup([...compose, "down", "--volumes", "--remove-orphans"]);
  rmSync(scratch, { recursive: true, force: true });
}
