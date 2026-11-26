import { Client, DatabaseError } from "pg";
import type {
  ExecuteSandboxQueryInput,
  IssueSandboxLeaseInput,
} from "@aegislease/shared";
import { env } from "../../config/env";
import { prisma } from "../../config/prisma";
import {
  isLeaseRevokedInRedis,
  redis,
  registerActiveLeaseInRedis,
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
  generatePostgresLeaseCredentials,
  provisionDynamicPostgresRole,
} from "../leases/pg-provisioner";
import { scheduleLeaseExpiryJob } from "../reaper/reaper.queue";

const SANDBOX_ORG_SLUG = "public-recruiter-sandbox";
const SANDBOX_PROJECT_NAME = "live-sql-sandbox";
const SANDBOX_DB_TARGET_NAME = "demo-commerce-pg";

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
      },
    });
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

  const devEnv = project.environments[0]!;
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
      isSandbox: true,
      maxLeaseTtlSeconds: 120,
    },
    create: {
      projectId: project.id,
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
  const creds = generatePostgresLeaseCredentials();

  const provisioned = await provisionDynamicPostgresRole({
    adminUrl: env.SANDBOX_TARGET_DATABASE_URL,
    roleName: creds.roleName,
    password: creds.password,
    scope: "READ_ONLY",
    expiresAt,
    defaultSchema: "public",
  });

  const lease = await prisma.lease.create({
    data: {
      organizationId: ctx.organizationId,
      projectId: ctx.projectId,
      environmentId: ctx.environmentId,
      databaseTargetId: ctx.databaseTargetId,
      type: "POSTGRES_DYNAMIC",
      scope: "READ_ONLY",
      status: "ACTIVE",
      pgRoleName: creds.roleName,
      issuedTo: `sandbox-visitor:${visitorIp}`,
      ttlSeconds,
      expiresAt,
    },
  });

  await registerActiveLeaseInRedis(lease.id, ttlSeconds);
  await scheduleLeaseExpiryJob(lease.id, ttlSeconds * 1000);

  await recordAuditEvent({
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    actor: `sandbox-visitor:${visitorIp}`,
    action: "LEASE_ISSUED",
    targetId: lease.id,
    metadata: {
      pgRoleName: creds.roleName,
      scope: "READ_ONLY",
      ttlSeconds,
      expiresAt: expiresAt.toISOString(),
    },
  });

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
      projectId: ctx.projectId,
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
  });

  try {
    await client.connect();
    const res = await client.query(input.sql);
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
        rowCount: res.rowCount ?? 0,
        sqlPreview: input.sql.slice(0, 120),
        durationMs,
      },
    });

    return {
      allowed: true,
      command: res.command,
      rowCount: res.rowCount ?? 0,
      fields: res.fields.map((f) => f.name),
      rows: res.rows.slice(0, 50),
      durationMs,
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const pgCode = err instanceof DatabaseError ? err.code ?? "PG_ERR" : "CONN_FAILED";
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

  const lease = await prisma.lease.findFirst({
    where: {
      id: leaseId,
      projectId: ctx.projectId,
    },
  });
  if (!lease) {
    throw new HttpError(404, "Sandbox lease not found", "NOT_FOUND");
  }

  return reapOrRevokeLease(
    lease.id,
    "REVOKED",
    `sandbox-visitor:${visitorIp}`,
    "sandbox_emergency_kill_switch"
  );
}

export async function getPublicSandboxAuditTrail() {
  const ctx = await ensureSandboxInitialized();

  const allLogs = await prisma.auditLog.findMany({
    where: { organizationId: ctx.organizationId },
    orderBy: { sequence: "asc" },
  });

  let expectedPrevHash = GENESIS_AUDIT_HASH;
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
      headHash: expectedPrevHash,
    },
    recentEntries: allLogs.slice(-20).reverse(),
  };
}
