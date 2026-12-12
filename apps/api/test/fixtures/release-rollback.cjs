const assert = require("node:assert/strict");
const fs = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");
const { Client } = require("pg");

const [stage, hostname] = process.argv.slice(2);
assert.match(hostname, /^[a-z-]+$/);
assert.equal(process.env.NODE_ENV, "test");
const api = `http://${hostname}:4000`;
const statePath = "/tmp/aegis-rollback-state.json";
const email = "rollback-owner@example.test";
const password = "SyntheticRollbackPass123!";
const legacyValue = "before-migration-fixture";
const updatedValue = "after-migration-fixture";
const targetUrl = process.env.AEGIS_SECOND_POSTGRES_TARGET_URL;
assert.equal(new URL(targetUrl).hostname, "target-prod");

async function call(path, { token, method = "GET", body, status = 200 } = {}) {
  const response = await fetch(api + path, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, status, `${method} ${path} HTTP status`);
  return response.json();
}

async function waitForApi() {
  for (let i = 0; i < 60; i++) {
    const response = await fetch(api + "/api/health", { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (response?.ok) return;
    await delay(500);
  }
  throw new Error(`API fixture ${hostname} did not become healthy`);
}

async function checkpoint(state, token) {
  const { valid, headHash, totalEntries } = await call(`/api/orgs/${state.orgId}/audit/verify`, { token });
  assert.equal(valid, true);
  assert.match(headHash, /^[a-f0-9]{64}$/);
  return { headHash, totalEntries };
}

async function putSecret(projectId, token, value) {
  return call("/api/secrets", { method: "POST", token, status: 201,
    body: { projectId, environment: "staging", key: "ROLLBACK_FIXTURE", value } });
}

async function reveal(state, token, expected) {
  const { value } = await call(`/api/secrets/${state.secretId}/reveal`, { token });
  assert.ok(value === expected, "Expected secret version after rollback");
}

async function issue(state, token, environment, status = 201) {
  return call("/api/leases", { method: "POST", token, status, body: {
    projectId: state.projectId, databaseTargetId: state.targetId, environment, scope: "READ_ONLY", ttlSeconds: 120,
  } });
}

async function exerciseLease(state, token) {
  const { lease, credentials } = await issue(state, token, "staging");
  const client = new Client({ connectionString: credentials.connectionUrl });
  await client.connect();
  try {
    assert.equal((await client.query("SELECT current_database() AS db")).rows[0].db, new URL(targetUrl).pathname.slice(1));
  } finally { await client.end(); }
  await call(`/api/leases/${lease.id}/revoke`, { method: "POST", token });
  const next = new Client({ connectionString: credentials.connectionUrl, connectionTimeoutMillis: 2000 });
  try { await assert.rejects(next.connect(), (error) => ["28P01", "28000"].includes(error.code)); }
  finally { await next.end().catch(() => undefined); }
}

async function seed() {
  const account = await call("/api/auth/register", { method: "POST", status: 201,
    body: { email, password, name: "Rollback Owner" } });
  const token = account.accessToken;
  const orgId = account.organization.id;
  const { id: projectId } = await call("/api/projects", { token, method: "POST", status: 201,
    body: { organizationId: orgId, name: "rollback-fixture" } });
  const { id: targetId } = await call(`/api/projects/${projectId}/db-targets`, { token, method: "POST", status: 201,
    body: { name: "rollback-target", adminConnectionUrl: targetUrl } });
  const { id: secretId } = await putSecret(projectId, token, legacyValue);
  const state = { orgId, projectId, targetId, secretId };
  await exerciseLease(state, token);
  state.snapshot = await checkpoint(state, token);
  fs.writeFileSync(statePath, JSON.stringify(state), { mode: 0o600 });
  console.log("Legacy app seeded a secret and revoked a verified PostgreSQL grant. Saved the pre-migration audit checkpoint.");
}

async function main() {
  await waitForApi();
  if (stage === "seed") return seed();
  const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  const { accessToken: token } = await call("/api/auth/login", { method: "POST", body: { email, password } });
  if (stage === "upgrade") {
    await reveal(state, token, legacyValue);
    assert.equal((await issue(state, token, "staging", 409)).error, "DB_TARGET_UNASSIGNED");
    await call(`/api/projects/${state.projectId}/db-targets/${state.targetId}/assign-environment`, {
      token, method: "POST", body: { environment: "staging" },
    });
    await putSecret(state.projectId, token, updatedValue);
    await exerciseLease(state, token);
    await checkpoint(state, token);
    console.log("Candidate decrypted migrated data, required explicit assignment and verified a fresh grant and revoke.");
  } else if (stage === "previous") {
    await reveal(state, token, updatedValue);
    await checkpoint(state, token);
    assert.equal((await issue(state, token, "dev", 403)).error, "DB_TARGET_ENVIRONMENT_MISMATCH");
    await exerciseLease(state, token);
    console.log("Previous app read the candidate's updated secret, verified the audit chain and enforced the environment binding.");
  } else if (stage === "legacy-probe") {
    await call(`/api/orgs/${state.orgId}/audit`, { token, status: 500 });
    console.log("Legacy app could sign in on the upgraded schema; its audit read returned HTTP 500.");
  } else if (stage === "restored") {
    assert.deepEqual(await checkpoint(state, token), state.snapshot);
    await reveal(state, token, legacyValue);
    await exerciseLease(state, token);
    console.log("Legacy app on the restored snapshot matched the original audit head, decrypted the original secret and completed a grant and revoke.");
  } else {
    throw new Error("Unknown rollback stage");
  }
}

main().catch((error) => {
  console.error(`Rollback fixture ${stage}: ${error.message}`);
  process.exitCode = 1;
});
