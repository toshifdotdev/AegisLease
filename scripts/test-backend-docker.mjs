import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { fileURLToPath } from "node:url";
import { finished } from "node:stream/promises";
import { rehearseUpgrade } from "./upgrade-rehearsal.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const restore = process.argv[2] === "--restore";
const upgrade = process.argv[2] === "--upgrade";
const connector = process.argv[2] === "--connector";
const kind = connector ? "connector" : upgrade ? "upgrade" : restore ? "restore" : "baseline";
const project = "aegis-" + kind + "-" + randomUUID();
const compose = ["compose", "--project-name", project, "--file", "compose.backend-test.yml"];
if (restore || upgrade) compose.push("--file", "compose.restore-test.yml");
const log = createWriteStream(new URL("../" + project + ".log", import.meta.url), { flags: "wx" });

async function runDocker(args, input) {
  const child = spawn("docker", args, { cwd: root, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
  if (input !== undefined) {
    child.stdin.on("error", () => {}); // The process exit status reports a failed exec.
    child.stdin.end(input);
  }
  child.stdout.pipe(process.stdout, { end: false });
  child.stderr.pipe(process.stderr, { end: false });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve(code ?? signal));
  });
  if (code !== 0) throw new Error("docker " + args.join(" ") + " exited with " + code);
}

function note(message) {
  console.log(message);
  log.write(message + "\n");
}

async function rehearseRestore() {
  const exec = (...args) => runDocker([...compose, "exec", "-T", ...args]);
  const fixture = "test/fixtures/restore-rehearsal.cjs";
  await runDocker([...compose, "up", "-d", "--wait", "checks"]);
  await exec("checks", "/app/node_modules/.bin/prisma", "migrate", "deploy");
  await exec("checks", "node", fixture, "seed");
  const archive = "/tmp/aegis-vault.dump";
  await exec("vault", "pg_dump", "-U", "aegis_vault", "-Fc", "-f", archive, "aegislease_vault");
  await exec("checks", "node", fixture, "advance");
  await runDocker([...compose, "exec", "-d", "checks", "node", fixture, "hold"]);
  await exec("checks", "node", fixture, "ready");

  const start = Date.now();
  await exec("vault", "createdb", "-U", "aegis_vault", "aegislease_rehearsal");
  await exec("vault", "pg_restore", "--exit-on-error", "--single-transaction", "-U", "aegis_vault",
    "-d", "aegislease_rehearsal", archive);
  note("Vault database restored in " + (Date.now() - start) + " ms");
  await exec("checks", "sh", "-ec",
    'export DATABASE_URL="${DATABASE_URL%/*}/aegislease_rehearsal?schema=public" REDIS_URL="${REDIS_URL%/}/1"; exec node "$1" verify',
    "restore-check", fixture);
  note("Restore and application verification took " + (Date.now() - start) + " ms");
}

try {
  note("Docker test project " + project + ". Transcript: " + project + ".log");
  await runDocker([...compose, "config", "--quiet"]);
  await runDocker(["version", "--format", "{{.Server.Version}}"]);
  try {
    await runDocker([...compose, "build", "checks"]);
    const services = connector ? ["target"] : ["vault", "target", "redis"];
    if (!connector && !upgrade && !restore) services.push("target-prod");
    await runDocker([...compose, "up", "-d", "--wait", "--wait-timeout", "120", ...services]);
    if (connector) await runDocker([...compose, "run", "--rm", "--no-deps", "-T", "checks",
      "node", "test/fixtures/restricted-connector.cjs"]);
    else if (upgrade) await rehearseUpgrade({ root, compose, runDocker, note });
    else if (restore) await rehearseRestore();
    else await runDocker([...compose, "run", "--rm", "--no-deps", "-T", "checks"]);
  } finally {
    await runDocker([...compose, "down", "--volumes", "--rmi", "local"]);
  }
  if (connector) note("Restricted PostgreSQL connector rehearsal passed, including cleanup.");
  else if (upgrade) note("Historical database upgrade and recovery rehearsal passed, including cleanup.");
  else note(restore ? "Backup restore rehearsal passed, including target reconciliation and cleanup." : "Backend baseline passed, including migrations, schema parity and the API suite.");
} catch (error) {
  note(kind + " run incomplete: " + error.message);
  process.exitCode = 1;
} finally {
  log.end();
  await finished(log);
}
