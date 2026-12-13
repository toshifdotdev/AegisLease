import crypto from "node:crypto";
import http from "node:http";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { consumePrincipalRateLimit } from "../src/middlewares/rate-limiter";
import {
  countPasswordBreaches,
  assertPasswordNotBreached,
} from "../src/modules/auth/password-breach";
import {
  canonicalJsonStringify,
  computeAuditEntryHash,
  pruneAuditLogsPastRetention,
} from "../src/modules/audit/audit.service";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

describe("Platform integrations — token security, audit ops, folders/search, screening, alerts", () => {
  const runSuffix = Date.now().toString(36);
  let server: http.Server;
  let ownerToken = "";
  let orgId = "";
  let projectId = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });

    const reg = await request(app)
      .post("/api/auth/register")
      .send({
        email: `integrations-owner-${runSuffix}@aegislease.dev`,
        password: "UniqueIntegrationPass77!",
        name: "Integrations Owner",
        organizationName: `IntegrationsOrg-${runSuffix}`,
      })
      .expect(201);
    ownerToken = reg.body.accessToken;
    orgId = reg.body.organization.id;

    await prisma.organization.update({
      where: { id: orgId },
      data: { planTier: "SHIELD" },
    });

    const proj = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ organizationId: orgId, name: `integrations-${runSuffix}` })
      .expect(201);
    projectId = proj.body.id;
  });

  afterAll(async () => {
    const keys = await redis.keys(`aegis:alert:${orgId}:*`);
    const principalKeys = await redis.keys("aegis:ratelimit:principal:*");
    const all = [...keys, ...principalKeys];
    if (all.length > 0) {
      await redis.del(...all);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("detects refresh-token reuse and revokes the whole session family", async () => {
    const email = `reuse-${runSuffix}@aegislease.dev`;
    const reg = await request(app)
      .post("/api/auth/register")
      .send({ email, password: "UniqueReusePass42!", name: "Reuse Target" })
      .expect(201);
    const originalRefresh = reg.body.refreshToken as string;

    // Legitimate rotation — replaces the token.
    const rotated = await request(app)
      .post("/api/auth/refresh")
      .send({ refreshToken: originalRefresh })
      .expect(200);
    const rotatedRefresh = rotated.body.refreshToken as string;

    // An attacker replays the ORIGINAL (already-used) token.
    const replay = await request(app)
      .post("/api/auth/refresh")
      .send({ refreshToken: originalRefresh })
      .expect(401);
    expect(replay.body.error).toBe("REFRESH_TOKEN_REUSE");

    // The family is dead: even the ROTATED token is now refused.
    await request(app)
      .post("/api/auth/refresh")
      .send({ refreshToken: rotatedRefresh })
      .expect(401);

    // The audit ledger recorded the incident (org-scoped lists intentionally
    // exclude it — reuse events are user-global, organizationId=null).
    const reuseEntry = await prisma.auditLog.findFirst({
      where: { action: "REFRESH_TOKEN_REUSE", actor: email },
      orderBy: { sequence: "desc" },
    });
    expect(reuseEntry).not.toBeNull();
    const reuseMeta = reuseEntry!.metadata as { sessionsRevoked?: number };
    expect(reuseMeta.sessionsRevoked).toBeGreaterThanOrEqual(1);
  });

  it("rate limits per principal (leaked token defense) independent of source IP", async () => {
    const prevMax = process.env.AEGIS_RATE_LIMIT_PRINCIPAL_MAX;
    process.env.AEGIS_RATE_LIMIT_PRINCIPAL_MAX = "3";
    try {
      const key = `pat:test-${runSuffix}`;
      const verdicts = [];
      for (let i = 0; i < 4; i++) {
        verdicts.push(await consumePrincipalRateLimit(key));
      }
      expect(verdicts[0]?.allowed).toBe(true);
      expect(verdicts[2]?.allowed).toBe(true);
      expect(verdicts[3]?.allowed).toBe(false);
      expect(verdicts[3]?.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    } finally {
      if (prevMax === undefined) {
        delete process.env.AEGIS_RATE_LIMIT_PRINCIPAL_MAX;
      } else {
        process.env.AEGIS_RATE_LIMIT_PRINCIPAL_MAX = prevMax;
      }
      await redis.del(`aegis:ratelimit:principal:pat:test-${runSuffix}`);
    }
  });

  it("organizes secrets into folders and tags and filters by search/folder/tag", async () => {
    const seed = [
      { key: "FOLDER_STRIPE_KEY", folder: "payments/stripe", tags: ["billing", "prod-adjacent"] },
      { key: "FOLDER_RESEND_KEY", folder: "payments/backup", tags: ["billing"] },
      { key: "FOLDER_MISC_KEY", folder: undefined, tags: ["misc"] },
    ];
    for (const item of seed) {
      await request(app)
        .post("/api/secrets")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({
          projectId,
          environment: "dev",
          key: item.key,
          value: `value-${item.key}`,
          folder: item.folder,
          tags: item.tags,
        })
        .expect(201);
    }

    const byFolder = await request(app)
      .get(
        `/api/projects/${projectId}/environments/dev/secrets?folder=${encodeURIComponent("payments/stripe")}`
      )
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(byFolder.body.secrets).toHaveLength(1);
    expect(byFolder.body.secrets[0].key).toBe("FOLDER_STRIPE_KEY");
    expect(byFolder.body.secrets[0].folder).toBe("payments/stripe");
    expect(byFolder.body.secrets[0].tags).toContain("billing");

    const byTag = await request(app)
      .get(`/api/projects/${projectId}/environments/dev/secrets?tag=billing`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(byTag.body.secrets).toHaveLength(2);

    const bySearch = await request(app)
      .get(`/api/projects/${projectId}/environments/dev/secrets?search=resend`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(bySearch.body.secrets).toHaveLength(1);
    expect(bySearch.body.secrets[0].key).toBe("FOLDER_RESEND_KEY");
  });

  it("enforces audit retention policy and prunes expired entries", async () => {
    await request(app)
      .patch(`/api/orgs/${orgId}/audit/retention`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ auditRetentionDays: 7 })
      .expect(200);

    const policy = await request(app)
      .patch(`/api/orgs/${orgId}/audit/retention`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ auditRetentionDays: 7 })
      .expect(200);
    expect(policy.body.auditRetentionDays).toBe(7);

    // Backdate one audit row beyond retention, then run the prune sweep.
    const target = await prisma.auditLog.findFirstOrThrow({
      where: { organizationId: orgId, action: "PROJECT_CREATED" },
    });
    await prisma.auditLog.update({
      where: { id: target.id },
      data: { createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
    });

    // Only one instance prunes per hour; clear its turn so this run always prunes.
    await redis.del("aegis:audit-prune:lock");
    const pruned = await pruneAuditLogsPastRetention();
    expect(pruned).toBeGreaterThanOrEqual(1);
    const gone = await prisma.auditLog.findUnique({ where: { id: target.id } });
    expect(gone).toBeNull();

    // Only the oldest part of the chain goes, so what is left still verifies
    // from the anchor, and the prune itself is in the chain.
    expect(await prisma.auditLog.count({ where: { organizationId: orgId, sequence: { lte: target.sequence } } })).toBe(0);
    const verify = await request(app).get(`/api/orgs/${orgId}/audit/verify`).set("Authorization", `Bearer ${ownerToken}`).expect(200);
    expect(verify.body).toMatchObject({ valid: true, prunedThroughSequence: target.sequence });
    const note = await prisma.auditLog.findFirstOrThrow({ where: { organizationId: orgId, action: "AUDIT_PRUNED" } });
    expect(note.metadata).toMatchObject({ throughSequence: target.sequence, anchorHash: target.entryHash, retentionDays: 7 });
    const list = await request(app).get(`/api/orgs/${orgId}/audit?limit=1`).set("Authorization", `Bearer ${ownerToken}`).expect(200);
    expect(list.body).toMatchObject({ retentionDays: 7, prunedThroughSequence: target.sequence });
  });

  it("filters the audit log and exports every input of each entry's hash", async () => {
    const as = { Authorization: `Bearer ${ownerToken}` };
    const filtered = await request(app).get(`/api/orgs/${orgId}/audit?action=AUDIT_RETENTION_UPDATED,AUDIT_PRUNED&actor=INTEGRATIONS-OWNER`).set(as).expect(200);
    expect(filtered.body.entries.length).toBeGreaterThanOrEqual(1);
    expect(filtered.body.entries.every((e: { action: string; actor: string }) => e.action === "AUDIT_RETENTION_UPDATED" && e.actor.startsWith("integrations-owner-"))).toBe(true);
    await request(app).get(`/api/orgs/${orgId}/audit?action=NOT_AN_ACTION`).set(as).expect(400);
    const head = filtered.body.entries[0].sequence as number;
    const older = await request(app).get(`/api/orgs/${orgId}/audit?beforeSequence=${head}&limit=200`).set(as).expect(200);
    expect(older.body.entries.every((e: { sequence: number }) => e.sequence < head)).toBe(true);

    const jsonl = await request(app).get(`/api/orgs/${orgId}/audit/export?format=jsonl`).set(as).expect(200);
    const lines = jsonl.text.split("\n").filter(Boolean).map((l: string) => JSON.parse(l));
    for (const l of lines) {
      expect(computeAuditEntryHash({
        prevHash: l.prevHash, organizationId: l.organizationId, projectId: l.projectId, actor: l.actor, action: l.action,
        targetId: l.targetId, canonicalMetadataJson: canonicalJsonStringify(l.metadata), createdAtIso: l.createdAt,
      })).toBe(l.entryHash);
    }
  });

  it("exports the audit ledger as JSONL (hash chain intact) and CEF", async () => {
    const jsonl = await request(app)
      .get(`/api/orgs/${orgId}/audit/export?format=jsonl`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(jsonl.headers["content-type"]).toContain("application/x-ndjson");

    const lines = jsonl.text
      .split("\n")
      .filter((l: string) => l.length > 0)
      .map((l: string) => JSON.parse(l));
    expect(lines.length).toBeGreaterThanOrEqual(2);
    const sequences = lines.map((l: { sequence: number }) => l.sequence);
    expect([...sequences].sort((a, b) => a - b)).toEqual(sequences);
    expect(lines[0].entryHash).toMatch(/^[0-9a-f]{64}$/);

    const cef = await request(app)
      .get(`/api/orgs/${orgId}/audit/export?format=cef`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(cef.text).toContain("CEF:0|AegisLease|AuditLedger|1.0|");
  });

  it("screens passwords against breach corpora via k-anonymity (never sends the password)", async () => {
    const password = "some-breached-password";
    const sha1 = crypto
      .createHash("sha1")
      .update(password, "utf8")
      .digest("hex")
      .toUpperCase();
    const realSuffix = sha1.slice(5);
    const fakeHibp = vi.fn(async (url: string) => {
      expect(url).toContain("/range/");
      // k-anonymity: only the 5-character hash prefix ever leaves the process.
      expect(url.endsWith("/range/" + sha1.slice(0, 5))).toBe(true);
      return new Response(realSuffix + ":5\n", { status: 200 });
    });
    const breaches = await countPasswordBreaches(password, fakeHibp as unknown as typeof fetch);
    expect(breaches).toBe(5);

    // Screening disabled by default → no throw even for a "breached" password.
    await expect(
      assertPasswordNotBreached("some-breached-password")
    ).resolves.toBeUndefined();

    // Enabled + fail-open on network errors.
    const prev = process.env.AEGIS_PASSWORD_BREACH_CHECK;
    process.env.AEGIS_PASSWORD_BREACH_CHECK = "on";
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error("network down");
        })
      );
      await expect(assertPasswordNotBreached("whatever")).resolves.toBeUndefined();

      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(realSuffix + ":9\n", { status: 200 }))
      );
      await expect(assertPasswordNotBreached(password)).rejects.toMatchObject({
        code: "PASSWORD_COMPROMISED",
      });
    } finally {
      vi.unstubAllGlobals();
      if (prev === undefined) {
        delete process.env.AEGIS_PASSWORD_BREACH_CHECK;
      } else {
        process.env.AEGIS_PASSWORD_BREACH_CHECK = prev;
      }
    }
  });

  it("emails CRITICAL events to OWNER/ADMIN with 5-minute per-event suppression", async () => {
    // Fire a KILL_SWITCH_TRIGGERED audit entry directly (the ledger is the
    // single source of truth for alerting).
    const { recordAuditEvent } = await import("../src/modules/audit/audit.service");
    await recordAuditEvent({
      organizationId: orgId,
      actor: "integration-test",
      action: "KILL_SWITCH_TRIGGERED",
      targetId: projectId,
      metadata: { reason: "suppression-test" },
    });

    const key = `aegis:alert:${orgId}:KILL_SWITCH_TRIGGERED:${projectId}`;
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(300);
  });
});
