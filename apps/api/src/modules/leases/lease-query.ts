import crypto from "node:crypto";
import { DatabaseError } from "pg";
import type { RunLeaseQueryInput } from "@aegislease/shared";
import { redis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import type { AuthenticatedPrincipal } from "../auth/auth.middleware";
import { issueDynamicPostgresLease, revokeSingleLeaseByUser } from "./lease.service";
import { targetClient } from "./target-egress";

const QUERY_TTL_SECONDS = 60;
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_CELL_CHARS = 2000;
const QUERIES_PER_MINUTE = 30;

/** JSON-safe, size-limited cell values. */
function toCell(value: unknown): unknown {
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

/** Accepts one statement. A trailing semicolon is allowed; anything after it is not. */
function singleStatement(sql: string): string {
  return sql.replace(/[\s;]+$/u, "");
}

async function enforceQueryRateLimit(principal: AuthenticatedPrincipal) {
  const who = principal.serviceTokenId ?? principal.userId ?? principal.email;
  const key = `aegis:ratelimit:lease-query:${who}`;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, 60);
  if (count > QUERIES_PER_MINUTE) {
    throw new HttpError(429, `Query limit reached (${QUERIES_PER_MINUTE} per minute). Try again shortly.`, "RATE_LIMITED");
  }
}

/**
 * Runs one read-only statement for a caller who never receives the database
 * credential. Each call issues a 60-second READ_ONLY lease, opens a read-only
 * transaction, reads at most `maxRows` rows through a cursor and revokes the
 * lease before returning. The cursor accepts only SELECT or VALUES, and the
 * extended query protocol rejects a second statement.
 */
export async function runReadOnlyQuery(principal: AuthenticatedPrincipal, input: RunLeaseQueryInput) {
  await enforceQueryRateLimit(principal);
  const sql = singleStatement(input.sql);
  if (!sql) throw new HttpError(400, "The statement is empty", "VALIDATION_ERROR");

  const issued = await issueDynamicPostgresLease(principal, {
    projectId: input.projectId,
    environment: input.environment,
    type: "POSTGRES_DYNAMIC",
    scope: "READ_ONLY",
    ttlSeconds: QUERY_TTL_SECONDS,
    databaseTargetId: input.databaseTargetId,
    grantRole: input.grantRole,
    issuedTo: input.issuedTo ?? `query:${principal.email}`,
  });
  const leaseId = issued.lease.id;
  const startedAt = Date.now();
  let outcome:
    | { ok: true; command: string; columns: string[]; rows: unknown[][]; truncated: boolean }
    | { ok: false; code: string; message: string };

  const client = await targetClient(issued.credentials.connectionUrl);
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    // A named statement forces the extended protocol, which refuses multiple commands.
    await client.query({
      name: `aegis_q_${crypto.randomBytes(4).toString("hex")}`,
      text: `DECLARE aegis_query NO SCROLL CURSOR FOR\n${sql}\n`,
    });
    const fetched = await client.query({
      text: `FETCH FORWARD ${input.maxRows + 1} FROM aegis_query`,
      rowMode: "array",
    });
    await client.query("ROLLBACK");

    const columns = fetched.fields.map((f) => f.name);
    const rows: unknown[][] = [];
    let truncated = fetched.rows.length > input.maxRows;
    let bytes = JSON.stringify(columns).length;
    for (const raw of fetched.rows.slice(0, input.maxRows) as unknown[][]) {
      const row = raw.map(toCell);
      bytes += JSON.stringify(row).length + 1;
      if (bytes > MAX_RESPONSE_BYTES) { truncated = true; break; }
      rows.push(row);
    }
    outcome = { ok: true, command: "SELECT", columns, rows, truncated };
  } catch (err) {
    outcome = err instanceof DatabaseError
      ? { ok: false, code: err.code ?? "PG_ERROR", message: err.message }
      : { ok: false, code: "CONNECTION_FAILED", message: "Could not run the statement on the database" };
  } finally {
    await client.end().catch(() => undefined);
  }
  const durationMs = Date.now() - startedAt;

  // End the lease now instead of waiting for its TTL. If cleanup fails, the
  // lease stays PENDING and the reaper retries; the role expires within a minute anyway.
  let revocation: { state: string; verifiedAt: Date | null } = { state: "PENDING", verifiedAt: null };
  try {
    const revoked = await revokeSingleLeaseByUser(principal, leaseId, "query_complete");
    if (revoked && "verification" in revoked && revoked.verification) {
      revocation = { state: revoked.verification.state, verifiedAt: revoked.verification.verifiedAt };
    }
  } catch {
    // Reported as PENDING.
  }

  await recordAuditEvent({
    organizationId: issued.lease.organizationId,
    projectId: issued.lease.projectId,
    actor: principal.email,
    action: "LEASE_QUERY_EXECUTED",
    targetId: leaseId,
    metadata: {
      databaseTargetId: issued.lease.databaseTargetId,
      ...(issued.lease.grantedRole && { grantedRole: issued.lease.grantedRole }),
      statement: sql.slice(0, 1000),
      ok: outcome.ok,
      ...(outcome.ok ? { rowCount: outcome.rows.length, truncated: outcome.truncated } : { errorCode: outcome.code }),
      durationMs,
      revocation: revocation.state,
    },
  });

  if (!outcome.ok) {
    throw new HttpError(422, `The statement failed (${outcome.code}): ${outcome.message}`, "QUERY_FAILED");
  }
  return {
    leaseId,
    databaseTargetId: issued.lease.databaseTargetId,
    columns: outcome.columns,
    rows: outcome.rows,
    rowCount: outcome.rows.length,
    truncated: outcome.truncated,
    durationMs,
    revocation,
  };
}
