const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const { Client } = require("pg");

const password = "SyntheticUpgrade123!";
const quote = name => '"' + name.replaceAll('"', '""') + '"';
const digest = value => createHash("sha256").update(value).digest("hex");

async function insert(client, table, row) {
  const fields = Object.keys(row).map(quote);
  const params = fields.map((_, i) => "$" + (i + 1));
  await client.query(`INSERT INTO ${quote(table)} (${fields.join(",")}) VALUES (${params.join(",")})`, Object.values(row));
}

// Hash the original columns of every table, including empty tables and the migration ledger.
async function checkpoint(client, originalColumns) {
  const columns = originalColumns || {};
  if (!originalColumns) {
    const schema = await client.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name, ordinal_position");
    for (const row of schema.rows) (columns[row.table_name] ??= []).push(row.column_name);
  }
  const hashes = {};
  for (const [table, names] of Object.entries(columns)) {
    const projection = `SELECT ${names.map(quote).join(",")} FROM ${quote(table)}`;
    const { rows } = await client.query(`SELECT row_to_json(t)::text AS data FROM (${projection}) t ORDER BY row_to_json(t)::text COLLATE "C"`);
    hashes[table] = digest(JSON.stringify(rows));
  }
  return { columns, hashes };
}

async function seed(client, layout) {
  const { encryptSecret } = require("../../dist/src/modules/crypto/envelope");
  const { hashPassword } = require("../../dist/src/modules/auth/crypto-auth");
  const userId = randomUUID(), orgId = randomUUID(), projectId = randomUUID(), environmentId = randomUUID();
  const email = layout + "@upgrade.example.test";
  const now = new Date();
  const add = (table, row) => insert(client, table, row);
  await add("Organization", { id: orgId, name: "Older workspace", slug: layout, updatedAt: now });
  const user = { id: userId, email, name: "Older owner", passwordHash: await hashPassword(password), updatedAt: now };
  if (layout === "pushed") user.emailVerified = true;
  await add("User", user);
  await add("OrgMember", { id: randomUUID(), organizationId: orgId, userId, role: "OWNER" });
  await add("Project", { id: projectId, organizationId: orgId, name: "Existing project", updatedAt: now });
  await add("Environment", { id: environmentId, projectId, name: "dev" });
  if (layout === "pushed") await add("AgentIdentity", { id: randomUUID(), organizationId: orgId, projectId, name: "legacy-agent" });
  await add("Lease", { id: randomUUID(), organizationId: orgId, projectId, environmentId, createdByUserId: userId,
    type: "STATIC_ENV_BUNDLE", status: "EXPIRED", issuedTo: email, ttlSeconds: 60, expiresAt: now });
  const secretIds = [];
  for (let n = 0; n < 20; n++) {
    const id = randomUUID();
    secretIds.push(id);
    await add("Secret", { id, environmentId, key: "SAMPLE_" + n, currentVersion: 2, updatedAt: now });
    for (const version of [1, 2]) {
      const envelope = encryptSecret(`sample-${n}-v${version}`, process.env.AEGIS_MASTER_KEK);
      delete envelope.keyType; // This field did not exist in the initial migration.
      await add("SecretVersion", { id: randomUUID(), secretId: id, version, ...envelope });
    }
  }
  const prevHash = "0".repeat(64);
  const entryHash = digest([prevHash, orgId, projectId, email, "PROJECT_CREATED", projectId, "{}", now.toISOString()].join("|"));
  await add("AuditLog", { id: randomUUID(), organizationId: orgId, projectId, actor: email, action: "PROJECT_CREATED",
    targetId: projectId, prevHash, entryHash, createdAt: now });
  return { orgId, secretIds, entryHash, ...await checkpoint(client) };
}

