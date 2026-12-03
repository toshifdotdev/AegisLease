import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { fileURLToPath } from "node:url";
import { finished } from "node:stream/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
const project = "aegis-baseline-" + randomUUID();
const compose = ["compose", "--project-name", project, "--file", "compose.backend-test.yml"];
const log = createWriteStream(new URL("../" + project + ".log", import.meta.url), { flags: "wx" });

async function runDocker(args) {
  const child = spawn("docker", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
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

try {
  note("Backend baseline project " + project + ". Transcript: " + project + ".log");
  await runDocker([...compose, "config", "--quiet"]);
  await runDocker(["version", "--format", "{{.Server.Version}}"]);
  try {
    await runDocker([...compose, "build", "checks"]);
    await runDocker([...compose, "up", "-d", "--wait", "--wait-timeout", "120", "vault", "target", "redis"]);
    await runDocker([...compose, "run", "--rm", "--no-deps", "-T", "checks"]);
  } finally {
    await runDocker([...compose, "down", "--volumes", "--rmi", "local"]);
  }
  note("Backend baseline passed, including migrations, schema parity and the API suite.");
} catch (error) {
  note("Backend baseline incomplete: " + error.message);
  process.exitCode = 1;
} finally {
  log.end();
  await finished(log);
}
