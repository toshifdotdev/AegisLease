const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const {
  buildLeasedPostgresUrl, extendDynamicPostgresRoleExpiry, generatePostgresLeaseCredentials,
  provisionDynamicPostgresRole, revokeDynamicPostgresRole,
} = require("../../dist/src/modules/leases/pg-provisioner");

const schema = "lease_data";
const connector = "fixture_connector";
const password = "SyntheticConnector123";

async function seedTarget(owner) {
  await owner.query(`
    CREATE SCHEMA lease_data;
    CREATE TABLE lease_data.orders(id serial PRIMARY KEY, quantity integer NOT NULL);
    INSERT INTO lease_data.orders(quantity) VALUES (1);
    CREATE SCHEMA private_data;
    CREATE TABLE private_data.internal_notes(id integer);
    CREATE ROLE fixture_connector LOGIN PASSWORD 'SyntheticConnector123'
      CREATEROLE NOSUPERUSER NOCREATEDB NOREPLICATION NOBYPASSRLS;
    GRANT CONNECT ON DATABASE aegislease_sandbox TO fixture_connector WITH GRANT OPTION;
    GRANT USAGE ON SCHEMA lease_data TO fixture_connector WITH GRANT OPTION;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA lease_data TO fixture_connector WITH GRANT OPTION;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA lease_data TO fixture_connector WITH GRANT OPTION;
    CREATE SCHEMA read_access;
    CREATE TABLE read_access.summary(id integer);
    GRANT USAGE ON SCHEMA read_access TO fixture_connector WITH GRANT OPTION;
    GRANT SELECT ON read_access.summary TO fixture_connector WITH GRANT OPTION;
  `);
}

async function connect(url) {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  client.on("error", () => {}); // Revocation intentionally terminates a connected client.
  await client.connect();
  return client;
}

async function verifyLease(owner, adminUrl, scope) {
  const credentials = generatePostgresLeaseCredentials();
  const lease = { adminUrl, ...credentials, defaultSchema: schema, scope,
    expiresAt: new Date(Date.now() + 60000), ownershipMarker: "aegislease:v1:fixture:" + randomUUID() };
  const { connectionUrl } = await provisionDynamicPostgresRole(lease);
  const session = await connect(connectionUrl);
  try {
    const { rows: [access] } = await session.query(`
      SELECT current_user AS login, has_schema_privilege('private_data', 'USAGE') AS private_access,
             has_table_privilege('lease_data.orders', 'INSERT') AS can_insert,
             has_schema_privilege('lease_data', 'CREATE') AS can_create,
             has_sequence_privilege('lease_data.orders_id_seq', 'USAGE') AS can_advance
    `);
    const writable = scope === "READ_WRITE";
    assert.deepEqual(access, { login: lease.roleName, private_access: false,
      can_insert: writable, can_create: false, can_advance: writable });
    assert.equal((await session.query("SELECT quantity FROM lease_data.orders WHERE id=1")).rows[0].quantity, 1);
    if (writable) {
      const { rows: [row] } = await session.query("INSERT INTO lease_data.orders(quantity) VALUES (2) RETURNING id");
      assert.equal((await session.query("UPDATE lease_data.orders SET quantity=3 WHERE id=$1", [row.id])).rowCount, 1);
      assert.equal((await session.query("DELETE FROM lease_data.orders WHERE id=$1", [row.id])).rowCount, 1);
    }
    const newExpiresAt = new Date(lease.expiresAt.getTime() + 60000);
    await extendDynamicPostgresRoleExpiry({ ...lease, newExpiresAt });
    const { rows: [role] } = await owner.query("SELECT rolvaliduntil FROM pg_roles WHERE rolname=$1", [lease.roleName]);
    assert.equal(role.rolvaliduntil.toISOString(), newExpiresAt.toISOString());
    const outcome = ({ dropped, terminatedSessions, keptObjects, loginDisabledFirst }) =>
      ({ dropped, terminatedSessions, keptObjects, loginDisabledFirst });
    const result = await revokeDynamicPostgresRole(lease);
    assert.deepEqual(outcome(result), { dropped: true, terminatedSessions: 1, keptObjects: 0, loginDisabledFirst: true });
    await assert.rejects(session.query("SELECT 1"));
    await assert.rejects(connect(connectionUrl), error => ["28000", "28P01"].includes(error.code));
    assert.deepEqual(outcome(await revokeDynamicPostgresRole(lease)),
      { dropped: false, terminatedSessions: 0, keptObjects: 0, loginDisabledFirst: false });
    console.log(scope + " issued, used, renewed and revoked with a held connection. Reconnect denied.");
  } finally {
    await session.end().catch(() => {});
  }
}

async function main() {
  const target = new URL(process.env.SANDBOX_TARGET_DATABASE_URL);
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(target.hostname, "target");
  assert.equal(target.pathname, "/aegislease_sandbox");
  const owner = await connect(target.toString());
  try {
    await seedTarget(owner);
    const adminUrl = buildLeasedPostgresUrl(target.toString(), connector, password);
    const inspector = await connect(adminUrl);
    try {
      const { rows: [rights] } = await inspector.query(`
        SELECT rolcreaterole, rolsuper, rolcreatedb, rolreplication, rolbypassrls,
               pg_has_role('pg_signal_backend','MEMBER') AS global_signal,
               has_schema_privilege('private_data','USAGE') AS private_access,
               has_schema_privilege('lease_data','CREATE') AS can_create
        FROM pg_roles WHERE rolname=current_user
      `);
      assert.deepEqual(rights, { rolcreaterole: true, rolsuper: false, rolcreatedb: false, rolreplication: false,
        rolbypassrls: false, global_signal: false, private_access: false, can_create: false });
      for (const scope of ["READ_ONLY", "READ_WRITE"]) await verifyLease(owner, adminUrl, scope);
      // The separate connector session stays usable through both revocations.
      await inspector.query("SELECT 1");
      const reportLease = { ...generatePostgresLeaseCredentials(), adminUrl, defaultSchema: "read_access",
        scope: "READ_ONLY", expiresAt: new Date(Date.now() + 60000), ownershipMarker: "aegislease:v1:fixture:" + randomUUID() };
      const report = await provisionDynamicPostgresRole(reportLease);
      const reader = await connect(report.connectionUrl);
      try { await reader.query("SELECT id FROM read_access.summary"); }
      finally { await reader.end(); }
      await revokeDynamicPostgresRole(reportLease);
      const creds = generatePostgresLeaseCredentials();
      await assert.rejects(provisionDynamicPostgresRole({ ...creds, adminUrl, defaultSchema: "read_access",
        scope: "READ_WRITE", expiresAt: new Date(Date.now() + 60000) }), /cannot grant all permissions/);
      assert.equal((await owner.query("SELECT 1 FROM pg_roles WHERE rolname=$1", [creds.roleName])).rowCount, 0);
      console.log("Incomplete delegation rejected and role creation rolled back.");
    } finally { await inspector.end(); }
  } finally { await owner.end(); }
}

module.exports = { seedTarget };
if (require.main === module) main().catch(error => {
  console.error("Connector rehearsal failed:", error.code || error.name,
    error.stack?.split("\n").find(line => line.includes("restricted-connector.cjs:"))?.trim());
  process.exitCode = 1;
});
