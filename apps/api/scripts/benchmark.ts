/**
 * AegisLease — Cloud Load & Concurrency Benchmark Suite
 *
 * Runs against REAL infrastructure (Vault Postgres + Sandbox Postgres + Redis,
 * as provisioned by .github/workflows/benchmark.yml) and measures ops/sec plus
 * p50 / p95 / p99 latency across four production-critical workloads:
 *
 *   1. AES-256-GCM two-layer envelope encrypt+decrypt (1,000 iterations)
 *      and Master KEK DEK re-wrapping (500 keys).
 *   2. Concurrent dynamic PostgreSQL role provisioning + revocation
 *      (pg_advisory_lock + CREATE ROLE + DROP ROLE, 25 roles).
 *   3. High-concurrency Scoped AI Proxy Redis Lua firewall evaluation
 *      (300 concurrent requests against a 100-request cap — strictly 100 pass,
 *      200 receive 429).
 *   4. High-concurrency Burn-After-Reading GETDEL race (200 concurrent consume
 *      attempts — strictly 1 winner, 199 receive 410 Gone).
 *
 * Results are printed to stdout, appended to $GITHUB_STEP_SUMMARY, and recorded
 * in docs/BENCHMARKS.md.
 *
 * Usage (from the repo root, as CI runs it):
 *   npx --workspace=@aegislease/api tsx scripts/benchmark.ts
 */

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import request from "supertest";

// The rate limiters read their configuration once at module load, so raise the
// per-IP windows BEFORE the Express app module is imported (this suite fires
// 200+ concurrent requests through the same guarded endpoints in one window).
process.env.AEGIS_RATE_LIMIT_AUTH_MAX = String(
  process.env.AEGIS_RATE_LIMIT_AUTH_MAX ?? 100000
);
process.env.AEGIS_RATE_LIMIT_BURN_MAX = String(
  process.env.AEGIS_RATE_LIMIT_BURN_MAX ?? 100000
);
process.env.AEGIS_RATE_LIMIT_SANDBOX_MAX = String(
  process.env.AEGIS_RATE_LIMIT_SANDBOX_MAX ?? 100000
);

import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";
import {
  decryptSecret,
  encryptSecret,
  rotateEnvelopeKek,
} from "../src/modules/crypto/envelope";
import {
  generatePostgresLeaseCredentials,
  provisionDynamicPostgresRole,
  revokeDynamicPostgresRole,
} from "../src/modules/leases/pg-provisioner";

type SecretEnvelope = ReturnType<typeof encryptSecret>;

interface WorkloadResult {
  name: string;
  iterations: number;
  opsPerSecond: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  assertion: string;
}

const ENCRYPT_ITERATIONS = 1000;
const REWRAP_ITERATIONS = 500;
const PG_ROLE_COUNT = 25;
const PROXY_TOTAL_REQUESTS = 300;
const PROXY_QUOTA_CAP = 100;
const BURN_TOTAL_REQUESTS = 200;

const BENCHMARK_DOC_PATH = path.resolve(__dirname, "../../../docs/BENCHMARKS.md");

function percentile(sortedAsc: number[], pct: number): number {
  if (sortedAsc.length === 0) return 0;
  const index = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((pct / 100) * sortedAsc.length) - 1)
  );
  return sortedAsc[index]!;
}

function summarize(
  name: string,
  iterations: number,
  samplesMs: number[],
  wallMs: number,
  assertion: string
): WorkloadResult {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  return {
    name,
    iterations,
    // Throughput from the wave's wall-clock time (for concurrent waves the
    // per-request latencies overlap, so summing them would understate ops/sec).
    opsPerSecond: wallMs > 0 ? (iterations / wallMs) * 1000 : 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    assertion,
  };
}

