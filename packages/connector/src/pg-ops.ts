import crypto from "node:crypto";
import type { Client } from "pg";

/**
 * The PostgreSQL operations AegisLease runs on a customer database. The API runs
 * them over a direct connection; the connector runs the same code inside the
 * customer's network. `connect` returns an unconnected client for the admin role.
 */
export type ClientSource = () => Promise<Client>;
export type LeaseScope = "READ_ONLY" | "READ_WRITE";

export const ROLE_NAME_REGEX = /^lease_[a-z0-9]{12}$/;
export const IDENTIFIER_REGEX = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;
// Session-level advisory lock key to serialize catalog ACL (pg_class.relacl) DDL mutations
// across concurrent workers/Kill-Switch revocations and prevent Postgres XX000 tuple collisions.
const DDL_ADVISORY_LOCK_KEY = 918273645;

/** A requested grant that the database won't allow. The API answers 409 ROLE_NOT_GRANTABLE. */
export class RoleNotGrantableError extends Error {
  readonly code = "ROLE_NOT_GRANTABLE";
}

export function generatePostgresLeaseCredentials(): { roleName: string; password: string } {
  const roleName = `lease_${crypto.randomBytes(6).toString("hex")}`;
  // URL-safe high-entropy password with zero SQL quote characters
  const password = crypto.randomBytes(24).toString("base64url");
  return { roleName, password };
}

export function quoteIdent(identifier: string): string {
  if (!IDENTIFIER_REGEX.test(identifier)) {
    throw new Error(`Unsafe PostgreSQL identifier rejected: "${identifier}"`);
  }
  return `"${identifier.replace(/"/g, '""')}"`;
}

export function quoteLiteral(literal: string): string {
  return `'${literal.replace(/'/g, "''")}'`;
}

export function parseDatabaseName(connectionUrl: string): string {
  const parsed = new URL(connectionUrl);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!dbName) {
    throw new Error("Target PostgreSQL URL must include a database name");
  }
  return dbName;
}

export function buildLeasedPostgresUrl(baseUrl: string, roleName: string, password: string): string {
  const parsed = new URL(baseUrl);
  parsed.username = roleName;
  parsed.password = password;
  return parsed.toString();
}

async function withClient<T>(connect: ClientSource, fn: (client: Client) => Promise<T>, lock = false): Promise<T> {
  const client = await connect();
  // A dropped connection (failover, a DBA ending the session) already fails the query
  // in flight. pg also emits it as an 'error' event, which would crash the process unheard.
  client.on("error", () => undefined);
  await client.connect();
  try {
    if (lock) await client.query("SELECT pg_advisory_lock($1);", [DDL_ADVISORY_LOCK_KEY]);
    return await fn(client);
  } finally {
    if (lock) await client.query("SELECT pg_advisory_unlock($1);", [DDL_ADVISORY_LOCK_KEY]).catch(() => undefined);
    await client.end().catch(() => undefined);
  }
}

export async function verifyConnectivity(connect: ClientSource): Promise<void> {
  await withClient(connect, async (client) => { await client.query("SELECT 1;"); });
}

// Predefined roles that reach the server's file system or other sessions.
const UNSAFE_PREDEFINED_ROLES = new Set([
  "pg_execute_server_program", "pg_read_server_files", "pg_write_server_files",
  "pg_signal_backend", "pg_database_owner",
]);

/**
 * Explains why `roleName` must not be granted to a lease, or returns null.
 * A lease must never gain role-management, replication or superuser powers,
 * directly or through any role it inherits from or could SET ROLE to.
 */