async function verifyApplication(state, layout) {
  const email = layout + "@upgrade.example.test";
  const request = require("supertest");
  const api = request(require("../../dist/src/app").createApp());
  const login = () => api.post("/api/auth/login").send({ email, password });
  if (layout === "tracked") {
    // Capture only the fixture's local delivery and keep the single-use token out of the transcript.
    const output = console.log;
    const links = [];
    console.log = (...args) => {
      const message = args.join(" ");
      const match = message.match(/\/verify-email\?token=(agl_vf_[a-f0-9]+)/);
      if (match && message.includes("To: " + email + " |")) links.push(match[1]);
      else if (!match) output(...args);
    };
    try {
      const wrong = await api.post("/api/auth/login").send({ email, password: "WrongFixturePassword!" }).expect(401);
      assert.equal(wrong.body.accessToken, undefined);
      assert.equal(links.length, 0);
      for (let i = 0; i < 2; i++) {
        const blocked = await login().expect(403);
        assert.equal(blocked.body.error, "EMAIL_NOT_VERIFIED");
        assert.equal(blocked.body.accessToken, undefined);
      }
      assert.equal(links.length, 1);
      await api.get("/api/auth/verify-email").query({ token: links[0] }).expect(200);
    } finally { console.log = output; }
  }
  const { body } = await login().expect(200);
  const header = "Bearer " + body.accessToken;
  const audit = await api.get("/api/orgs/" + state.orgId + "/audit/verify").set("Authorization", header).expect(200);
  assert.equal(audit.body.valid, true);
  assert.equal(audit.body.headHash, state.entryHash);
  for (const [n, id] of state.secretIds.entries()) {
    for (const version of [1, 2]) {
      const result = await api.get("/api/secrets/" + id + "/reveal").query(version === 1 ? { version } : {})
        .set("Authorization", header).expect(200);
      assert.ok(result.body.value === `sample-${n}-v${version}`, "Historical secret mismatch");
    }
  }
}

async function main(layout, stage) {
  assert.ok(["tracked", "pushed"].includes(layout));
  const suffix = { seed: "", "expect-failure": "_failed", "check-backup": "_recovered", verify: "_recovered" }[stage];
  assert.notEqual(suffix, undefined);
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(url.hostname, "vault");
  assert.equal(url.pathname, "/upgrade_" + layout + suffix);
  assert.ok(!process.env.RESEND_API_KEY);
  const client = new Client({ connectionString: url.toString() });
  const stateFile = "/tmp/upgrade-" + layout + ".json";
  await client.connect();
  try {
    if (stage === "seed") {
      fs.writeFileSync(stateFile, JSON.stringify(await seed(client, layout)), { mode: 0o600 });
      return;
    }
    if (stage === "expect-failure") {
      const run = spawnSync("/app/node_modules/.bin/prisma", ["migrate", "deploy"], { encoding: "utf8" });
      assert.equal(run.status, 1);
      assert.match(run.stdout + run.stderr, /P3018/);
      assert.match(run.stdout + run.stderr, /42701/);
      const { rows } = await client.query('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL');
      assert.deepEqual(rows, [{ migration_name: "20261203000200_billing_event_order" }]);
      console.log("Observed the expected duplicate-column migration failure on the disposable copy.");
      return;
    }
    const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    if (stage === "check-backup") {
      assert.deepEqual(await checkpoint(client), { columns: state.columns, hashes: state.hashes });
      return;
    }
    const columns = { ...state.columns }, hashes = { ...state.hashes };
    delete columns._prisma_migrations;
    delete hashes._prisma_migrations;
    assert.deepEqual((await checkpoint(client, columns)).hashes, hashes);
    await verifyApplication(state, layout);
  } finally { await client.end(); }
}

module.exports = { seed, checkpoint };
if (require.main === module) {
  const [layout, stage] = process.argv.slice(2);
  main(layout, stage).then(() => process.exit(0), error => {
    console.error("Upgrade fixture failed:", layout, stage, error.code || error.name,
      error.stack?.split("\n").find(line => line.includes("upgrade-rehearsal.cjs:"))?.trim());
    process.exit(1);
  });
}
