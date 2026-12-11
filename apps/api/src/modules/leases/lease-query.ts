import type { RunLeaseQueryInput } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { redis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import type { AuthenticatedPrincipal } from "../auth/auth.middleware";
import { issueDynamicPostgresLease, revokeSingleLeaseByUser } from "./lease.service";
import { QueryRefused, readOnlyQuery, targetAccess } from "./target-ops";

const QUERY_TTL_SECONDS = 60;
const MAX_RESPONSE_BYTES = 256 * 1024;
const QUERIES_PER_MINUTE = 30;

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

  try {
    const target = await prisma.databaseTarget.findUniqueOrThrow({ where: { id: issued.lease.databaseTargetId! } });
    // Behind a connector, the statement runs inside the customer's network, still as the lease.
    const fetched = await readOnlyQuery(await targetAccess(target, issued.lease.organizationId), issued.credentials, sql, input.maxRows);
    const columns = fetched.columns;
    const rows: unknown[][] = [];
    let truncated = fetched.rows.length > input.maxRows;
    let bytes = JSON.stringify(columns).length;
    for (const row of fetched.rows.slice(0, input.maxRows)) {
      bytes += JSON.stringify(row).length + 1;
      if (bytes > MAX_RESPONSE_BYTES) { truncated = true; break; }
      rows.push(row);
    }
    outcome = { ok: true, command: "SELECT", columns, rows, truncated };
  } catch (err) {
    outcome = err instanceof QueryRefused
      ? { ok: false, code: err.code, message: err.message }
      : { ok: false, code: "CONNECTION_FAILED", message: "Could not run the statement on the database" };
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
