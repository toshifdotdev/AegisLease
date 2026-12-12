import crypto from "node:crypto";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { syncProviderAvatar } from "../src/modules/media/avatars.service";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

// The S3 round trip runs against an S3-compatible mock (adobe/s3mock) that CI
// starts as a service. Without AEGIS_TEST_S3_ENDPOINT only the no-storage
// behaviour is checked.
const S3_ENDPOINT = process.env.AEGIS_TEST_S3_ENDPOINT;
const S3_BUCKET = process.env.AEGIS_TEST_S3_BUCKET ?? "aegis-media-ci";
const S3_KEYS = ["AEGIS_S3_BUCKET", "AEGIS_S3_ENDPOINT", "AEGIS_S3_REGION", "AEGIS_S3_FORCE_PATH_STYLE", "AEGIS_S3_ACCESS_KEY_ID", "AEGIS_S3_SECRET_ACCESS_KEY", "AEGIS_S3_PREFIX"] as const;

const app = createApp();

function useS3() {
  Object.assign(process.env, {
    AEGIS_S3_BUCKET: S3_BUCKET,
    AEGIS_S3_ENDPOINT: S3_ENDPOINT,
    AEGIS_S3_REGION: "us-east-1",
    AEGIS_S3_FORCE_PATH_STYLE: "1",
    AEGIS_S3_ACCESS_KEY_ID: "test",
    AEGIS_S3_SECRET_ACCESS_KEY: "test",
    AEGIS_S3_PREFIX: `ci-${crypto.randomBytes(3).toString("hex")}/`,
  });
}
function noS3() {
  for (const k of S3_KEYS) delete process.env[k];
}

async function register(label: string) {
  const unique = crypto.randomBytes(6).toString("hex");
  const res = await request(app)
    .post("/api/auth/register")
    .send({ email: `${label}-${unique}@aegislease.dev`, password: "MediaTestPassword!99", name: `${label} ${unique}`, organizationName: `${label} Org ${unique}` })
    .expect(201);
  return { token: res.body.accessToken as string, orgId: res.body.organization.id as string, userId: res.body.user.id as string };
}

const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 4, background: "#39e2d7" } }).png().toBuffer();

