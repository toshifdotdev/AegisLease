import { issueTrackedPostgresLease } from "../leases/tracked-postgres";
import crypto from "node:crypto";
import { Client, DatabaseError, Query } from "pg";
import type {
  ExecuteSandboxQueryInput,
  IssueSandboxLeaseInput,
} from "@aegislease/shared";
import { env } from "../../config/env";
import { prisma } from "../../config/prisma";
import {
  isLeaseRevokedInRedis,
  redis,
} from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import {
  GENESIS_AUDIT_HASH,
  canonicalJsonStringify,
  computeAuditEntryHash,
  recordAuditEvent,
} from "../audit/audit.service";
import { encryptSecret } from "../crypto/envelope";
import { keyring } from "../crypto/keyring";
import { reapOrRevokeLease } from "../leases/lease.service";
import {
  buildLeasedPostgresUrl,
} from "../leases/pg-provisioner";

const SANDBOX_ORG_SLUG = "public-recruiter-sandbox";
const SANDBOX_PROJECT_NAME = "live-sql-sandbox";
const SANDBOX_DB_TARGET_NAME = "demo-commerce-pg";
// The public demo's audit chain is shown to anyone, so it is checked over a recent
// window, and visitors appear under a pseudonym rather than their IP address.
const SANDBOX_AUDIT_WINDOW = 200;
const SANDBOX_AUDIT_RETENTION_DAYS = 7;
const visitorActor = (ip: string) =>
  `sandbox-visitor:${crypto.createHash("sha256").update(`${env.JWT_SECRET}:${ip}`).digest("hex").slice(0, 12)}`;

// Anyone can run SQL here without signing in. Without bounds, `SELECT repeat('x', 500000000)`
// or a hundred-million-row series would be buffered whole in the API's memory, and
// `SELECT pg_sleep(3600)` would hold a connection for an hour.
const SANDBOX_STATEMENT_TIMEOUT_MS = 5_000;
const SANDBOX_MAX_ROWS = 50;
const SANDBOX_MAX_RESULT_BYTES = 1024 * 1024;

class SandboxLimitError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

type SandboxStatementResult = { command: string; rowCount: number; fields: string[]; rows: Record<string, unknown>[] };

/**
 * Runs one visitor statement and reads at most the first rows and bytes of its result.
 * The extended protocol accepts a single statement, so `SET statement_timeout = 0; ...`
 * can't lift the time limit the connection started with.
 */
function runSandboxStatement(client: Client, sql: string): Promise<SandboxStatementResult> {
  return new Promise((resolve, reject) => {
    const socket = client.connection.stream;
    let limit: SandboxLimitError | null = null;
    const stop = (err: SandboxLimitError) => {
      limit ??= err;
      socket.destroy();
    };
    let received = 0;
    const onData = (chunk: Buffer) => {
      received += chunk.length;
      if (received > SANDBOX_MAX_RESULT_BYTES) {
        stop(new SandboxLimitError("The result is larger than the sandbox returns. Add a LIMIT or select fewer columns.", "RESULT_TOO_LARGE"));
      }
    };
    socket.on("data", onData);
    // Backstop for a stalled network; the database's own statement_timeout normally ends it first.
    const timer = setTimeout(() => stop(new SandboxLimitError("The query took too long.", "TIMEOUT")), SANDBOX_STATEMENT_TIMEOUT_MS + 2_000);
    const finish = () => {
      clearTimeout(timer);
      socket.off("data", onData);
    };

    const rows: Record<string, unknown>[] = [];
    const config = { text: sql, queryMode: "extended" };
    // A row listener and no callback: pg hands over each row without keeping the rest.
    const query = new Query<Record<string, unknown>>(config);
    query.on("row", (row) => {
      if (rows.length < SANDBOX_MAX_ROWS) rows.push(row);
    });
    query.on("error", (err) => {
      finish();
      reject(limit ?? err);
    });
    query.on("end", (result) => {
      finish();
      const last = (Array.isArray(result) ? result[result.length - 1] : result) as typeof result;
      resolve({ command: last.command, rowCount: last.rowCount ?? 0, fields: last.fields.map((f) => f.name), rows });
    });
    client.query(query);
  });
}

let sandboxInitPromise: Promise<{
  organizationId: string;
  projectId: string;
  environmentId: string;
  databaseTargetId: string;
}> | null = null;

