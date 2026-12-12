const assert = require("node:assert/strict");
const fs = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");
const { Client } = require("pg");
const request = require("supertest");

const stage = process.argv[2];
const restored = stage === "verify";
const sourceDb = "aegislease_vault";
const restoredDb = "aegislease_rehearsal";
const vault = new URL(process.env.DATABASE_URL);
const target = new URL(process.env.SANDBOX_TARGET_DATABASE_URL);
assert.equal(process.env.NODE_ENV, "test");
assert.equal(vault.hostname, "vault");
assert.equal(vault.pathname, "/" + (restored ? restoredDb : sourceDb));
assert.equal(target.hostname, "target");
assert.equal(target.pathname, "/aegislease_sandbox");

const { createApp } = require("../../dist/src/app");
const { prisma } = require("../../dist/src/config/prisma");
const { inspectLeaseTarget } = require("../../dist/src/modules/leases/target-inventory");
const { revokeDynamicPostgresRole } = require("../../dist/src/modules/leases/pg-provisioner");
const api = request(createApp());
const email = "restore-owner@example.test";
const password = "SyntheticRestore123!";
const sample = "synthetic-restore-value";
const save = (name, data) => {
  const path = "/tmp/phase3-" + name;
  fs.writeFileSync(path + ".tmp", JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(path + ".tmp", path);
};
const read = name => JSON.parse(fs.readFileSync("/tmp/phase3-" + name, "utf8"));
async function waitFor(name) {
  for (let n = 0; n < 200; n++) {
    if (fs.existsSync("/tmp/phase3-" + name)) return read(name);
    await delay(100);
  }
  throw new Error("Timed out waiting for " + name);
}
const auth = token => "Bearer " + token;
async function issue(state) {
  const { body } = await api.post("/api/leases").set("Authorization", auth(state.token))
    .send({ projectId: state.projectId, databaseTargetId: state.targetId, environment: "dev",
      scope: "READ_ONLY", ttlSeconds: 600 }).expect(201);
  return body;
}
async function revoke(state, id) {
  await api.post("/api/leases/" + id + "/revoke").set("Authorization", auth(state.token))
    .send({ reason: "isolated_restore_rehearsal" }).expect(200);
}
async function checkpoint(state) {
  const { body } = await api.get("/api/orgs/" + state.orgId + "/audit/verify")
    .set("Authorization", auth(state.token)).expect(200);
  assert.equal(body.valid, true);
  assert.ok(body.totalEntries > 0 && /^[a-f0-9]{64}$/.test(body.headHash));
  return { entries: body.totalEntries, head: body.headHash,
    leases: await prisma.lease.count({ where: { organizationId: state.orgId } }) };
}
async function seed() {
  const { body: owner } = await api.post("/api/auth/register").send({
    email, password, name: "Restore owner", organizationName: "Restore fixture",
  }).expect(201);
  const { body: other } = await api.post("/api/auth/register").send({
    email: "other-restore@example.test", password, name: "Other tenant",
  }).expect(201);
  const header = auth(owner.accessToken);
  const { body: project } = await api.post("/api/projects").set("Authorization", header)
    .send({ organizationId: owner.organization.id, name: "restore-test" }).expect(201);
  const { body: db } = await api.post("/api/projects/" + project.id + "/db-targets").set("Authorization", header)
    .send({ name: "restore-target", environment: "dev", adminConnectionUrl: target.toString() }).expect(201);
  const { body: secret } = await api.post("/api/secrets").set("Authorization", header)
    .send({ projectId: project.id, environment: "dev", key: "RESTORE_SAMPLE", value: sample }).expect(201);
  const state = { token: owner.accessToken, other: other.accessToken, orgId: owner.organization.id,
    projectId: project.id, targetId: db.id, secretId: secret.id };
  const { lease } = await issue(state);
  save("snapshot", { ...state, oldId: lease.id, checkpoint: await checkpoint(state), timestamp: Date.now() });
}
async function advance() {
  const state = read("snapshot");
  await revoke(state, state.oldId);
  const { lease, credentials } = await issue(state);
  const later = await checkpoint(state);
  assert.ok(later.entries > state.checkpoint.entries && later.head !== state.checkpoint.head);
  save("later", { id: lease.id, name: lease.pgRoleName, marker: lease.pgOwnershipMarker,
    url: credentials.connectionUrl, checkpoint: later, timestamp: Date.now() });
}
async function hold() {
  const client = new Client({ connectionString: read("later").url });
  client.on("error", () => {});
  await client.connect();
  const ended = new Promise(resolve => client.once("end", resolve));
  await client.query("SELECT 1");
  save("connected", true);
  await ended;
  save("disconnected", true);
}
async function verify() {
  const state = read("snapshot");
  const later = read("later");
  const [{ db }] = await prisma.$queryRawUnsafe("SELECT current_database() AS db");
  assert.equal(db, restoredDb);
  assert.deepEqual(await checkpoint(state), state.checkpoint);
  assert.equal(await prisma.lease.count({ where: { id: later.id } }), 0);
  const report = await inspectLeaseTarget(state.targetId);
  assert.equal(report.unattributedRoleCount, 0);
  assert.equal(report.findings.length, 2);
  assert.ok(report.findings.some(f => f.issue === "active_lease_missing_role" && f.leaseId === state.oldId));
  assert.ok(report.findings.some(f => f.issue === "target_role_missing_lease" && f.roleName === later.name && f.sessions === 1));
  console.log("Restored audit head and row counts match the backup. Both target discrepancies and the open session were detected.");
  const { body: login } = await api.post("/api/auth/login").send({ email, password }).expect(200);
  state.token = login.accessToken;
  const reveal = "/api/secrets/" + state.secretId + "/reveal";
  const { body } = await api.get(reveal).set("Authorization", auth(state.token)).expect(200);
  assert.ok(body.value === sample, "Restored secret failed the plaintext check");
  const denied = await api.get(reveal).set("Authorization", auth(state.other));
  assert.ok([403, 404].includes(denied.status), "Expected cross-workspace denial");

  // Repair only the role identified by the fixture's independent post-backup record.
  assert.equal(later.marker, "aegislease:v1:" + state.targetId + ":" + later.id);
  const result = await revokeDynamicPostgresRole({ adminUrl: target.toString(), roleName: later.name,
    ownershipMarker: later.marker, defaultSchema: "public" });
  assert.equal(result.dropped, true);
  await waitFor("disconnected");
  const reconnect = new Client({ connectionString: later.url, connectionTimeoutMillis: 3000 });
  try { await assert.rejects(reconnect.connect(), error => ["28000", "28P01"].includes(error.code)); }
  finally { await reconnect.end().catch(() => {}); }
  await revoke(state, state.oldId);
  const fresh = await issue(state);
  const connection = new Client({ connectionString: fresh.credentials.connectionUrl });
  connection.on("error", () => {});
  await connection.connect();
  try {
    await connection.query("SELECT 1");
    await revoke(state, fresh.lease.id);
    await assert.rejects(connection.query("SELECT 1"));
  } finally { await connection.end().catch(() => {}); }
  assert.deepEqual(await inspectLeaseTarget(state.targetId), {
    targetId: state.targetId, findings: [], unattributedRoleCount: 0, hasUnattributedSession: false,
  });
  await checkpoint(state);
  console.log("Verified login, secret reveal, tenant boundary, session termination, rejected reconnect, fresh issue/revoke and final clean inventory.");
  console.log("Backup checkpoint audit entries:", state.checkpoint.entries, "post-backup entries:", later.checkpoint.entries,
    "fixture checkpoint interval (ms):", later.timestamp - state.timestamp);
}
async function main() {
  if (stage === "seed") await seed();
  else if (stage === "advance") await advance();
  else if (stage === "hold") await hold();
  else if (stage === "ready") await waitFor("connected");
  else if (stage === "verify") await verify();
  else throw new Error("Unknown restore rehearsal stage");
}
main().then(() => process.exit(0), err => {
  // Keep credentials and HTTP response bodies out of the transcript.
  console.error("Restore rehearsal failed during", stage, err.name, err.code || "", err.stack?.split("\n").find(line => line.includes("restore-rehearsal.cjs:"))?.trim());
  process.exit(1);
});
