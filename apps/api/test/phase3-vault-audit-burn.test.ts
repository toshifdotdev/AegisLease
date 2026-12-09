import http from "node:http";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

describe("Phase 3 — Encrypted Vault Versioning, KEK Rotation, Burn Links & Audit Chain SSE", () => {
  const runSuffix = Date.now().toString(36);
  let server: http.Server;
  let baseUrl = "";

  let ownerToken = "";
  let devToken = "";
  let readerToken = "";
  let orgId = "";
  let projectId = "";
  let stripeSecretId = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const ownerRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: `vault-owner-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Vault Owner",
        organizationName: `VaultOrg-${runSuffix}`,
      })
      .expect(201);

    ownerToken = ownerRes.body.accessToken;
    orgId = ownerRes.body.organization.id;

    const devRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: `vault-dev-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Vault Dev",
      })
      .expect(201);
    devToken = devRes.body.accessToken;

    const readerRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: `vault-reader-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Vault Reader",
      })
      .expect(201);
    readerToken = readerRes.body.accessToken;

    // Upgrade to SHIELD to invite members & test KEK rotation later
    await prisma.organization.update({
      where: { id: orgId },
      data: { planTier: "WARD" },
    });

    await request(app)
      .post(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ email: `vault-dev-${runSuffix}@aegislease.dev`, role: "DEVELOPER" })
      .expect(201);

    await request(app)
      .post(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ email: `vault-reader-${runSuffix}@aegislease.dev`, role: "READER" })
      .expect(201);

    const projRes = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        organizationId: orgId,
        name: `core-api-${runSuffix}`,
      })
      .expect(201);
    projectId = projRes.body.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("versions encrypted secrets, blocks prod writes from DEVELOPER and reveals from READER, and supports 1-click rollback", async () => {
    // Developer can write dev secret (v1)
    const v1Res = await request(app)
      .post("/api/secrets")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "dev",
        key: "STRIPE_SECRET_KEY",
        value: "sk_test_good_v1",
      })
      .expect(201);

    stripeSecretId = v1Res.body.id;
    expect(v1Res.body.currentVersion).toBe(1);

    // Developer updates dev secret -> creates v2
    const v2Res = await request(app)
      .post("/api/secrets")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "dev",
        key: "STRIPE_SECRET_KEY",
        value: "sk_test_broken_v2_typo",
      })
      .expect(201);
    expect(v2Res.body.currentVersion).toBe(2);

    // Developer blocked from writing to prod
    await request(app)
      .post("/api/secrets")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "prod",
        key: "STRIPE_SECRET_KEY",
        value: "sk_live_prod_123",
      })
      .expect(403);

    // Metadata listing never exposes plaintext or ciphertexts
    const metaRes = await request(app)
      .get(`/api/projects/${projectId}/environments/dev/secrets`)
      .set("Authorization", `Bearer ${readerToken}`)
      .expect(200);

    expect(metaRes.body.secrets).toHaveLength(1);
    expect(metaRes.body.secrets[0].versions).toHaveLength(2);
    expect(metaRes.body.secrets[0].value).toBeUndefined();
    expect(metaRes.body.secrets[0].versions[0].ciphertext).toBeUndefined();

    // READER cannot reveal raw secret plaintext
    await request(app)
      .get(`/api/secrets/${stripeSecretId}/reveal`)
      .set("Authorization", `Bearer ${readerToken}`)
      .expect(403);

    // Roll back from broken v2 -> good v1
    const rbRes = await request(app)
      .post(`/api/secrets/${stripeSecretId}/rollback`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ targetVersion: 1 })
      .expect(200);
    expect(rbRes.body.currentVersion).toBe(1);

    // Reveal & STATIC_ENV_BUNDLE lease both serve rolled-back v1
    const revealRes = await request(app)
      .get(`/api/secrets/${stripeSecretId}/reveal`)
      .set("Authorization", `Bearer ${devToken}`)
      .expect(200);
    expect(revealRes.body.value).toBe("sk_test_good_v1");

    const bundleRes = await request(app)
      .post("/api/leases/env-bundle")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        projectId,
        environment: "dev",
        ttlSeconds: 300,
      })
      .expect(201);
    expect(bundleRes.body.secrets.STRIPE_SECRET_KEY).toBe("sk_test_good_v1");
  });

  it("rotates Master KEK on SHIELD tier without touching secret ciphertexts", async () => {
    // Register a DB target too so KEK rotation rotates both secrets & DB targets
    await request(app)
      .post(`/api/projects/${projectId}/db-targets`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        name: "sandbox-pg",
        environment: "dev",
        adminConnectionUrl: env.SANDBOX_TARGET_DATABASE_URL,
      })
      .expect(201);

    // WARD tier does not allow KEK rotation -> must return 403 PLAN_QUOTA_EXCEEDED
    const wardRotate = await request(app)
      .post(`/api/orgs/${orgId}/rotate-kek`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({})
      .expect(403);
    expect(wardRotate.body.error).toBe("PLAN_QUOTA_EXCEEDED");

    // Snapshot ciphertext before rotation
    const beforeVersions = await prisma.secretVersion.findMany({
      where: { secretId: stripeSecretId },
      orderBy: { version: "asc" },
    });

    // Upgrade to SHIELD -> KEK rotation allowed
    await prisma.organization.update({
      where: { id: orgId },
      data: { planTier: "SHIELD" },
    });

    const rotRes = await request(app)
      .post(`/api/orgs/${orgId}/rotate-kek`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({})
      .expect(200);

    expect(rotRes.body.rotatedSecretVersions).toBe(2);
    expect(rotRes.body.rotatedDatabaseTargets).toBe(1);
    expect(rotRes.body.newKekVersion).toBeGreaterThan(
      rotRes.body.previousKekVersion
    );

    const afterVersions = await prisma.secretVersion.findMany({
      where: { secretId: stripeSecretId },
      orderBy: { version: "asc" },
    });

    // Ciphertext and payload IV never changed; wrapped DEK updated to new KEK version!
    expect(afterVersions[0]?.ciphertext).toBe(beforeVersions[0]?.ciphertext);
    expect(afterVersions[0]?.iv).toBe(beforeVersions[0]?.iv);
    expect(afterVersions[0]?.encryptedDek).not.toBe(
      beforeVersions[0]?.encryptedDek
    );
    expect(afterVersions[0]?.kekVersion).toBe(rotRes.body.newKekVersion);

    // Secret still decrypts cleanly using new KEK version
    const revealAfter = await request(app)
      .get(`/api/secrets/${stripeSecretId}/reveal`)
      .set("Authorization", `Bearer ${devToken}`)
      .expect(200);
    expect(revealAfter.body.value).toBe("sk_test_good_v1");
    expect(revealAfter.body.kekVersion).toBe(rotRes.body.newKekVersion);
  });

  it("protects Burn-After-Reading links from preview bots and enforces atomic single-read GETDEL under 15 concurrent requests", async () => {
    const createRes = await request(app)
      .post("/api/burn")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        payload: "ROOT_WIFI_PASS=Aegis-Ultra-Secret-2026!",
        ttlSeconds: 300,
        label: "Team staging Wi-Fi password",
        organizationId: orgId,
      })
      .expect(201);

    const burnToken: string = createRes.body.token;
    expect(burnToken.startsWith("brn_")).toBe(true);

    // Simulate WhatsApp / Slack link-preview bots hitting GET /meta multiple times
    for (let i = 0; i < 3; i++) {
      const meta = await request(app)
        .get(`/api/burn/${burnToken}/meta`)
        .expect(200);
      expect(meta.body.active).toBe(true);
      expect(meta.body.payload).toBeUndefined();
    }

    // Fire 15 simultaneous consume requests -> Redis GETDEL guarantees exactly 1 winner!
    const concurrentResults = await Promise.all(
      Array.from({ length: 15 }, () =>
        request(app).post(`/api/burn/${burnToken}/consume`)
      )
    );

    const winners = concurrentResults.filter((r) => r.status === 200);
    const losers = concurrentResults.filter((r) => r.status === 410);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(14);
    expect(winners[0]?.body.payload).toBe(
      "ROOT_WIFI_PASS=Aegis-Ultra-Secret-2026!"
    );

    // Subsequent metadata check also reports 410 Gone
    await request(app).get(`/api/burn/${burnToken}/meta`).expect(410);
  });

  it("streams live audit events over SSE and detects direct SQL tampering via SHA-256 hash chain verification", async () => {
    // 1. Open live SSE connection and verify real-time event delivery
    const sseAuditPromise = new Promise<{ action: string; key?: string }>(
      (resolve, reject) => {
        const req = http.get(
          `${baseUrl}/api/orgs/${orgId}/audit/stream?token=${encodeURIComponent(
            readerToken
          )}`,
          (res) => {
            expect(res.statusCode).toBe(200);
            expect(res.headers["content-type"]).toContain("text/event-stream");

            let buffer = "";
            res.on("data", (chunk: Buffer) => {
              buffer += chunk.toString("utf8");
              if (buffer.includes("event: connected") && !buffer.includes("event: audit")) {
                // Trigger a live secret write once SSE stream is connected
                request(app)
                  .post("/api/secrets")
                  .set("Authorization", `Bearer ${ownerToken}`)
                  .send({
                    projectId,
                    environment: "prod",
                    key: "PROD_WEBHOOK_SECRET",
                    value: "whsec_live_999",
                  })
                  .catch(reject);
              }

              const auditMatch = buffer.match(/event: audit\ndata: (.+)\n\n/);
              if (auditMatch?.[1]) {
                const parsed = JSON.parse(auditMatch[1]) as {
                  action: string;
                  metadata?: { key?: string };
                };
                req.destroy();
                resolve({ action: parsed.action, key: parsed.metadata?.key });
              }
            });
          }
        );
        req.on("error", (err) => {
          if ((err as NodeJS.ErrnoException).code !== "ECONNRESET") {
            reject(err);
          }
        });
      }
    );

    const liveEvent = await sseAuditPromise;
    expect(liveEvent.action).toBe("SECRET_CREATED");
    expect(liveEvent.key).toBe("PROD_WEBHOOK_SECRET");

    // 2. Verify intact SHA-256 hash chain passes 100% cleanly
    const intactReport = await request(app)
      .get(`/api/orgs/${orgId}/audit/verify`)
      .set("Authorization", `Bearer ${readerToken}`)
      .expect(200);

    expect(intactReport.body.valid).toBe(true);
    expect(intactReport.body.totalEntries).toBeGreaterThanOrEqual(8);

    // 3. Simulate a rogue DBA modifying an historical audit row directly in PostgreSQL!
    const targetAuditRow = await prisma.auditLog.findFirstOrThrow({
      where: { organizationId: orgId, action: "SECRET_CREATED" },
      orderBy: { sequence: "asc" },
    });

    await prisma.$executeRaw`
      UPDATE "AuditLog"
      SET actor = 'forged-innocent-user@aegislease.dev'
      WHERE id = ${targetAuditRow.id};
    `;

    const tamperedReport = await request(app)
      .get(`/api/orgs/${orgId}/audit/verify`)
      .set("Authorization", `Bearer ${readerToken}`)
      .expect(200);

    expect(tamperedReport.body.valid).toBe(false);
    expect(tamperedReport.body.reason).toBe("ENTRY_HASH_TAMPERED");
    expect(tamperedReport.body.brokenAtSequence).toBe(targetAuditRow.sequence);
  });
});