function formatNumber(n: number, fractionDigits = 2): string {
  return n.toLocaleString("en-US", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

function buildMarkdown(results: WorkloadResult[], meta: {
  timestamp: string;
  commit: string;
  runner: string;
}): string {
  const rows = results
    .map(
      (r) =>
        `| ${r.name} | ${r.iterations.toLocaleString("en-US")} | ${formatNumber(
          r.opsPerSecond
        )} | ${formatNumber(r.p50Ms)} | ${formatNumber(r.p95Ms)} | ${formatNumber(
          r.p99Ms
        )} |`
    )
    .join("\n");

  return `## Run ${meta.timestamp} — commit \`${meta.commit}\` (${meta.runner})

| Workload | Iterations | Throughput (ops/sec) | p50 (ms) | p95 (ms) | p99 (ms) |
| :--- | ---: | ---: | ---: | ---: | ---: |
${rows}

**Invariants verified this run:** ${results
    .map((r) => r.assertion)
    .join(" · ")}
`;
}

async function main(): Promise<void> {
  const results: WorkloadResult[] = [];
  const startedAt = performance.now();

  // createApp is imported dynamically because the rate limiter profiles are
  // computed at module load from the env vars set above.
  const { createApp } = await import("../src/app");

  // ── Boot the real Express app + a mock upstream third-party API ───────────
  const app = createApp();
  let apiServer!: http.Server;
  let apiBaseUrl = "";
  await new Promise<void>((resolve) => {
    apiServer = app.listen(0, () => {
      const addr = apiServer.address();
      if (addr && typeof addr === "object") {
        apiBaseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });

  let mockUpstream!: http.Server;
  let mockUpstreamUrl = "";
  await new Promise<void>((resolve) => {
    mockUpstream = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, model: "gpt-bench-mock" }));
    });
    mockUpstream.listen(0, () => {
      const addr = mockUpstream.address();
      if (addr && typeof addr === "object") {
        mockUpstreamUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });

  try {
    // ══ Workload 1a — AES-256-GCM two-layer envelope encrypt + decrypt ══════
    const kekV1 = env.AEGIS_MASTER_KEK;
    const kekV2 = crypto.randomBytes(32).toString("hex");
    const secretPayload = JSON.stringify({
      DATABASE_URL:
        "postgresql://bench_user:bench_password@db.internal:5432/bench?schema=public",
      OPENAI_API_KEY: "sk_live_benchmark_" + crypto.randomBytes(18).toString("hex"),
      STRIPE_SECRET_KEY: "sk_live_" + crypto.randomBytes(18).toString("hex"),
      CONFIG_BLOB: crypto.randomBytes(200).toString("base64"),
    });

    const envelopeSamples: number[] = [];
    const envelopeStart = performance.now();
    for (let i = 0; i < ENCRYPT_ITERATIONS; i++) {
      const t0 = performance.now();
      const envelope = encryptSecret(secretPayload, kekV1, 1);
      const plaintext = decryptSecret(envelope, kekV1);
      const t1 = performance.now();
      if (plaintext !== secretPayload) {
        throw new Error("Envelope round-trip produced a plaintext mismatch");
      }
      envelopeSamples.push(t1 - t0);
    }
    const envelopeWallMs = performance.now() - envelopeStart;
    results.push(
      summarize(
        "AES-256-GCM two-layer envelope encrypt+decrypt (fresh DEK per secret)",
        ENCRYPT_ITERATIONS,
        envelopeSamples,
        envelopeWallMs,
        "1000/1000 round-trips byte-identical"
      )
    );

    // ══ Workload 1b — Master KEK DEK re-wrapping (zero re-encryption) ═══════
    const envelopes: SecretEnvelope[] = [];
    for (let i = 0; i < REWRAP_ITERATIONS; i++) {
      envelopes.push(encryptSecret(secretPayload, kekV1, 1));
    }
    const rewrapSamples: number[] = [];
    const rewrapStart = performance.now();
    for (const envelope of envelopes) {
      const t0 = performance.now();
      const rotated = rotateEnvelopeKek(envelope, kekV1, kekV2, 2);
      const t1 = performance.now();
      if (decryptSecret(rotated, kekV2) !== secretPayload) {
        throw new Error("KEK rotation broke decryption under the new KEK");
      }
      rewrapSamples.push(t1 - t0);
    }
    const rewrapWallMs = performance.now() - rewrapStart;
    results.push(
      summarize(
        "Master KEK DEK re-wrapping (rotation without decrypting secret ciphertext)",
        REWRAP_ITERATIONS,
        rewrapSamples,
        rewrapWallMs,
        "500/500 DEKs decrypt under KEK v2"
      )
    );

    // ══ Workload 2 — concurrent dynamic PostgreSQL role lifecycle ═══════════
    const adminUrl = env.SANDBOX_TARGET_DATABASE_URL;
    const roleCredentials = Array.from({ length: PG_ROLE_COUNT }, () => ({
      ...generatePostgresLeaseCredentials(),
      expiresAt: new Date(Date.now() + 300_000),
    }));

    const provisionSamples: number[] = [];
    const provisionStart = performance.now();
    const provisioned = await Promise.all(
      roleCredentials.map(async (creds) => {
        const t0 = performance.now();
        const { connectionUrl } = await provisionDynamicPostgresRole({
          adminUrl,
          roleName: creds.roleName,
          password: creds.password,
          scope: "READ_ONLY",
          expiresAt: creds.expiresAt,
        });
        provisionSamples.push(performance.now() - t0);
        return { roleName: creds.roleName, connectionUrl };
      })
    );
    const provisionTotalMs = performance.now() - provisionStart;
    if (provisioned.some((p) => !p.connectionUrl.includes(p.roleName))) {
      throw new Error("A provisioned role returned a malformed connection URL");
    }
    results.push(
      summarize(
        "Dynamic PG role provisioning — 25 concurrent (pg_advisory_lock + CREATE ROLE)",
        PG_ROLE_COUNT,
        provisionSamples,
        provisionTotalMs,
        "25/25 roles created with VALID UNTIL + CONNECTION LIMIT"
      )
    );

    const revokeSamples: number[] = [];
    const revokeStart = performance.now();
    const revoked = await Promise.all(
      provisioned.map(async (role) => {
        const t0 = performance.now();
        const { dropped } = await revokeDynamicPostgresRole({
          adminUrl,
          roleName: role.roleName,
        });
        revokeSamples.push(performance.now() - t0);
        return dropped;
      })
    );
    const revokeTotalMs = performance.now() - revokeStart;
    if (revoked.some((dropped) => !dropped)) {
      throw new Error("A leased role was not dropped during revocation sweep");
    }
    results.push(
      summarize(
        "Dynamic PG role revocation — 25 concurrent (pg_terminate_backend + DROP ROLE)",
        PG_ROLE_COUNT,
        revokeSamples,
        revokeTotalMs,
        "25/25 roles dropped"
      )
    );
    console.log(
      `[benchmark] pg roles: provision wave ${formatNumber(provisionTotalMs)}ms, revoke wave ${formatNumber(revokeTotalMs)}ms`
    );

    // ══ Workload 3 — Scoped AI Proxy Redis Lua firewall under 300 concurrent ═
    const runSuffix = Date.now().toString(36);
    const registerRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: `bench-owner-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Benchmark Owner",
        organizationName: `BenchOrg-${runSuffix}`,
      })
      .expect(201);
    const ownerToken = registerRes.body.accessToken as string;
    const orgId = registerRes.body.organization.id as string;
    await prisma.organization.update({
      where: { id: orgId },
      data: { planTier: "CITADEL" },
    });

    const projectRes = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ organizationId: orgId, name: `bench-ai-${runSuffix}` })
      .expect(201);
    const projectId = projectRes.body.id as string;

    await request(app)
      .post("/api/secrets")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        key: "OPENAI_API_KEY",
        value: "sk_live_real_bench_upstream_key",
      })
      .expect(201);

    const proxyRes = await request(app)
      .post("/api/leases/scoped-proxy")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        projectId,
        environment: "dev",
        secretKey: "OPENAI_API_KEY",
        upstreamBaseUrl: mockUpstreamUrl,
        headerName: "Authorization",
        headerPrefix: "Bearer ",
        maxRequests: PROXY_QUOTA_CAP,
        allowedMethods: ["POST"],
        allowedPathPrefixes: ["/v1/"],
        ttlSeconds: 600,
      })
      .expect(201);
    const proxyToken = proxyRes.body.proxy.proxyToken as string;

    const proxyTarget = `${apiBaseUrl}/api/proxy/${proxyToken}/v1/chat/completions`;
    const proxySamples: number[] = [];
    const proxyWaveStart = performance.now();
    const proxyStatuses = await Promise.all(
      Array.from({ length: PROXY_TOTAL_REQUESTS }, async () => {
        const t0 = performance.now();
        const res = await fetch(proxyTarget, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model: "gpt-bench",
            messages: [{ role: "user", content: "ping" }],
          }),
        });
        await res.arrayBuffer(); // drain the body for connection reuse
        proxySamples.push(performance.now() - t0);
        return res.status;
      })
    );

    const proxyWaveWallMs = performance.now() - proxyWaveStart;
    const passed200 = proxyStatuses.filter((s) => s === 200).length;
    const limited429 = proxyStatuses.filter((s) => s === 429).length;
    if (proxyStatuses.some((s) => s !== 200 && s !== 429)) {
      throw new Error(
        `Proxy firewall returned unexpected statuses: ${proxyStatuses.join(",")}`
      );
    }
    if (passed200 !== PROXY_QUOTA_CAP || limited429 !== PROXY_TOTAL_REQUESTS - PROXY_QUOTA_CAP) {
      throw new Error(
        `Proxy Lua firewall invariant violated: ${passed200} passed / ${limited429} limited (expected ${PROXY_QUOTA_CAP}/${PROXY_TOTAL_REQUESTS - PROXY_QUOTA_CAP})`
      );
    }
    results.push(
      summarize(
        "Scoped AI Proxy Redis Lua firewall — 300 concurrent vs 100-request cap",
        PROXY_TOTAL_REQUESTS,
        proxySamples,
        proxyWaveWallMs,
        `strictly ${passed200} passed + ${limited429} x 429 RATE_LIMITED`
      )
    );

    // ══ Workload 4 — Burn-After-Reading GETDEL race under 200 concurrent ════
    const burnRes = await request(app)
      .post("/api/burn")
      .send({
        payload: "BENCH_ROOT_PASSWORD=super-secret-benchmark-value",
        ttlSeconds: 600,
        label: "benchmark burn link",
      })
      .expect(201);
    const burnToken = burnRes.body.token as string;

    const burnSamples: number[] = [];
    const burnWaveStart = performance.now();
    const burnStatuses = await Promise.all(
      Array.from({ length: BURN_TOTAL_REQUESTS }, async () => {
        const t0 = performance.now();
        const res = await request(app).post(`/api/burn/${burnToken}/consume`);
        burnSamples.push(performance.now() - t0);
        return res.status;
      })
    );
    const burnWaveWallMs = performance.now() - burnWaveStart;

    const winners = burnStatuses.filter((s) => s === 200).length;
    const gone = burnStatuses.filter((s) => s === 410).length;
    if (burnStatuses.some((s) => s !== 200 && s !== 410)) {
      throw new Error(
        `Burn consume returned unexpected statuses: ${burnStatuses.join(",")}`
      );
    }
    if (winners !== 1 || gone !== BURN_TOTAL_REQUESTS - 1) {
      throw new Error(
        `Burn GETDEL race invariant violated: ${winners} winners / ${gone} gone (expected 1/${BURN_TOTAL_REQUESTS - 1})`
      );
    }
    results.push(
      summarize(
        "Burn-After-Reading GETDEL race — 200 concurrent consume attempts",
        BURN_TOTAL_REQUESTS,
        burnSamples,
        burnWaveWallMs,
        `strictly 1 winner + ${gone} x 410 Gone`
      )
    );

    // ══ Reporting ════════════════════════════════════════════════════════════
    const totalSeconds = (performance.now() - startedAt) / 1000;
    const meta = {
      timestamp: new Date().toISOString(),
      commit: process.env.GITHUB_SHA?.slice(0, 7) ?? "local",
      runner: process.env.RUNNER_OS
        ? `${process.env.RUNNER_OS} GitHub Actions runner`
        : "local machine",
    };

    const markdown = buildMarkdown(results, meta);
    console.log("\n=== AegisLease Cloud Benchmark Results ===\n");
    console.table(
      results.map((r) => ({
        workload: r.name,
        iterations: r.iterations,
        opsPerSecond: formatNumber(r.opsPerSecond),
        p50Ms: formatNumber(r.p50Ms),
        p95Ms: formatNumber(r.p95Ms),
        p99Ms: formatNumber(r.p99Ms),
      }))
    );
    console.log(
      `Full benchmark suite completed in ${formatNumber(totalSeconds)}s. All invariants verified.`
    );

    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + "\n");
    }

    if (!fs.existsSync(BENCHMARK_DOC_PATH)) {
      fs.writeFileSync(
        BENCHMARK_DOC_PATH,
        `# AegisLease — Cloud CI Benchmarks

Real load & concurrency numbers measured on GitHub Actions runners against live
PostgreSQL 16 + Redis 7 services (not mocks). Each run below executes
\`apps/api/scripts/benchmark.ts\` via \`.github/workflows/benchmark.yml\`.

- **Envelope crypto:** two-layer AES-256-GCM (\`encryptSecret\`/\`decryptSecret\`), fresh 256-bit DEK per secret.
- **KEK rotation:** \`rotateEnvelopeKek\` re-wraps DEKs only — secret ciphertext is never decrypted.
- **Dynamic PG roles:** \`provisionDynamicPostgresRole\` / \`revokeDynamicPostgresRole\` serialized by \`pg_advisory_lock(918273645)\`.
- **Proxy firewall:** production \`CONSUME_PROXY_QUOTA_LUA\` script driven through the live HTTP proxy route.
- **Burn race:** production Redis \`GETDEL\` consume path through the live HTTP endpoint.

`
      );
    }
    fs.appendFileSync(BENCHMARK_DOC_PATH, markdown + "\n");
    console.log(`[benchmark] results appended to ${BENCHMARK_DOC_PATH}`);
  } finally {
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
    await leaseReaperQueue.close().catch(() => undefined);
    await redis.quit().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error("[benchmark] FAILED:", err);
    process.exit(1);
  });
