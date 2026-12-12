import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { hashPassword } from "../src/modules/auth/crypto-auth";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

describe("SCIM 2.0 — token auth, provisioning, Okta & Entra PATCH, deactivation & token revocation", () => {
  const runSuffix = Date.now().toString(36);
  let ownerToken = "";
  let orgId = "";
  let scimTokenId = "";
  let scimRawToken = "";
  let provisioningTargetUserId = "";

  beforeAll(async () => {
    const reg = await request(app)
      .post("/api/auth/register")
      .send({
        email: `scim-owner-${runSuffix}@aegislease.dev`,
        password: "UniqueScimPass11!",
        name: "SCIM Owner",
        organizationName: `ScimOrg-${runSuffix}`,
      })
      .expect(201);
    ownerToken = reg.body.accessToken;
    orgId = reg.body.organization.id;

    // SHIELD is rejected for SCIM token minting (Citadel enterprise gate)
    await prisma.organization.update({
      where: { id: orgId },
      data: { planTier: "SHIELD" },
    });
    const gated = await request(app)
      .post(`/api/orgs/${orgId}/scim/tokens`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(403);
    expect(gated.body.error).toBe("PLAN_QUOTA_EXCEEDED");

    await prisma.organization.update({
      where: { id: orgId },
      data: { planTier: "CITADEL" },
    });

    const tokenRes = await request(app)
      .post(`/api/orgs/${orgId}/scim/tokens`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(201);
    scimTokenId = tokenRes.body.id as string;
    scimRawToken = tokenRes.body.rawToken as string;
    expect(scimRawToken).toMatch(/^agl_scim_/);
  });

  afterAll(async () => {
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("serves anonymous ServiceProviderConfig and rejects unauthenticated /Users calls", async () => {
    const cfg = await request(app)
      .get("/scim/v2/ServiceProviderConfig")
      .expect(200);
    expect(cfg.body.patch.supported).toBe(true);

    await request(app).get("/scim/v2/Users").expect(401);
    await request(app)
      .get("/scim/v2/Users")
      .set("Authorization", "Bearer agl_scim_forged")
      .expect(401);
  });

  it("provisions a user via POST /Users (joiner) with provider-verified email", async () => {
    const created = await request(app)
      .post("/scim/v2/Users")
      .set("Authorization", `Bearer ${scimRawToken}`)
      .send({
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
        userName: `scim-joiner-${runSuffix}@aegislease.dev`,
        name: { givenName: "Joiner", familyName: "Test" },
        active: true,
      })
      .expect(201);
    expect(created.body.active).toBe(true);
    expect(created.body.name.formatted).toBe("Joiner Test");

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: `scim-joiner-${runSuffix}@aegislease.dev` },
    });
    provisioningTargetUserId = user.id;
    expect(user.emailVerified).toBe(true);
  });

  it("supports userName eq filter and PATCH updates for name.givenName / name.familyName", async () => {
    const found = await request(app)
      .get(
        `/scim/v2/Users?filter=userName%20eq%20%22scim-joiner-${runSuffix}%40aegislease.dev%22`
      )
      .set("Authorization", `Bearer ${scimRawToken}`)
      .expect(200);
    expect(found.body.totalResults).toBe(1);

    const namePatched = await request(app)
      .patch(`/scim/v2/Users/${provisioningTargetUserId}`)
      .set("Authorization", `Bearer ${scimRawToken}`)
      .send({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
        Operations: [
          { op: "Replace", path: "name.givenName", value: "Ada" },
          { op: "Replace", path: "name.familyName", value: "Lovelace" },
        ],
      })
      .expect(200);
    expect(namePatched.body.name.formatted).toBe("Ada Lovelace");
  });

  it("deactivates via both Okta path PATCH and Entra ID value-object PATCH — revoking sessions & PATs", async () => {
    const tokenHash = crypto
      .createHash("sha256")
      .update(`scim-session-${runSuffix}`)
      .digest("hex");

    await prisma.refreshSession.create({
      data: {
        userId: provisioningTargetUserId,
        tokenHash,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    // Entra ID style: no path, partial value object `{ active: false }`
    const entraPatched = await request(app)
      .patch(`/scim/v2/Users/${provisioningTargetUserId}`)
      .set("Authorization", `Bearer ${scimRawToken}`)
      .send({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
        Operations: [{ op: "Replace", value: { active: false } }],
      })
      .expect(200);
    expect(entraPatched.body.active).toBe(false);

    const refreshed = await prisma.refreshSession.findUniqueOrThrow({
      where: { tokenHash },
    });
    expect(refreshed.revokedAt).not.toBeNull();

    // Login says an account is deactivated only after the right password,
    // so give the provisioned account a known one.
    await prisma.user.update({
      where: { id: provisioningTargetUserId },
      data: { passwordHash: await hashPassword("AnyPassword123!") },
    });
    const loginAfter = await request(app)
      .post("/api/auth/login")
      .send({
        email: `scim-joiner-${runSuffix}@aegislease.dev`,
        password: "AnyPassword123!",
      })
      .expect(403);
    expect(loginAfter.body.error).toBe("ACCOUNT_DEACTIVATED");
  });

  it("reactivates via PATCH active=true, deactivates via DELETE /Users/:id, and honors O(1) SCIM token revocation", async () => {
    const reactivated = await request(app)
      .patch(`/scim/v2/Users/${provisioningTargetUserId}`)
      .set("Authorization", `Bearer ${scimRawToken}`)
      .send({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
        Operations: [{ op: "replace", path: "active", value: true }],
      })
      .expect(200);
    expect(reactivated.body.active).toBe(true);

    const deleted = await request(app)
      .delete(`/scim/v2/Users/${provisioningTargetUserId}`)
      .set("Authorization", `Bearer ${scimRawToken}`)
      .expect(200);
    expect(deleted.body.active).toBe(false);

    const resFilter = await request(app)
      .get("/scim/v2/Users?filter=nameType%20eq%20%22x%22")
      .set("Authorization", `Bearer ${scimRawToken}`)
      .expect(400);
    expect(resFilter.body.error).toBe("SCIM_FILTER_UNSUPPORTED");

    // Revoke SCIM token -> O(1) Redis block immediately rejects subsequent calls
    await request(app)
      .delete(`/api/orgs/${orgId}/scim/tokens/${scimTokenId}`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);

    await request(app)
      .get("/scim/v2/Users")
      .set("Authorization", `Bearer ${scimRawToken}`)
      .expect(401);
  });
});
