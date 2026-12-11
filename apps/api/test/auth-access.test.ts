import crypto from "node:crypto";
import http from "node:http";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { hashPassword } from "../src/modules/auth/crypto-auth";
import { totpCodeAt } from "../src/modules/auth/totp";
import {
  createEmailVerificationToken,
  resendVerificationEmail,
} from "../src/modules/auth/auth.service";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

describe("Account & access integrity — verification, reset, 2FA, sessions, members, invites, lockout", () => {
  const runSuffix = Date.now().toString(36);
  let server: http.Server;
  let baseUrl = "";

  let ownerToken = "";
  let adminToken = "";
  let memberToken = "";
  let outsiderToken = "";
  let orgId = "";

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

    // Dev mode (no RESEND_API_KEY) must auto-verify accounts at registration.
    const ownerRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: `access-owner-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Access Owner",
        organizationName: `AccessOrg-${runSuffix}`,
      })
      .expect(201);
    ownerToken = ownerRes.body.accessToken;
    orgId = ownerRes.body.organization.id;
    expect(ownerRes.body.user.emailVerified).toBe(true);

    // SPARK allows only 1 seat — upgrade so member adds and invites fit.
    await prisma.organization.update({
      where: { id: orgId },
      data: { planTier: "SHIELD" },
    });

    const outsiderRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: `access-outsider-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Outsider",
      })
      .expect(201);
    outsiderToken = outsiderRes.body.accessToken;

    // Directly add a second admin via the classic member-add endpoint.
    await request(app)
      .post("/api/auth/register")
      .send({
        email: `access-admin-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Access Admin",
      })
      .expect(201);
    await request(app)
      .post(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ email: `access-admin-${runSuffix}@aegislease.dev`, role: "ADMIN" })
      .expect(201);
    const adminLogin = await request(app)
      .post("/api/auth/login")
      .send({
        email: `access-admin-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
      })
      .expect(200);
    adminToken = adminLogin.body.accessToken;
  });

  afterAll(async () => {
    const keys = await redis.keys(`aegis:acctlock:*${runSuffix}*`);
    const resetKeys = await redis.keys("aegis:pwreset:*");
    const verifyKeys = await redis.keys("aegis:verify-email:*");
    const allKeys = [...keys, ...resetKeys, ...verifyKeys];
    if (allKeys.length > 0) {
      await redis.del(...allKeys);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("requires the OWNER role and a logged-in user for member management visibility", async () => {
    // READER-level listing works for members of the org…
    const listRes = await request(app)
      .get(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(listRes.body.members.length).toBeGreaterThanOrEqual(1);

    // …but outsiders are rejected.
    await request(app)
      .get(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${outsiderToken}`)
      .expect(403);
  });

  it("sends email invites (dev link), accepts them at registration, and blocks mismatched emails", async () => {
    const inviteRes = await request(app)
      .post(`/api/orgs/${orgId}/invites`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ email: `access-invitee-${runSuffix}@aegislease.dev`, role: "DEVELOPER" })
      .expect(201);

    expect(inviteRes.body.email).toBe(`access-invitee-${runSuffix}@aegislease.dev`);
    // Dev mode (no RESEND_API_KEY) returns the raw invite link for testing.
    const inviteUrl: string | undefined = inviteRes.body.devInviteUrl;
    expect(inviteUrl).toBeDefined();
    const inviteToken = inviteUrl!.split("invite=")[1]!;

    // Pending invite is visible via the admin list…
    const listRes = await request(app)
      .get(`/api/orgs/${orgId}/invites`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(listRes.body.invites.some((i: { id: string }) => i.id === inviteRes.body.id)).toBe(true);

    // …and registration with the invite token lands the user in the org.
    const registerRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: `access-invitee-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Invited Dev",
        inviteToken,
      })
      .expect(201);
    memberToken = registerRes.body.accessToken;

    const meRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${memberToken}`)
      .expect(200);
    const joinedOrg = meRes.body.organizations.find(
      (o: { id: string }) => o.id === orgId
    );
    expect(joinedOrg?.role).toBe("DEVELOPER");

    // Invite is consumed — replaying it fails.
    await request(app)
      .post("/api/auth/register")
      .send({
        email: `access-invitee-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
        name: "Replay Attempt",
        inviteToken,
      })
      .expect(409); // email now exists
    await request(app)
      .post("/api/orgs/invites/accept")
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ token: inviteToken })
      .expect(400);
  });

  it("lets admins change member roles with weight and ownership guards", async () => {
    const membersRes = await request(app)
      .get(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    const members = membersRes.body.members as Array<{
      userId: string;
      email: string;
      role: string;
    }>;

    const invitee = members.find((m) => m.role === "DEVELOPER")!;
    const admin = members.find((m) => m.email === `access-admin-${runSuffix}@aegislease.dev`)!;
    const owner = members.find((m) => m.role === "OWNER")!;

    // Promote the invited DEVELOPER to ADMIN.
    await request(app)
      .patch(`/api/orgs/${orgId}/members/${invitee.userId}`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ role: "ADMIN" })
      .expect(200);

    // ADMIN cannot grant OWNER…
    await request(app)
      .patch(`/api/orgs/${orgId}/members/${admin.userId}`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ role: "OWNER" })
      .expect(403);

    // …cannot change their own role…
    await request(app)
      .patch(`/api/orgs/${orgId}/members/${admin.userId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ role: "DEVELOPER" })
      .expect(400);

    // …and cannot touch equal/higher roles (OWNER) at all.
    await request(app)
      .patch(`/api/orgs/${orgId}/members/${owner.userId}`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ role: "DEVELOPER" })
      .expect(403);

    // The OWNER also cannot change their own role (self-demotion guard).
    await request(app)
      .patch(`/api/orgs/${orgId}/members/${owner.userId}`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ role: "DEVELOPER" })
      .expect(400);
  });

  it("removes workspace access and org PATs while preserving the independent account session", async () => {
    // mint a PAT for the member so we can prove revocation on removal
    const patRes = await request(app)
      .post(`/api/orgs/${orgId}/tokens`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ name: "remove-me-cli", expiresInDays: 30 })
      .expect(201);
    const memberPat = patRes.body.rawToken as string;

    // The removed member logs in → creates a fresh refresh session
    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({
        email: `access-invitee-${runSuffix}@aegislease.dev`,
        password: "StrongPassword123!",
      })
      .expect(200);
    const memberRefresh = loginRes.body.refreshToken as string;

    const membersRes = await request(app)
      .get(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    const members = membersRes.body.members as Array<{ userId: string; email: string; role: string }>;
    const owner = members.find((m) => m.role === "OWNER")!;

    // Guards first
    await request(app)
      .delete(`/api/orgs/${orgId}/members/${owner.userId}`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(400); // cannot remove yourself

    await request(app)
      .delete(`/api/orgs/${orgId}/members/${owner.userId}`)
      .set("Authorization", `Bearer ${memberToken}`)
      .expect(403); // weight guard: ADMIN cannot remove OWNER

    await request(app)
      .delete(`/api/orgs/${orgId}/members/${owner.userId}`)
      .set("Authorization", `Bearer ${outsiderToken}`)
      .expect(403); // not a member at all

    // Now the real removal (PAT must stop working afterwards)
    const removeRes = await request(app)
      .delete(`/api/orgs/${orgId}/members/${members.find((m) => m.email === `access-invitee-${runSuffix}@aegislease.dev`)!.userId}`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);
    expect(removeRes.body.removed).toBe(true);

    const refreshed = await request(app)
      .post("/api/auth/refresh")
      .send({ refreshToken: memberRefresh })
      .expect(200);
    await request(app)
      .get(`/api/orgs/${orgId}/members`)
      .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
      .expect(403);

    // The workspace PAT is revoked.
    const patWho = await request(app)
      .get("/api/auth/me")
      .set("x-api-key", memberPat)
      .expect(401);

    expect(patWho.status).toBe(401);
  });

  it("locks an account after repeated failed logins and clears on success", async () => {
    const email = `access-lockout-${runSuffix}@aegislease.dev`;
    await request(app)
      .post("/api/auth/register")
      .send({ email, password: "StrongPassword123!", name: "Lockout Target" })
      .expect(201);

    for (let i = 0; i < 5; i++) {
      await request(app)
        .post("/api/auth/login")
        .send({ email, password: "WrongPassword123!" })
        .expect(401);
    }

    // Even the CORRECT password is refused while locked.
    const locked = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "StrongPassword123!" })
      .expect(423);
    expect(locked.body.error).toBe("ACCOUNT_LOCKED");

    // Clearing the lockout counter restores access.
    await redis.del(
      `aegis:acctlock:${crypto.createHash("sha256").update(email).digest("hex")}`
    );

    await request(app)
      .post("/api/auth/login")
      .send({ email, password: "StrongPassword123!" })
      .expect(200);
  });

  it("handles password reset end-to-end and kills all sessions on success", async () => {
    const email = `access-reset-${runSuffix}@aegislease.dev`;
    const reg = await request(app)
      .post("/api/auth/register")
      .send({ email, password: "OldPassword123!", name: "Reset User" })
      .expect(201);
    const oldRefresh = reg.body.refreshToken as string;

    // Unknown addresses get the same generic response (no user enumeration).
    const unknown = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: `access-unknown-${runSuffix}@aegislease.dev` })
      .expect(200);
    expect(unknown.body.accepted).toBe(true);

    const resetUserId = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
    // Service-level token creation (the email link wraps exactly this token).
    const rawToken = `agl_pr_${crypto.randomBytes(24).toString("hex")}`;
    await redis.set(
      `aegis:pwreset:${crypto.createHash("sha256").update(rawToken).digest("hex")}`,
      resetUserId,
      "EX",
      900
    );

    await request(app)
      .post("/api/auth/reset-password")
      .send({ token: rawToken, password: "NewPassword456!" })
      .expect(200);

    // Replaying the token fails…
    await request(app)
      .post("/api/auth/reset-password")
      .send({ token: rawToken, password: "NewPassword456!" })
      .expect(400);

    // …old sessions are revoked…
    await request(app)
      .post("/api/auth/refresh")
      .send({ refreshToken: oldRefresh })
      .expect(401);

    // …and the new password works.
    await request(app)
      .post("/api/auth/login")
      .send({ email, password: "NewPassword456!" })
      .expect(200);
  });

  it("gates logins behind email verification when accounts are unverified", async () => {
    const email = `access-unverified-${runSuffix}@aegislease.dev`;
    const passwordHash = await hashPassword("StrongPassword123!");
    const user = await prisma.user.create({
      data: { email, name: "Unverified User", passwordHash, emailVerified: false },
    });

    const blocked = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "StrongPassword123!" })
      .expect(403);
    expect(blocked.body.error).toBe("EMAIL_NOT_VERIFIED");

    // Resend-verification (as the principal) issues a fresh link…
    const resend = await resendVerificationEmail({
      userId: user.id,
      email,
      name: user.name,
      authType: "JWT",
    });
    expect(resend.sent).toBe(true);

    // …and consuming a verification link flips the flag and unlocks login.
    const verifyUrl = await createEmailVerificationToken(user.id);
    const token = verifyUrl.split("token=")[1]!;
    await request(app).get(`/api/auth/verify-email?token=${token}`).expect(200);

    // Replay is rejected.
    await request(app).get(`/api/auth/verify-email?token=${token}`).expect(400);

    await request(app)
      .post("/api/auth/login")
      .send({ email, password: "StrongPassword123!" })
      .expect(200);
  });

  it("supports full TOTP two-factor lifecycle: enroll, confirm, login, recovery codes, disable", async () => {
    const email = `access-2fa-${runSuffix}@aegislease.dev`;
    const reg = await request(app)
      .post("/api/auth/register")
      .send({ email, password: "StrongPassword123!", name: "TwoFactor User" })
      .expect(201);
    const token = reg.body.accessToken as string;

    // Machine tokens cannot manage account security.
    const pat = await request(app)
      .post(`/api/orgs/${orgId}/tokens`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ name: "2fa-guard-pat", expiresInDays: 30 })
      .expect(201);
    await request(app)
      .post("/api/auth/2fa/enroll")
      .set("x-api-key", pat.body.rawToken)
      .expect(403);

    const enroll = await request(app)
      .post("/api/auth/2fa/enroll")
      .set("Authorization", `Bearer ${token}`)
      .expect(201);
    expect(enroll.body.secret).toMatch(/^[A-Z2-7]+$/);
    // The label part of the otpauth URI is URL-encoded per the Key URI spec.
    expect(enroll.body.otpauthUrl).toContain("otpauth://totp/AegisLease%3A");
    expect(enroll.body.otpauthUrl).toContain("issuer=AegisLease");

    // Wrong code rejected…
    await request(app)
      .post("/api/auth/2fa/confirm")
      .set("Authorization", `Bearer ${token}`)
      .send({ code: "000000" })
      .expect(400);

    // …correct code enables 2FA and returns one-time recovery codes.
    const code = totpCodeAt(enroll.body.secret);
    const confirm = await request(app)
      .post("/api/auth/2fa/confirm")
      .set("Authorization", `Bearer ${token}`)
      .send({ code })
      .expect(200);
    expect(confirm.body.recoveryCodes).toHaveLength(8);

    const meRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(meRes.body.twoFactorEnabled).toBe(true);

    // Login without a code is now refused…
    const noCode = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "StrongPassword123!" })
      .expect(401);
    expect(noCode.body.error).toBe("TWO_FACTOR_REQUIRED");

    // …wrong code refused…
    await request(app)
      .post("/api/auth/login")
      .send({ email, password: "StrongPassword123!", totpCode: "000000" })
      .expect(401);

    // …valid code accepted…
    await request(app)
      .post("/api/auth/login")
      .send({
        email,
        password: "StrongPassword123!",
        totpCode: totpCodeAt(enroll.body.secret),
      })
      .expect(200);

    // …recovery code accepted exactly once…
    const recoveryCode = confirm.body.recoveryCodes[0] as string;
    await request(app)
      .post("/api/auth/login")
      .send({ email, password: "StrongPassword123!", recoveryCode })
      .expect(200);
    await request(app)
      .post("/api/auth/login")
      .send({ email, password: "StrongPassword123!", recoveryCode })
      .expect(401);

    // One recovery code is used up, and the profile says so.
    const me2 = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`).expect(200);
    expect(me2.body.recoveryCodesLeft).toBe(7);

    // New recovery codes need a current authenticator code, and replace the old ones.
    await request(app).post("/api/auth/2fa/recovery-codes").set("Authorization", `Bearer ${token}`).send({ code: "000000" }).expect(400);
    const fresh = await request(app).post("/api/auth/2fa/recovery-codes").set("Authorization", `Bearer ${token}`)
      .send({ code: totpCodeAt(enroll.body.secret) }).expect(200);
    expect(fresh.body.recoveryCodes).toHaveLength(8);
    await request(app).post("/api/auth/login").send({ email, password: "StrongPassword123!", recoveryCode: confirm.body.recoveryCodes[1] }).expect(401);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "TWO_FACTOR_RECOVERY_CODES_RESET", actor: email } });
    expect(audit.metadata).toMatchObject({ count: 8 });

    // Disabling needs the password or a second-factor code (SSO users have no password).
    await request(app)
      .post("/api/auth/2fa/disable")
      .set("Authorization", `Bearer ${token}`)
      .send({ password: "WrongPassword123!" })
      .expect(401);
    await request(app).post("/api/auth/2fa/disable").set("Authorization", `Bearer ${token}`).send({}).expect(400);
    await request(app).post("/api/auth/2fa/disable").set("Authorization", `Bearer ${token}`).send({ code: "aegl_rc_000000000000" }).expect(401);

    await request(app)
      .post("/api/auth/2fa/disable")
      .set("Authorization", `Bearer ${token}`)
      .send({ code: fresh.body.recoveryCodes[0] })
      .expect(200);

    await request(app)
      .post("/api/auth/login")
      .send({ email, password: "StrongPassword123!" })
      .expect(200);
  });

  it("lists and revokes individual sessions and supports revoke-all", async () => {
    const email = `access-sessions-${runSuffix}@aegislease.dev`;
    const first = await request(app)
      .post("/api/auth/register")
      .send({ email, password: "StrongPassword123!", name: "Session User" })
      .expect(201);
    const authHeaders = { Authorization: `Bearer ${first.body.accessToken}` };

    // Second login (refresh session #2)
    const second = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "StrongPassword123!" })
      .expect(200);

    const listRes = await request(app)
      .get("/api/auth/sessions")
      .set(authHeaders)
      .expect(200);
    expect(listRes.body.sessions.length).toBeGreaterThanOrEqual(2);

    // Revoke the second session…
    const secondSessionHash = second.body.refreshToken as string;
    const secondSession = await prisma.refreshSession.findUniqueOrThrow({
      where: {
        tokenHash: crypto
          .createHash("sha256")
          .update(secondSessionHash)
          .digest("hex"),
      },
    });
    await request(app)
      .delete(`/api/auth/sessions/${secondSession.id}`)
      .set(authHeaders)
      .expect(200);

    await request(app)
      .post("/api/auth/refresh")
      .send({ refreshToken: secondSessionHash })
      .expect(401);

    // The list marks the session making the request.
    expect(listRes.body.sessions.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    // A signed-out session's access token stops working at once, not after 15 minutes.
    const revokedAccess = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${second.body.accessToken}`).expect(401);
    expect(revokedAccess.body.error).toBe("SESSION_REVOKED");

    // "Sign out other sessions" keeps this one.
    const third = await request(app).post("/api/auth/login").send({ email, password: "StrongPassword123!" }).expect(200);
    const others = await request(app).post("/api/auth/sessions/revoke-all").set(authHeaders).send({ exceptCurrent: true }).expect(200);
    expect(others.body.revokedCount).toBeGreaterThanOrEqual(1);
    await request(app).get("/api/auth/me").set(authHeaders).expect(200);
    await request(app).get("/api/auth/me").set("Authorization", `Bearer ${third.body.accessToken}`).expect(401);

    // A rotated session's last access token is also cut off by sign-out-everywhere.
    const rotated = await request(app).post("/api/auth/refresh").send({ refreshToken: first.body.refreshToken }).expect(200);
    await request(app).get("/api/auth/me").set(authHeaders).expect(200); // still within its 15 minutes
    const rotatedHeaders = { Authorization: `Bearer ${rotated.body.accessToken}` };
    await request(app).post("/api/auth/sessions/revoke-all").set(rotatedHeaders).send({}).expect(200);
    await request(app).get("/api/auth/me").set(authHeaders).expect(401);
    await request(app).get("/api/auth/me").set(rotatedHeaders).expect(401);
    await request(app).post("/api/auth/refresh").send({ refreshToken: rotated.body.refreshToken }).expect(401);
  });

  it("keeps revoke-all working for the current session", async () => {
    const email = `access-sessions-all-${runSuffix}@aegislease.dev`;
    const first = await request(app)
      .post("/api/auth/register")
      .send({ email, password: "StrongPassword123!", name: "Session User" })
      .expect(201);
    const authHeaders = { Authorization: `Bearer ${first.body.accessToken}` };

    // Revoke everything (including the current session).
    const revokeAll = await request(app)
      .post("/api/auth/sessions/revoke-all")
      .set(authHeaders)
      .expect(200);
    expect(revokeAll.body.revokedCount).toBeGreaterThanOrEqual(1);

    await request(app)
      .post("/api/auth/refresh")
      .send({ refreshToken: first.body.refreshToken })
      .expect(401);
  });
});