async function grantableRoleProblem(client: Client, roleName: string): Promise<string | null> {
  if (roleName.startsWith("lease_")) return "is a lease role";
  const { rows } = await client.query<{
    name: string; super: boolean; createrole: boolean; replication: boolean; bypassrls: boolean; me: boolean;
  }>(`
    WITH RECURSIVE chain(oid) AS (
      SELECT oid FROM pg_catalog.pg_roles WHERE rolname = $1
      UNION
      SELECT m.roleid FROM pg_catalog.pg_auth_members m JOIN chain c ON m.member = c.oid
    )
    SELECT r.rolname AS name, r.rolsuper AS super, r.rolcreaterole AS createrole,
           r.rolreplication AS replication, r.rolbypassrls AS bypassrls, r.rolname = current_user AS me
      FROM pg_catalog.pg_roles r JOIN chain c ON c.oid = r.oid
  `, [roleName]);
  if (!rows.some((r) => r.name === roleName)) return "does not exist on this database";
  for (const r of rows) {
    const via = r.name === roleName ? "" : ` through ${r.name}`;
    if (r.me) return "is the connector role itself";
    if (r.super) return `has SUPERUSER${via}`;
    if (r.createrole) return `has CREATEROLE${via}`;
    if (r.replication) return `has REPLICATION${via}`;
    if (r.bypassrls) return `has BYPASSRLS${via}`;
    if (UNSAFE_PREDEFINED_ROLES.has(r.name)) return `includes ${r.name}${via}`;
  }
  return null;
}

/**
 * Checks that each role exists, carries no admin powers and that the
 * connector can grant it. Nothing is changed on the target.
 * Returns a problem per role name; roles that are fine are absent.
 */
export async function checkGrantableRoles(connect: ClientSource, roleNames: string[]): Promise<Record<string, string>> {
  const problems: Record<string, string> = {};
  if (!roleNames.length) return problems;
  for (const name of roleNames) quoteIdent(name);
  return withClient(connect, async (client) => {
    for (const name of roleNames) {
      const problem = await grantableRoleProblem(client, name);
      if (problem) problems[name] = problem;
    }
    const candidates = roleNames.filter((n) => !problems[n]);
    if (candidates.length) {
      const probe = quoteIdent(`aegis_probe_${crypto.randomBytes(6).toString("hex")}`);
      await client.query("BEGIN");
      try {
        await client.query(`CREATE ROLE ${probe} NOLOGIN`);
        for (const name of candidates) {
          await client.query("SAVEPOINT grant_probe");
          try {
            await client.query(`GRANT ${quoteIdent(name)} TO ${probe}`);
            await client.query("RELEASE SAVEPOINT grant_probe");
          } catch {
            await client.query("ROLLBACK TO SAVEPOINT grant_probe");
            problems[name] = "cannot be granted by the connector role (it needs ADMIN OPTION on this role)";
          }
        }
      } finally {
        await client.query("ROLLBACK").catch(() => undefined);
      }
    }
    return problems;
  }, true);
}

export interface ProvisionRoleParams {
  roleName: string;
  password: string;
  scope: LeaseScope;
  expiresAt: Date;
  databaseName: string;
  defaultSchema?: string;
  ownershipMarker?: string | null;
  /** Grant this existing role instead of the built-in schema grants. */
  grantRole?: string | null;
}

/**
 * Provisions a least-privilege, time-bounded role (`VALID UNTIL`) with
 * connection & statement timeout caps. `assertPending` runs after the DDL lock is held.
 */
