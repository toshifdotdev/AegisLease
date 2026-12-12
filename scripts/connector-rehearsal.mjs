// Rehearses the connector against a database on a private network the API can't reach.
// CI runs it; locally it needs Docker. See compose.connector-rehearsal.yml.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const project = "aegis-connector-rehearsal-" + randomUUID().slice(0, 8);
const base = ["compose", "--project-name", project, "--file", "compose.connector-rehearsal.yml", "--profile", "connector", "--profile", "tools"];

function docker(args, { capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", [...base, ...args], { cwd: root, stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"] });
    let out = "";
    child.stdout?.on("data", (d) => { out += d; });
    child.once("error", reject);
    child.once("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(`docker ${args.join(" ")} exited with ${code}`))));
  });
}
const step = (title) => console.log(`\n── ${title}`);
const driver = (name) => docker(["run", "--rm", "-T", "driver", name]);
const client = (name, file) => docker(["run", "--rm", "-T", "client", name, file]);

// Exits 0 only if privatedb can't be reached. Run inside the API container.
const unreachable = `
const s = require("node:net").connect({ host: "privatedb", port: 5432 });
s.setTimeout(3000, () => { console.log("no route: timeout"); process.exit(0); });
s.on("connect", () => { console.log("API reached privatedb directly"); process.exit(1); });
s.on("error", (e) => { console.log("no route: " + e.code); process.exit(0); });`;

let failed = false;
try {
  step("Build and start the control plane and the private database");
  await docker(["build", "api", "connector"]);
  await docker(["up", "-d", "--wait", "--wait-timeout", "240", "vault", "redis", "privatedb", "api", "gateway"]);

  step("The API has no network route to the private database");
  await docker(["exec", "-T", "api", "node", "-e", unreachable]);

  step("Create a connector and enroll it over TLS");
  await driver("setup");
  const token = await docker(["run", "--rm", "-T", "--entrypoint", "cat", "driver", "/work/token"], { capture: true });
  await docker(["run", "--rm", "-T", "connector", "enroll", token]);
  await docker(["up", "-d", "connector"]);

  step("Register the database through the connector and issue a lease");
  await driver("lease");
  await client("read", "lease1");

  step("Run aegis_query through the connector");
  await driver("query");

  step("Revoke through the connector");
  await driver("revoke");
  await client("refused", "lease1");
  await client("works", "lease2");

  step("Stop the connector: revocation must stay pending, never confirmed");
  await docker(["stop", "connector"]);
  await driver("offline");
  await client("works", "lease2");

  step("Start the connector again: the pending revocation finishes");
  await docker(["start", "connector"]);
  await driver("recovered");
  await client("refused", "lease2");

  console.log("\nConnector private-network rehearsal passed.");
} catch (err) {
  failed = true;
  console.error(`\nRehearsal failed: ${err.message}`);
  await docker(["logs", "--no-color", "--tail", "200", "api", "connector", "gateway"]).catch(() => undefined);
} finally {
  await docker(["down", "--volumes", "--remove-orphans"]).catch(() => undefined);
}
process.exitCode = failed ? 1 : 0;
