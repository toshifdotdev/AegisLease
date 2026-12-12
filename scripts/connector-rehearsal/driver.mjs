// Drives the AegisLease API from the control network, one step per run.
// State between steps lives in /work. See compose.connector-rehearsal.yml.
import assert from "node:assert/strict";
import fs from "node:fs";

const API = process.env.API;
// Defaults match the Docker database; rds-rehearsal.sh points these at Amazon RDS.
const DB_HOST = process.env.DB_HOST ?? "privatedb";
const EXPECT_CLIENT_URL = process.env.EXPECT_CLIENT_URL ?? "postgresql://privatedb:5432/orders";
const CONNECTOR_PASSWORD = process.env.CONNECTOR_PASSWORD ?? "rehearsal_connector_fixture";
const DIRECT_URL = process.env.DIRECT_URL ?? `postgresql://aegis_connector:${CONNECTOR_PASSWORD}@privatedb:5432/orders`;
const statePath = "/work/state.json";
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {};
const save = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body, expect) {
  const res = await fetch(API + path, {
    method,
    headers: { "content-type": "application/json", ...(state.token && { authorization: `Bearer ${state.token}` }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const json = await res.json().catch(() => ({}));
  if (expect !== undefined && res.status !== expect) {
    throw new Error(`${method} ${path}: expected ${expect}, got ${res.status} ${JSON.stringify(json)}`);
  }
  return { status: res.status, body: json };
}

async function until(what, check, timeoutMs) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(1000);
  }
}

const lease = (id) => call("GET", `/api/projects/${state.projectId}/leases?limit=200`, undefined, 200)
  .then((r) => r.body.leases.find((l) => l.id === id));

const issue = async (file) => {
  const res = await call("POST", "/api/leases", {
    projectId: state.projectId, databaseTargetId: state.targetId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 600,
  }, 201);
  fs.writeFileSync(`/work/${file}`, res.body.credentials.connectionUrl);
  assert.equal(new URL(res.body.credentials.connectionUrl).host, `${DB_HOST}:5432`);
  return res.body.lease.id;
};

const steps = {
  async setup() {
    const run = Date.now().toString(36);
    const reg = await call("POST", "/api/auth/register", {
      email: `rehearsal-${run}@example.test`, password: "RehearsalOnly-Passw0rd!", name: "Rehearsal", organizationName: `Rehearsal ${run}`,
    }, 201);
    state.token = reg.body.accessToken;
    state.organizationId = reg.body.organization.id;
    state.projectId = (await call("POST", "/api/projects", { organizationId: state.organizationId, name: "private" }, 201)).body.id;
    const created = await call("POST", `/api/projects/${state.projectId}/connectors`, { name: "vpc-rehearsal" }, 201);
    state.connectorId = created.body.connector.id;
    fs.writeFileSync("/work/token", created.body.enrollmentToken);
    save();
    console.log("Created a workspace and a connector awaiting enrollment");
  },

  async lease() {
    const connector = await until("the connector to come online", async () => {
      const list = await call("GET", `/api/projects/${state.projectId}/connectors`, undefined, 200);
      const c = list.body.connectors.find((x) => x.id === state.connectorId);
      return c?.status === "ONLINE" ? c : null;
    }, 60_000);
    assert.deepEqual(connector.databases, [{ key: "orders", clientUrl: EXPECT_CLIENT_URL }]);
    assert.ok(!JSON.stringify(connector).includes(CONNECTOR_PASSWORD), "the admin password reached AegisLease");

    // The API itself can't register the database: it's not an approved destination and has no route there.
    const direct = await call("POST", `/api/projects/${state.projectId}/db-targets`, {
      name: "direct-attempt", environment: "dev", adminConnectionUrl: DIRECT_URL,
    });
    assert.equal(direct.status, 400, JSON.stringify(direct.body));

    const target = await call("POST", `/api/projects/${state.projectId}/db-targets`, {
      name: "orders-private", environment: "dev", connectorId: state.connectorId, connectorDatabase: "orders",
      defaultSchema: "app", maxLeaseTtlSeconds: 3600,
    }, 201);
    state.targetId = target.body.id;
    state.lease1 = await issue("lease1");
    await call("POST", `/api/leases/${state.lease1}/renew`, { additionalSeconds: 120 }, 200);
    save();
    console.log("Registered the database through the connector, issued and renewed a lease");
  },

  async query() {
    const res = await call("POST", "/api/leases/query", {
      projectId: state.projectId, environment: "dev", databaseTargetId: state.targetId,
      sql: "SELECT count(*)::int AS orders FROM app.orders", maxRows: 5,
    }, 200);
    assert.deepEqual(res.body.columns, ["orders"]);
    assert.deepEqual(res.body.rows, [[2]]);
    const refused = await call("POST", "/api/leases/query", {
      projectId: state.projectId, environment: "dev", databaseTargetId: state.targetId,
      sql: "SELECT * FROM private_data.internal_notes", maxRows: 5,
    }, 422);
    assert.match(refused.body.message, /42501/);
    console.log("aegis_query ran inside the network and was refused outside the lease's schema");
  },

  async revoke() {
    const res = await call("POST", `/api/leases/${state.lease1}/revoke`, {}, 200);
    assert.equal(res.body.status, "REVOKED", JSON.stringify(res.body));
    assert.ok(res.body.receiptId, "no revocation receipt");
    await call("GET", `/api/leases/${state.lease1}/revocation-receipt`, undefined, 200);
    state.lease2 = await issue("lease2");
    save();
    console.log("Revoked the lease with a signed receipt, and issued a second one");
  },

  async offline() {
    // The connector is stopped. The revoke can't be delivered, so it must stay pending.
    // 202: accepted, not confirmed.
    const res = await call("POST", `/api/leases/${state.lease2}/revoke`, {}, 202);
    assert.equal(res.body.status, "REVOKING", "a revoke the database never confirmed was reported as done");
    assert.equal(res.body.verification.state, "PENDING");
    assert.equal((await lease(state.lease2)).status, "REVOKING");
    await until("new leases to be refused while offline", async () =>
      (await call("POST", "/api/leases", {
        projectId: state.projectId, databaseTargetId: state.targetId, environment: "dev", scope: "READ_ONLY", ttlSeconds: 60,
      })).status === 503, 90_000);
    console.log("With the connector down, the revoke stays pending and new leases are refused");
  },

  async recovered() {
    await until("the pending revoke to finish", async () => (await lease(state.lease2)).status === "REVOKED", 150_000);
    console.log("After the connector came back, the pending revoke finished");
  },
};

const step = steps[process.argv[2]];
if (!step) throw new Error(`Unknown step ${process.argv[2]}`);
await step();