export async function provisionRole(
  connect: ClientSource,
  params: ProvisionRoleParams,
  assertPending?: () => Promise<void>
): Promise<void> {
  if (!ROLE_NAME_REGEX.test(params.roleName)) {
    throw new Error(`Invalid dynamic lease role name: ${params.roleName}`);
  }
  const schemaName = params.defaultSchema ?? "public";
  const quotedRole = quoteIdent(params.roleName);
  quoteIdent(schemaName); // reject unsafe names before connecting
  if (params.grantRole) quoteIdent(params.grantRole);
  const quotedDb = quoteIdent(params.databaseName);
  const validUntilLiteral = quoteLiteral(params.expiresAt.toISOString());
  const passwordLiteral = quoteLiteral(params.password);

  await withClient(connect, async (client) => {
    await assertPending?.();
    await client.query("BEGIN");
    try {
      // PostgreSQL 16+ creators need membership in their new login to drain its
      // sessions and clean up its objects. This setting affects only this transaction.
      await client.query(`
        SELECT pg_catalog.set_config(name, 'inherit, set', true)
        FROM pg_catalog.pg_settings WHERE name = 'createrole_self_grant'
      `);
      // Existing-role leases inherit that role's privileges; built-in scopes get direct grants only.
      const inherit = params.grantRole ? "INHERIT" : "NOINHERIT";
      await client.query(
        `CREATE ROLE ${quotedRole} WITH LOGIN PASSWORD ${passwordLiteral} VALID UNTIL ${validUntilLiteral} CONNECTION LIMIT 3 NOSUPERUSER NOCREATEDB NOCREATEROLE ${inherit};`
      );
      await client.query(`ALTER ROLE ${quotedRole} SET statement_timeout = '5s';`);
      await client.query(`GRANT CONNECT ON DATABASE ${quotedDb} TO ${quotedRole};`);
      if (params.grantRole) {
        await grantExistingRole(client, params.roleName, params.grantRole);
      } else {
        await grantBuiltInScope(client, params.roleName, schemaName, params.scope);
      }
      if (params.ownershipMarker) {
        await client.query(`COMMENT ON ROLE ${quotedRole} IS ${quoteLiteral(params.ownershipMarker)}`);
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    }
  }, true);
}

const PERMISSIONS_INCOMPLETE = "The target connector cannot grant all permissions requested for this lease";

async function grantExistingRole(client: Client, roleName: string, grantRole: string) {
  // Re-check at issue time: the role may have changed since an admin approved it.
  const problem = await grantableRoleProblem(client, grantRole);
  if (problem) throw new RoleNotGrantableError(`Role ${grantRole} can no longer be granted: it ${problem}`);
  const version = await client.query<{ server_version_num: string }>("SHOW server_version_num");
  // PostgreSQL 16+ can grant the privileges without allowing SET ROLE to the granted role.
  const options = Number(version.rows[0]?.server_version_num) >= 160000 ? " WITH INHERIT TRUE, SET FALSE" : "";
  await client.query(`GRANT ${quoteIdent(grantRole)} TO ${quoteIdent(roleName)}${options};`);
  const check = await client.query<{ ok: boolean }>(`
    SELECT pg_catalog.pg_has_role($1, $2, 'USAGE')
       AND 'CONNECT' = ANY(ARRAY(
         SELECT a.privilege_type FROM pg_catalog.pg_database d, pg_catalog.aclexplode(d.datacl) a
          WHERE d.datname = current_database()
            AND a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = $1)
       )) AS ok
  `, [roleName, grantRole]);
  if (!check.rows[0]?.ok) throw new Error(PERMISSIONS_INCOMPLETE);
}

async function grantBuiltInScope(client: Client, roleName: string, schemaName: string, scope: LeaseScope) {
  const quotedRole = quoteIdent(roleName);
  const quotedSchema = quoteIdent(schemaName);
  await client.query(`GRANT USAGE ON SCHEMA ${quotedSchema} TO ${quotedRole};`);

  const readOnly = scope === "READ_ONLY";
  const tableRights = readOnly ? ["SELECT"] : ["SELECT", "INSERT", "UPDATE", "DELETE"];
  const sequenceRights = readOnly ? ["SELECT"] : ["USAGE", "SELECT"];
  await client.query(`GRANT ${tableRights.join(", ")} ON ALL TABLES IN SCHEMA ${quotedSchema} TO ${quotedRole}`);
  await client.query(`GRANT ${sequenceRights.join(", ")} ON ALL SEQUENCES IN SCHEMA ${quotedSchema} TO ${quotedRole}`);

  // GRANT can succeed with a warning after granting only some of the requested rights.
  // Inspect direct ACL entries before returning credentials, independently of client warning settings.
  const grants = await client.query<{ complete: boolean }>(`
    WITH objects(acl, required) AS (
      SELECT datacl, ARRAY['CONNECT'] FROM pg_catalog.pg_database WHERE datname = current_database()
      UNION ALL
      SELECT nspacl, ARRAY['USAGE'] FROM pg_catalog.pg_namespace WHERE nspname = $2
      UNION ALL
      SELECT c.relacl, CASE WHEN c.relkind = 'S' THEN $4::text[] ELSE $3::text[] END
        FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $2 AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
    )
    SELECT NOT EXISTS (
      SELECT FROM objects WHERE NOT required <@ ARRAY(
        SELECT a.privilege_type FROM pg_catalog.aclexplode(acl) a
         WHERE a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = $1)
      )
    ) AS complete
  `, [roleName, schemaName, tableRights, sequenceRights]);
  if (!grants.rows[0]?.complete) throw new Error(PERMISSIONS_INCOMPLETE);
}

export interface RevokeRoleParams {
  roleName: string;
  databaseName: string;
  defaultSchema?: string;
  ownershipMarker?: string | null;
}

async function readLeaseRole(client: Client, roleName: string, expectedMarker?: string | null) {
  const { rows } = await client.query<{ marker: string | null; login: boolean }>(
    "SELECT shobj_description(oid, 'pg_authid') AS marker, rolcanlogin AS login FROM pg_roles WHERE rolname = $1",
    [roleName]
  );
  const role = rows[0];
  // Older metadata lacks a marker. It must never claim a newer marked role.
  if (role && (expectedMarker || role.marker?.startsWith("aegislease:v1:")) && role.marker !== expectedMarker) {
    throw new Error("Lease role ownership could not be verified");
  }
  return role;
}

/** Which database server confirmed a revocation, for the receipt. Each part is null when the connector can't read it. */
export interface TargetServerIdentity { databaseName: string | null; serverVersion: string | null; systemIdentifier: string | null }

async function readServerIdentity(client: Client): Promise<TargetServerIdentity> {
  const basics = await client.query<{ db: string; version: string }>("SELECT current_database() AS db, current_setting('server_version') AS version")
    .then((r) => r.rows[0]).catch(() => undefined);
  // pg_control_system() is restricted on some managed services; the receipt then says so by leaving it null.
  const sysid = await client.query<{ id: string }>("SELECT system_identifier::text AS id FROM pg_control_system()")
    .then((r) => r.rows[0]?.id ?? null).catch(() => null);
  return { databaseName: basics?.db ?? null, serverVersion: basics?.version ?? null, systemIdentifier: sysid };
}

export interface RevokeRoleOutcome {
  dropped: boolean;
  terminatedSessions: number;
  keptObjects: number;
  /** NOLOGIN was set before sessions were ended (false when the role was already gone). */
  loginDisabledFirst: boolean;
  server: TargetServerIdentity;
}

/**
 * Idempotently terminates all active sessions for the leased role,
 * strips all object privileges, and drops the role cleanly.
 */
export async function revokeRole(connect: ClientSource, params: RevokeRoleParams): Promise<RevokeRoleOutcome> {
  if (!ROLE_NAME_REGEX.test(params.roleName)) {
    throw new Error(`Invalid dynamic lease role name: ${params.roleName}`);
  }
  const schemaName = params.defaultSchema ?? "public";
  const quotedRole = quoteIdent(params.roleName);
  const quotedSchema = quoteIdent(schemaName);
  const quotedDb = quoteIdent(params.databaseName);

  return withClient(connect, async (client) => {
    const role = await readLeaseRole(client, params.roleName, params.ownershipMarker);
    async function verifyAbsent() {
      const remaining = await client.query(
        `SELECT 1 FROM pg_roles WHERE rolname = $1
           OR ($2::text IS NOT NULL AND shobj_description(oid, 'pg_authid') = $2)
         UNION ALL
         SELECT 1 FROM pg_stat_activity a LEFT JOIN pg_roles r ON r.oid = a.usesysid
         WHERE r.rolname = $1 OR (a.usesysid IS NOT NULL AND r.oid IS NULL)
         LIMIT 1`,
        [params.roleName, params.ownershipMarker ?? null]
      );
      if (remaining.rowCount) throw new Error("Lease role or session still exists");
    }
    if (!role) {
      await verifyAbsent();
      return { dropped: false, terminatedSessions: 0, keptObjects: 0, loginDisabledFirst: false, server: await readServerIdentity(client) };
    }

    // Commit NOLOGIN before draining connections so reconnects cannot race cleanup.
    await client.query(`ALTER ROLE ${quotedRole} NOLOGIN`);
    const sessions = await client.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = $1 AND pid <> pg_backend_pid()",
      [params.roleName]
    );
    const terminatedSessions = sessions.rowCount ?? 0;
    const deadline = Date.now() + 5000;
    for (;;) {
      const remaining = await client.query("SELECT 1 FROM pg_stat_activity WHERE usename = $1 LIMIT 1", [params.roleName]);
      if (!remaining.rowCount) break;
      if (Date.now() >= deadline) throw new Error("Lease sessions have not drained");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    // A lease can own objects when the target lets every role create them
    // (PostgreSQL 14 and older, or upgraded clusters that kept PUBLIC CREATE).
    // Keep that data: hand it to the connector role before any privilege changes.
    const owned = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_catalog.pg_shdepend d
         JOIN pg_catalog.pg_roles r ON r.oid = d.refobjid
        WHERE r.rolname = $1 AND d.deptype = 'o'
          AND d.dbid = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())`,
      [params.roleName]
    );
    const keptObjects = owned.rows[0]?.n ?? 0;
    if (keptObjects > 0) {
      await client.query(`REASSIGN OWNED BY ${quotedRole} TO CURRENT_USER;`);
    }

    // Revoke ACL dependencies so DROP ROLE never fails
    await client.query(`REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA ${quotedSchema} FROM ${quotedRole};`);
    await client.query(`REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA ${quotedSchema} FROM ${quotedRole};`);
    await client.query(`REVOKE USAGE ON SCHEMA ${quotedSchema} FROM ${quotedRole};`);
    await client.query(`REVOKE CONNECT ON DATABASE ${quotedDb} FROM ${quotedRole};`);
    // With ownership moved, this only removes the remaining privileges.
    await client.query(`DROP OWNED BY ${quotedRole};`);
    await client.query(`DROP ROLE IF EXISTS ${quotedRole};`);

    await verifyAbsent();
    return { dropped: true, terminatedSessions, keptObjects, loginDisabledFirst: true, server: await readServerIdentity(client) };
  }, true);
}

/** Updates `VALID UNTIL` on an active leased role during lease renewal. */
export async function extendRoleExpiry(connect: ClientSource, params: {
  roleName: string;
  newExpiresAt: Date;
  ownershipMarker?: string | null;
}): Promise<void> {
  if (!ROLE_NAME_REGEX.test(params.roleName)) {
    throw new Error(`Invalid dynamic lease role name: ${params.roleName}`);
  }
  const quotedRole = quoteIdent(params.roleName);
  const validUntilLiteral = quoteLiteral(params.newExpiresAt.toISOString());
  await withClient(connect, async (client) => {
    const role = await readLeaseRole(client, params.roleName, params.ownershipMarker);
    if (!role?.login) throw new Error("Active lease role is missing or cannot log in");
    await client.query(`ALTER ROLE ${quotedRole} VALID UNTIL ${validUntilLiteral};`);
  }, true);
}

export interface InventoryRole { name: string; marker: string | null; login: boolean; deadline: Date | null; sessions: number }

/** Lists lease roles on the database, for comparing with the leases AegisLease holds. Changes nothing. */
export async function inspectLeaseRoles(connect: ClientSource, targetId: string) {
  return withClient(connect, async (client) => {
    const { rows: roles } = await client.query<InventoryRole>(`
      SELECT rolname AS name, shobj_description(r.oid, 'pg_authid') AS marker,
             rolcanlogin AS login, rolvaliduntil AS deadline,
             (SELECT count(*)::int FROM pg_stat_activity a WHERE a.usesysid = r.oid) AS sessions
        FROM pg_roles r WHERE rolname ~ '^lease_[a-z0-9]{12}$'
          OR starts_with(shobj_description(r.oid, 'pg_authid'), $1)
       ORDER BY rolname
    `, [`aegislease:v1:${targetId}:`]);
    // An externally dropped role can leave a backend with only its former role OID.
    // Ownership of such a session cannot be established from the live catalog.
    const unresolved = await client.query(
      "SELECT 1 FROM pg_stat_activity a LEFT JOIN pg_roles r ON r.oid = a.usesysid " +
      "WHERE a.usesysid IS NOT NULL AND r.oid IS NULL LIMIT 1"
    );
    return { roles, hasUnattributedSession: Boolean(unresolved.rowCount) };
  });
}

const MAX_CELL_CHARS = 2000;

/** JSON-safe, size-limited cell values. */
export function toCell(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) {
    const hex = value.toString("hex");
    return `\\x${hex.length > MAX_CELL_CHARS ? `${hex.slice(0, MAX_CELL_CHARS)}…` : hex}`;
  }
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return value.length > MAX_CELL_CHARS ? `${value.slice(0, MAX_CELL_CHARS)}…` : value;
  if (typeof value === "object") {
    const json = JSON.stringify(value);
    return json.length > MAX_CELL_CHARS ? `${json.slice(0, MAX_CELL_CHARS)}…` : value;
  }
  return value;
}

// Cells are cut to MAX_CELL_CHARS after they arrive, so the bytes read are capped as they arrive.
const MAX_FETCH_BYTES = 8 * 1024 * 1024;

/** A result larger than the reader holds. Reported as a refusal with this code. */
export class ResultTooLargeError extends Error {
  readonly code = "RESULT_TOO_LARGE";
  constructor() { super("The result is too large. Select fewer or narrower columns, or fewer rows."); }
}

/** Runs `query`, cutting the connection if the server sends more than `maxBytes`. */
async function withByteBudget<T>(client: Client, maxBytes: number, query: () => Promise<T>): Promise<T> {
  const socket = client.connection.stream;
  let received = 0;
  let exceeded = false;
  const onData = (chunk: Buffer) => {
    received += chunk.length;
    if (received > maxBytes && !exceeded) {
      exceeded = true;
      socket.destroy();
    }
  };
  socket.on("data", onData);
  try {
    return await query();
  } catch (err) {
    throw exceeded ? new ResultTooLargeError() : err;
  } finally {
    socket.off("data", onData);
  }
}

/**
 * Reads at most `maxRows + 1` rows of one statement inside a read-only transaction.
 * `connect` must log in as the lease, never as the admin role. A named statement
 * forces the extended protocol, which refuses multiple commands. One huge value
 * (`SELECT repeat('x', 500000000)`) can't fill memory: the read stops at MAX_FETCH_BYTES.
 */
export async function runReadOnlyCursor(connect: ClientSource, sql: string, maxRows: number) {
  return withClient(connect, async (client) => {
    await client.query("BEGIN READ ONLY");
    await client.query({
      name: `aegis_q_${crypto.randomBytes(4).toString("hex")}`,
      text: `DECLARE aegis_query NO SCROLL CURSOR FOR\n${sql}\n`,
    });
    const fetched = await withByteBudget(client, MAX_FETCH_BYTES, () =>
      client.query({ text: `FETCH FORWARD ${maxRows + 1} FROM aegis_query`, rowMode: "array" }));
    await client.query("ROLLBACK");
    return {
      columns: fetched.fields.map((f) => f.name),
      rows: (fetched.rows as unknown[][]).map((row) => row.map(toCell)),
    };
  });
}