describe("workspace name, logo and profile pictures", () => {
  const saved: Record<string, string | undefined> = {};
  let owner: Awaited<ReturnType<typeof register>>;
  let outsider: Awaited<ReturnType<typeof register>>;

  beforeAll(async () => {
    for (const k of S3_KEYS) saved[k] = process.env[k];
    noS3();
    owner = await register("media-owner");
    outsider = await register("media-outsider");
  });

  afterAll(async () => {
    for (const k of S3_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await prisma.organization.deleteMany({ where: { id: { in: [owner?.orgId, outsider?.orgId].filter(Boolean) as string[] } } });
    await prisma.user.deleteMany({ where: { id: { in: [owner?.userId, outsider?.userId].filter(Boolean) as string[] } } });
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("renames a workspace for admins only and audits it", async () => {
    const as = { Authorization: `Bearer ${owner.token}` };
    const before = await request(app).get(`/api/orgs/${owner.orgId}`).set(as).expect(200);
    expect(before.body).toMatchObject({ id: owner.orgId, logoVersion: null, logoUploadsEnabled: false });

    await request(app).patch(`/api/orgs/${owner.orgId}`).set(as).send({ name: "x" }).expect(400);
    const renamed = await request(app).patch(`/api/orgs/${owner.orgId}`).set(as).send({ name: "  Kestrel Systems  " }).expect(200);
    expect(renamed.body.name).toBe("Kestrel Systems");
    const after = await request(app).get(`/api/orgs/${owner.orgId}`).set(as).expect(200);
    expect(after.body.slug).toBe(before.body.slug);

    const audit = await request(app).get(`/api/orgs/${owner.orgId}/audit?action=ORG_UPDATED`).set(as).expect(200);
    expect(audit.body.entries[0].metadata).toMatchObject({ name: "Kestrel Systems", previousName: before.body.name });

    // Someone outside the workspace can neither read nor rename it.
    const other = { Authorization: `Bearer ${outsider.token}` };
    await request(app).get(`/api/orgs/${owner.orgId}`).set(other).expect(403);
    await request(app).patch(`/api/orgs/${owner.orgId}`).set(other).send({ name: "Taken over" }).expect(403);
  });

  it("refuses uploads clearly when no storage is configured", async () => {
    const res = await request(app).put(`/api/orgs/${owner.orgId}/logo`)
      .set("Authorization", `Bearer ${owner.token}`).set("Content-Type", "image/png").send(await png(64, 64)).expect(503);
    expect(res.body.error).toBe("MEDIA_STORAGE_NOT_CONFIGURED");
  });

  it("only fetches provider pictures from Google's and GitHub's picture hosts", async () => {
    useS3();
    const spy = vi.spyOn(globalThis, "fetch");
    try {
      await syncProviderAvatar(owner.userId, "google", { pictureUrl: "http://169.254.169.254/latest/meta-data/" });
      await syncProviderAvatar(owner.userId, "google", { pictureUrl: "https://evil.example.com/a.png" });
      await syncProviderAvatar(owner.userId, "github", { pictureUrl: "https://avatars.githubusercontent.com.evil.example/u/1" });
      await syncProviderAvatar(owner.userId, "google", { pictureUrl: "https://user:pw@lh3.googleusercontent.com/a/x" });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      noS3();
    }
  });

  describe.skipIf(!S3_ENDPOINT)("with S3 storage", () => {
    beforeAll(() => useS3());
    afterAll(() => noS3());

    it("stores a re-encoded logo, serves it to members only, and removes it", async () => {
      const as = { Authorization: `Bearer ${owner.token}` };
      const up = await request(app).put(`/api/orgs/${owner.orgId}/logo`).set(as).set("Content-Type", "image/png").send(await png(900, 300)).expect(200);
      const version = up.body.logoVersion as string;
      expect(version).toMatch(/^\d+$/);

      const me = await request(app).get("/api/auth/me").set(as).expect(200);
      expect(me.body.organizations.find((o: { id: string }) => o.id === owner.orgId).logoVersion).toBe(version);

      const got = await request(app).get(`/api/orgs/${owner.orgId}/logo?v=${version}`).set(as).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(got.headers["content-type"]).toBe("image/webp");
      expect(got.headers["cache-control"]).toContain("immutable");
      expect(got.headers["content-security-policy"]).toContain("sandbox");
      const meta = await sharp(got.body as Buffer).metadata();
      expect(meta.format).toBe("webp");
      expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(512);
      expect(meta.exif).toBeUndefined();

      await request(app).get(`/api/orgs/${owner.orgId}/logo`).set("Authorization", `Bearer ${outsider.token}`).expect(403);
      await request(app).put(`/api/orgs/${owner.orgId}/logo`).set("Authorization", `Bearer ${outsider.token}`).set("Content-Type", "image/png").send(await png(32, 32)).expect(403);

      const audit = await request(app).get(`/api/orgs/${owner.orgId}/audit?action=ORG_LOGO_UPDATED`).set(as).expect(200);
      expect(audit.body.entries.length).toBe(1);

      await request(app).delete(`/api/orgs/${owner.orgId}/logo`).set(as).expect(200);
      await request(app).get(`/api/orgs/${owner.orgId}/logo`).set(as).expect(404);
    });

    it("rejects SVG, mismatched types, damaged files, oversized bodies and decompression bombs", async () => {
      const put = (type: string, body: Buffer) => request(app).put(`/api/orgs/${owner.orgId}/logo`)
        .set("Authorization", `Bearer ${owner.token}`).set("Content-Type", type).send(body);
      const small = await png(64, 64);
      expect((await put("image/svg+xml", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"))).status).toBe(415);
      expect((await put("image/jpeg", small)).status).toBe(415);
      expect((await put("image/png", Buffer.concat([small.subarray(0, 40), Buffer.alloc(4000, 7)]))).status).toBe(415);
      expect((await put("image/png", Buffer.alloc(3 * 1024 * 1024, 1))).status).toBe(413);
      // 20000 × 20000 pixels: about 1.6 MB as a file, about 1.2 GB once decoded.
      const bomb = await sharp({ create: { width: 20000, height: 20000, channels: 3, background: "#fff" }, limitInputPixels: false }).png({ compressionLevel: 9 }).toBuffer();
      const bombRes = await put("image/png", bomb);
      expect(bombRes.status).toBe(415);
      expect(bombRes.body.message).toMatch(/too many pixels/);
    });

    it("keeps profile pictures between people who share a workspace", async () => {
      const as = { Authorization: `Bearer ${owner.token}` };
      const up = await request(app).put("/api/auth/me/avatar").set(as).set("Content-Type", "image/png").send(await png(300, 300)).expect(200);
      expect(up.body.avatarVersion).toMatch(/^\d+$/);
      const me = await request(app).get("/api/auth/me").set(as).expect(200);
      expect(me.body.avatarVersion).toBe(up.body.avatarVersion);

      await request(app).get(`/api/users/${owner.userId}/avatar`).set(as).expect(200);
      // Not in a shared workspace: the same 404 as having no picture.
      await request(app).get(`/api/users/${owner.userId}/avatar`).set("Authorization", `Bearer ${outsider.token}`).expect(404);

      await request(app).delete("/api/auth/me/avatar").set(as).expect(200);
      await request(app).get(`/api/users/${owner.userId}/avatar`).set(as).expect(404);
      // Removing it also stops the next Google sign-in from copying a picture back.
      const user = await prisma.user.findUnique({ where: { id: owner.userId } });
      expect(user?.avatarSource).toBe("removed");
    });
  });
});