async function bootstrapSandboxResources() {
  // 1. Seed realistic demo tables inside aegis-sandbox-db (:5433)
  const adminClient = new Client({
    connectionString: env.SANDBOX_TARGET_DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  adminClient.on("error", () => undefined);
  await adminClient.connect();
  try {
    await adminClient.query(`
      CREATE TABLE IF NOT EXISTS customers (
        id SERIAL PRIMARY KEY,
        company_name TEXT NOT NULL,
        contact_email TEXT NOT NULL,
        plan_tier TEXT NOT NULL,
        mrr_usd INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS payment_events (
        id SERIAL PRIMARY KEY,
        customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE,
        invoice_code TEXT NOT NULL,
        status TEXT NOT NULL,
        amount_usd INTEGER NOT NULL,
        recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const countRes = await adminClient.query<{ total: number }>(
      "SELECT COUNT(*)::int AS total FROM customers;"
    );
    if ((countRes.rows[0]?.total ?? 0) === 0) {
      await adminClient.query(`
        INSERT INTO customers (company_name, contact_email, plan_tier, mrr_usd)
        VALUES
          ('LinearStack Inc', 'ops@linearstack.io', 'CITADEL', 490),
          ('PulseMetrics AI', 'infra@pulsemetrics.ai', 'SHIELD', 129),
          ('Northwind FinTech', 'sec@northwind.dev', 'CITADEL', 890),
          ('KiteDeploy Labs', 'founders@kitedeploy.com', 'WARD', 39);

        INSERT INTO payment_events (customer_id, invoice_code, status, amount_usd)
        VALUES
          (1, 'INV-2026-001', 'SUCCEEDED', 490),
          (2, 'INV-2026-002', 'SUCCEEDED', 129),
          (3, 'INV-2026-003', 'SUCCEEDED', 890),
          (4, 'INV-2026-004', 'PAST_DUE', 39);
      `);
    }
  } finally {
    await adminClient.end().catch(() => undefined);
  }

  // 2. Ensure dedicated Sandbox Organization + Project + DatabaseTarget in Vault DB
  let org = await prisma.organization.findUnique({
    where: { slug: SANDBOX_ORG_SLUG },
  });
  if (!org) {
    org = await prisma.organization.create({
      data: {
        name: "Public Live SQL Sandbox",
        slug: SANDBOX_ORG_SLUG,
        planTier: "CITADEL",
        auditRetentionDays: SANDBOX_AUDIT_RETENTION_DAYS,
      },
    });
  } else if (org.auditRetentionDays !== SANDBOX_AUDIT_RETENTION_DAYS) {
    // Every visitor query adds an entry; keep the public chain from growing without bound.
    org = await prisma.organization.update({ where: { id: org.id }, data: { auditRetentionDays: SANDBOX_AUDIT_RETENTION_DAYS } });
  }

  let project = await prisma.project.findUnique({
    where: {
      organizationId_name: {
        organizationId: org.id,
        name: SANDBOX_PROJECT_NAME,
      },
    },
    include: { environments: true },
  });

  if (!project) {
    project = await prisma.project.create({
      data: {
        organizationId: org.id,
        name: SANDBOX_PROJECT_NAME,
        description: "Zero-login interactive PostgreSQL lease sandbox",
        environments: {
          create: [{ name: "dev", maxLeaseTtlSeconds: 120 }],
        },
      },
      include: { environments: true },
    });
  }

  const devEnv = project.environments.find(({ name }) => name === "dev");
  if (!devEnv) throw new Error("The public SQL sandbox is missing its dev environment");
  const activeKek = keyring.getActiveKek();
  const envelope = encryptSecret(
    env.SANDBOX_TARGET_DATABASE_URL,
    activeKek.hex,
    activeKek.version
  );

  const target = await prisma.databaseTarget.upsert({
    where: {
      projectId_name: {
        projectId: project.id,
        name: SANDBOX_DB_TARGET_NAME,
      },
    },
    update: {
      ...envelope,
      environmentName: devEnv.name,
      isSandbox: true,
      maxLeaseTtlSeconds: 120,
    },
    create: {
      projectId: project.id,
      environmentName: devEnv.name,
      name: SANDBOX_DB_TARGET_NAME,
      defaultSchema: "public",
      maxLeaseTtlSeconds: 120,
      isSandbox: true,
      ...envelope,
    },
  });

  return {
    organizationId: org.id,
    projectId: project.id,
    environmentId: devEnv.id,
    databaseTargetId: target.id,
  };
}

export function ensureSandboxInitialized() {
  if (!sandboxInitPromise) {
    sandboxInitPromise = bootstrapSandboxResources().catch((err) => {
      sandboxInitPromise = null;
      throw err;
    });
  }
  return sandboxInitPromise;
}

export async function enforceSandboxIpRateLimit(ip: string): Promise<void> {
  const key = `aegis:ratelimit:sandbox:${ip}`;
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, 60);
  }
  if (count > 60) {
    throw new HttpError(
      429,
      "Too many sandbox requests from this IP. Please wait a minute.",
      "RATE_LIMITED"
    );
  }
}

export async function issuePublicSandboxLease(
  input: IssueSandboxLeaseInput,
  visitorIp: string
) {
  await enforceSandboxIpRateLimit(visitorIp);
  const ctx = await ensureSandboxInitialized();

  const ttlSeconds = Math.min(Math.max(input.ttlSeconds, 10), 120);
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

  const actor = visitorActor(visitorIp);
  const { lease, creds, provisioned } = await issueTrackedPostgresLease({
    organizationId: ctx.organizationId, projectId: ctx.projectId, environmentId: ctx.environmentId,
    databaseTargetId: ctx.databaseTargetId, scope: "READ_ONLY", issuedTo: actor, ttlSeconds, expiresAt,
  }, env.SANDBOX_TARGET_DATABASE_URL, "public", actor, {}, true);

  return {
    leaseId: lease.id,
    scope: "READ_ONLY" as const,
    username: creds.roleName,
    password: creds.password,
    connectionUrl: provisioned.connectionUrl,
    ttlSeconds,
    expiresAt: expiresAt.toISOString(),
    sampleQueries: [
      "SELECT id, company_name, plan_tier, mrr_usd FROM customers ORDER BY mrr_usd DESC;",
      "SELECT c.company_name, p.invoice_code, p.status, p.amount_usd FROM payment_events p JOIN customers c ON c.id = p.customer_id;",
      "DELETE FROM customers WHERE id = 1; -- Blocked by READ_ONLY role!",
      "DROP TABLE customers; -- Blocked by PostgreSQL ownership!",
    ],
  };
}

export async function executePublicSandboxQuery(
  input: ExecuteSandboxQueryInput,
  visitorIp: string
) {
  await enforceSandboxIpRateLimit(visitorIp);
  const ctx = await ensureSandboxInitialized();

  const lease = await prisma.lease.findFirst({
    where: {
      id: input.leaseId,
      // The audit entry names this lease, so the login must be the lease's own.
      pgRoleName: input.username,
      projectId: ctx.projectId,
      environmentId: ctx.environmentId,
      databaseTargetId: ctx.databaseTargetId,
      databaseTarget: { isSandbox: true, environmentName: "dev" },
    },
    include: { databaseTarget: true },
  });

  if (!lease || !lease.databaseTarget?.isSandbox) {
    throw new HttpError(404, "Sandbox lease not found", "NOT_FOUND");
  }

  // Always construct target connection URL strictly from SANDBOX_TARGET_DATABASE_URL (prevents SSRF)
  const targetUrl = buildLeasedPostgresUrl(
    env.SANDBOX_TARGET_DATABASE_URL,
    input.username,
    input.password
  );

  const startedAt = Date.now();

  if (await isLeaseRevokedInRedis(lease.id)) {
    const durationMs = Date.now() - startedAt;
    await recordAuditEvent({
      organizationId: ctx.organizationId,
      projectId: ctx.projectId,
      actor: input.username,
      action: "SANDBOX_QUERY_EXECUTED",
      targetId: lease.id,
      metadata: {
        allowed: false,
        reason: "REVOKED_IN_REDIS_KILL_SWITCH",
        sqlPreview: input.sql.slice(0, 120),
        durationMs,
      },
    });

    return {
      allowed: false,
      pgErrorCode: "28P01",
      message: `Lease ${input.username} has been revoked and terminated.`,
      durationMs,
    };
  }

  const client = new Client({
    connectionString: targetUrl,
    connectionTimeoutMillis: 3000,
    statement_timeout: SANDBOX_STATEMENT_TIMEOUT_MS,
  });
  // A dropped connection is reported through the query; without a listener it would crash the process.
  client.on("error", () => undefined);

  try {
    await client.connect();
    const res = await runSandboxStatement(client, input.sql);
    const durationMs = Date.now() - startedAt;

    await recordAuditEvent({
      organizationId: ctx.organizationId,
      projectId: ctx.projectId,
      actor: input.username,
      action: "SANDBOX_QUERY_EXECUTED",
      targetId: lease.id,
      metadata: {
        allowed: true,
        command: res.command,
        rowCount: res.rowCount,
        sqlPreview: input.sql.slice(0, 120),
        durationMs,
      },
    });

    return {
      allowed: true,
      command: res.command,
      rowCount: res.rowCount,
      fields: res.fields,
      rows: res.rows,
      durationMs,
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const pgCode = err instanceof DatabaseError ? err.code ?? "PG_ERR" : err instanceof SandboxLimitError ? err.code : "CONN_FAILED";
    const message = (err as Error).message;

    await recordAuditEvent({
      organizationId: ctx.organizationId,
      projectId: ctx.projectId,
      actor: input.username,
      action: "SANDBOX_QUERY_EXECUTED",
      targetId: lease.id,
      metadata: {
        allowed: false,
        pgCode,
        errorMessage: message.slice(0, 160),
        sqlPreview: input.sql.slice(0, 120),
        durationMs,
      },
    });

    return {
      allowed: false,
      pgErrorCode: pgCode,
      message,
      durationMs,
    };
  } finally {
    await client.end().catch(() => undefined);
  }
}

export async function killPublicSandboxLease(leaseId: string, visitorIp: string) {
  await enforceSandboxIpRateLimit(visitorIp);
  const ctx = await ensureSandboxInitialized();

  // Only the visitor who started a lease can end it early; the audit feed shows lease ids to everyone.
  const lease = await prisma.lease.findFirst({
    where: {
      id: leaseId,
      projectId: ctx.projectId,
      issuedTo: visitorActor(visitorIp),
    },
  });
  if (!lease) {
    throw new HttpError(404, "Sandbox lease not found", "NOT_FOUND");
  }

  return reapOrRevokeLease(
    lease.id,
    "REVOKED",
    visitorActor(visitorIp),
    "sandbox_emergency_kill_switch"
  );
}

export async function getPublicSandboxAuditTrail() {
  const ctx = await ensureSandboxInitialized();

  // An unauthenticated endpoint can't re-hash an ever-growing log on every request.
  // Check the newest window: each entry must hash correctly and link to the one before it.
  const [windowDesc, total] = await Promise.all([
    prisma.auditLog.findMany({
      where: { organizationId: ctx.organizationId },
      orderBy: { sequence: "desc" },
      take: SANDBOX_AUDIT_WINDOW,
    }),
    prisma.auditLog.count({ where: { organizationId: ctx.organizationId } }),
  ]);
  const allLogs = windowDesc.reverse();

  let expectedPrevHash = allLogs[0]?.prevHash ?? GENESIS_AUDIT_HASH;
  let chainValid = true;

  for (const row of allLogs) {
    if (row.prevHash !== expectedPrevHash) {
      chainValid = false;
      break;
    }
    const recomputed = computeAuditEntryHash({
      prevHash: row.prevHash,
      organizationId: row.organizationId,
      projectId: row.projectId,
      actor: row.actor,
      action: row.action,
      targetId: row.targetId,
      canonicalMetadataJson: canonicalJsonStringify(row.metadata),
      createdAtIso: row.createdAt.toISOString(),
    });
    if (recomputed !== row.entryHash) {
      chainValid = false;
      break;
    }
    expectedPrevHash = row.entryHash;
  }

  return {
    chainIntegrity: {
      valid: chainValid,
      totalVerifiedEntries: allLogs.length,
      totalEntries: total,
      headHash: expectedPrevHash,
    },
    // Older entries recorded the visitor's IP address as the actor; never show it.
    recentEntries: allLogs.slice(-20).reverse().map((row) => ({
      ...row,
      actor: row.actor.startsWith("sandbox-visitor:") && /\d+\.\d+|:.*:/.test(row.actor.slice(16)) ? "sandbox-visitor" : row.actor,
    })),
  };
}
