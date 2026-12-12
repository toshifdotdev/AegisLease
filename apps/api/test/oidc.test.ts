import crypto from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

// OIDC provider config must be set before config/env is parsed (module load).
vi.hoisted(() => {
  process.env.OIDC_ISSUER = "https://accounts.example.com";
  process.env.OIDC_CLIENT_ID = "test-client";
  process.env.OIDC_CLIENT_SECRET = "test-secret";
});

const app = createApp();

const discovery = {
  authorization_endpoint: "https://accounts.example.com/authorize",
  token_endpoint: "https://accounts.example.com/token",
  userinfo_endpoint: "https://accounts.example.com/userinfo",
};

function ssoFetchStub(userinfo: Record<string, unknown>) {
  return vi.fn(async (url: string) => {
    const urlText = String(url);
    if (urlText.includes(".well-known/openid-configuration")) {
      return new Response(JSON.stringify(discovery), { status: 200 });
    }
    if (urlText === discovery.token_endpoint) {
      return new Response(JSON.stringify({ access_token: "provider-at" }), {
        status: 200,
      });
    }
    if (urlText === discovery.userinfo_endpoint) {
      return new Response(JSON.stringify(userinfo), { status: 200 });
    }
    return new Response("unexpected", { status: 500 });
  });
}

describe("OIDC SSO — authorization code + PKCE, account linking, audit", () => {
  const runSuffix = Date.now().toString(36);

  afterAll(async () => {
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("runs the full SSO flow: authorize URL (PKCE), callback exchange, account creation, tokens", async () => {
    const email = `sso-user-${runSuffix}@example.com`;
    const userinfo = {
      sub: "provider-sub-1",
      email,
      email_verified: true,
      name: "SSO User",
    };

    // 1. SPA asks for the authorize URL (JSON mode).
    vi.stubGlobal("fetch", ssoFetchStub(userinfo));
    const authorize = await request(app)
      .get("/api/auth/oidc/authorize?format=json")
      .expect(200);
    expect(authorize.body.authorizeUrl).toContain(
      "https://accounts.example.com/authorize"
    );
    expect(authorize.body.authorizeUrl).toContain("response_type=code");
    expect(authorize.body.authorizeUrl).toContain("code_challenge_method=S256");
    expect(authorize.body.authorizeUrl).toContain("client_id=test-client");

    const state = new URL(authorize.body.authorizeUrl).searchParams.get(
      "state"
    )!;
    expect(state).toMatch(/^[0-9a-f]{48}$/);

    // 2. Provider redirects back with code+state → SPA posts them to the API.
    const callback = await request(app)
      .post("/api/auth/oidc/callback")
      .send({ code: "provider-code-1", state })
      .expect(200);
    expect(callback.body.user.email).toBe(email);
    expect(callback.body.accessToken).toMatch(/^ey/);
    expect(callback.body.refreshToken).toMatch(/^agl_rt_/);

    // 3. Account was created SSO-only: provider-verified email, unusable password.
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.emailVerified).toBe(true);

    // 4. State is single-use — replaying it fails.
    await request(app)
      .post("/api/auth/oidc/callback")
      .send({ code: "provider-code-2", state })
      .expect(400);

    // 5. Same SSO identity logs in again → linked to the SAME account.
    const authorize2 = await request(app)
      .get("/api/auth/oidc/authorize?format=json")
      .expect(200);
    const state2 = new URL(authorize2.body.authorizeUrl).searchParams.get(
      "state"
    )!;
    const login2 = await request(app)
      .post("/api/auth/oidc/callback")
      .send({ code: "provider-code-3", state: state2 })
      .expect(200);
    expect(login2.body.user.id).toBe(user.id);
    expect(login2.body.isNewUser).toBe(false);

    // 6. SSO login is audited.
    const auditEntry = await prisma.auditLog.findFirst({
      where: { action: "OIDC_LOGIN", actor: email },
      orderBy: { sequence: "desc" },
    });
    expect(auditEntry).not.toBeNull();

    // cleanup
    await prisma.refreshSession.deleteMany({ where: { userId: user.id } });
    await prisma.auditLog.deleteMany({ where: { actor: email } });
    await prisma.organization.deleteMany({
      where: { members: { some: { user: { email } } } },
    });
    await prisma.user.delete({ where: { id: user.id } });
  });

  it.each([false, undefined])("rejects an unverified or missing provider email claim (%s)", async (claim) => {
    const email = `sso-unverified-${runSuffix}@example.com`;
    vi.stubGlobal(
      "fetch",
      ssoFetchStub({
        sub: "provider-sub-2",
        email,
        email_verified: claim,
        name: "Unverified SSO",
      })
    );
    const authorize = await request(app)
      .get("/api/auth/oidc/authorize?format=json")
      .expect(200);
    const state = new URL(authorize.body.authorizeUrl).searchParams.get(
      "state"
    )!;
    const callback = await request(app)
      .post("/api/auth/oidc/callback")
      .send({ code: "provider-code-x", state })
      .expect(403);
    expect(callback.body.error).toBe("OIDC_EMAIL_NOT_VERIFIED");
    expect(
      await prisma.user.findUnique({ where: { email } })
    ).toBeNull();
  });
});
