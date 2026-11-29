import crypto from "node:crypto";
import { Client } from "pg";
import type { LeaseScope } from "@aegislease/shared";

const ROLE_NAME_REGEX = /^lease_[a-z0-9]{12}$/;
export const IDENTIFIER_REGEX = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;
// Session-level advisory lock key to serialize catalog ACL (pg_class.relacl) DDL mutations
// across concurrent workers/Kill-Switch revocations and prevent Postgres XX000 tuple collisions.
const DDL_ADVISORY_LOCK_KEY = 918273645;

export function generatePostgresLeaseCredentials(): {
  roleName: string;
  password: string;
} {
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

function parseDatabaseName(connectionUrl: string): string {
  const parsed = new URL(connectionUrl);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!dbName) {
    throw new Error("Target PostgreSQL URL must include a database name");
  }
  return dbName;
}

export function buildLeasedPostgresUrl(
  adminUrl: string,
  roleName: string,
  password: string
): string {
  const parsed = new URL(adminUrl);
  parsed.username = roleName;
  parsed.password = password;
  return parsed.toString();
}

export async function verifyTargetDatabaseConnectivity(
  adminUrl: string
): Promise<void> {
  const client = new Client({
    connectionString: adminUrl,
    connectionTimeoutMillis: 5000,
  });
  await client.connect();
  try {
    await client.query("SELECT 1;");
  } finally {
    await client.end().catch(() => undefined);
  }
}

export interface ProvisionPgRoleParams {
  adminUrl: string;
  roleName: string;
  password: string;
  scope: LeaseScope;
  expiresAt: Date;
  defaultSchema?: string;
}

/**
 * Connects to a target PostgreSQL database and provisions a least-privilege,
 * time-bounded role (`VALID UNTIL`) with connection & statement timeout caps.
 */
export async function provisionDynamicPostgresRole(
  params: ProvisionPgRoleParams
): Promise<{ connectionUrl: string }> {
  if (!ROLE_NAME_REGEX.test(params.roleName)) {
    throw new Error(`Invalid dynamic lease role name: ${params.roleName}`);
  }

  const schemaName = params.defaultSchema ?? "public";
  const dbName = parseDatabaseName(params.adminUrl);
  const quotedRole = quoteIdent(params.roleName);
  const quotedSchema = quoteIdent(schemaName);
  const quotedDb = quoteIdent(dbName);
  const validUntilLiteral = quoteLiteral(params.expiresAt.toISOString());
  const passwordLiteral = quoteLiteral(params.password);

  const client = new Client({
    connectionString: params.adminUrl,
    connectionTimeoutMillis: 5000,
  });

  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1);", [DDL_ADVISORY_LOCK_KEY]);
    await client.query("BEGIN");
    await client.query(
      `CREATE ROLE ${quotedRole} WITH LOGIN PASSWORD ${passwordLiteral} VALID UNTIL ${validUntilLiteral} CONNECTION LIMIT 3 NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;`
    );
    await client.query(
      `ALTER ROLE ${quotedRole} SET statement_timeout = '5s';`
    );
    await client.query(`GRANT CONNECT ON DATABASE ${quotedDb} TO ${quotedRole};`);
    await client.query(`GRANT USAGE ON SCHEMA ${quotedSchema} TO ${quotedRole};`);

    if (params.scope === "READ_ONLY") {
      await client.query(
        `GRANT SELECT ON ALL TABLES IN SCHEMA ${quotedSchema} TO ${quotedRole};`
      );
      await client.query(
        `GRANT SELECT ON ALL SEQUENCES IN SCHEMA ${quotedSchema} TO ${quotedRole};`
      );
    } else {
      await client.query(
        `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${quotedSchema} TO ${quotedRole};`
      );
      await client.query(
        `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${quotedSchema} TO ${quotedRole};`
      );
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    await client
      .query("SELECT pg_advisory_unlock($1);", [DDL_ADVISORY_LOCK_KEY])
      .catch(() => undefined);
    await client.end().catch(() => undefined);
  }

  return {
    connectionUrl: buildLeasedPostgresUrl(
      params.adminUrl,
      params.roleName,
      params.password
    ),
  };
}

export interface RevokePgRoleParams {
  adminUrl: string;
  roleName: string;
  defaultSchema?: string;
}

/**
 * Idempotently terminates all active PostgreSQL TCP sessions for the leased role,
 * strips all object privileges, and drops the role cleanly.
 */
export async function revokeDynamicPostgresRole(
  params: RevokePgRoleParams
): Promise<{ dropped: boolean; terminatedSessions: number }> {
  if (!ROLE_NAME_REGEX.test(params.roleName)) {
    throw new Error(`Invalid dynamic lease role name: ${params.roleName}`);
  }

  const schemaName = params.defaultSchema ?? "public";
  const dbName = parseDatabaseName(params.adminUrl);
  const quotedRole = quoteIdent(params.roleName);
  const quotedSchema = quoteIdent(schemaName);
  const quotedDb = quoteIdent(dbName);

  const client = new Client({
    connectionString: params.adminUrl,
    connectionTimeoutMillis: 5000,
  });

  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1);", [DDL_ADVISORY_LOCK_KEY]);

    const existsRes = await client.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists;",
      [params.roleName]
    );
    if (!existsRes.rows[0]?.exists) {
      return { dropped: false, terminatedSessions: 0 };
    }

    // 1. Force-terminate any live database connections held by this lease role
    const termRes = await client.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = $1 AND pid <> pg_backend_pid();",
      [params.roleName]
    );
    const terminatedSessions = termRes.rowCount ?? 0;

    // 2. Revoke ACL dependencies and drop owned objects so DROP ROLE never fails
    await client.query(
      `REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA ${quotedSchema} FROM ${quotedRole};`
    );
    await client.query(
      `REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA ${quotedSchema} FROM ${quotedRole};`
    );
    await client.query(
      `REVOKE USAGE ON SCHEMA ${quotedSchema} FROM ${quotedRole};`
    );
    await client.query(
      `REVOKE CONNECT ON DATABASE ${quotedDb} FROM ${quotedRole};`
    );
    await client.query(`DROP OWNED BY ${quotedRole};`);
    await client.query(`DROP ROLE IF EXISTS ${quotedRole};`);

    return { dropped: true, terminatedSessions };
  } finally {
    await client
      .query("SELECT pg_advisory_unlock($1);", [DDL_ADVISORY_LOCK_KEY])
      .catch(() => undefined);
    await client.end().catch(() => undefined);
  }
}

/**
 * Updates `VALID UNTIL` on an active leased PostgreSQL role during lease renewal.
 */
export async function extendDynamicPostgresRoleExpiry(params: {
  adminUrl: string;
  roleName: string;
  newExpiresAt: Date;
}): Promise<void> {
  if (!ROLE_NAME_REGEX.test(params.roleName)) {
    throw new Error(`Invalid dynamic lease role name: ${params.roleName}`);
  }

  const quotedRole = quoteIdent(params.roleName);
  const validUntilLiteral = quoteLiteral(params.newExpiresAt.toISOString());

  const client = new Client({
    connectionString: params.adminUrl,
    connectionTimeoutMillis: 5000,
  });

  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1);", [DDL_ADVISORY_LOCK_KEY]);
    await client.query(
      `ALTER ROLE ${quotedRole} VALID UNTIL ${validUntilLiteral};`
    );
  } finally {
    await client
      .query("SELECT pg_advisory_unlock($1);", [DDL_ADVISORY_LOCK_KEY])
      .catch(() => undefined);
    await client.end().catch(() => undefined);
  }
}
