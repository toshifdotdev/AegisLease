import { expect, it, vi } from "vitest";
import { hashPassword, sha256Hex } from "../src/modules/auth/crypto-auth";
import { loginUser, verifyEmailToken } from "../src/modules/auth/auth.service";

const dependencies = vi.hoisted(() => ({
  findUser: vi.fn(), updateUser: vi.fn(), sendEmail: vi.fn(),
  get: vi.fn(), set: vi.fn(), del: vi.fn(), incr: vi.fn(), expire: vi.fn(),
}));
vi.mock("../src/config/prisma", () => ({
  prisma: { user: { findUnique: dependencies.findUser, update: dependencies.updateUser } },
}));
vi.mock("../src/config/redis", () => ({ redis: dependencies }));
vi.mock("../src/modules/email/email.service", () => ({ sendEmailVerificationEmail: dependencies.sendEmail }));
vi.mock("../src/modules/audit/audit.service", () => ({ recordAuditEvent: vi.fn() }));

it("lets a migrated owner verify their mailbox from a signed-out login", async () => {
  const password = "SyntheticUpgrade123!";
  const email = "older-owner@example.test";
  const user = { id: "older-owner", name: "Older owner", email, emailVerified: false,
    deactivatedAt: null, passwordHash: await hashPassword(password) };
  dependencies.findUser.mockResolvedValue(user);
  dependencies.get.mockResolvedValue(null);
  await expect(loginUser({ email, password: "Wrong password" })).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
  expect(dependencies.sendEmail).not.toHaveBeenCalled();
  dependencies.set.mockResolvedValueOnce("OK").mockResolvedValueOnce("OK").mockResolvedValueOnce(null);
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(loginUser({ email, password })).rejects.toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
  }
  expect(dependencies.set).toHaveBeenCalledWith("aegis:login-verification:" + user.id, "1", "EX", 300, "NX");
  expect(dependencies.sendEmail).toHaveBeenCalledTimes(1);
  const [recipient, , link] = dependencies.sendEmail.mock.calls[0]!;
  expect(recipient).toBe(email);
  const token = new URL(link).searchParams.get("token")!;
  const key = "aegis:verify-email:" + sha256Hex(token);
  expect(dependencies.set).toHaveBeenCalledWith(key, user.id, "EX", 86400);
  expect(dependencies.updateUser).not.toHaveBeenCalled();
  dependencies.get.mockImplementation(async input => input === key ? user.id : null);
  await expect(verifyEmailToken(token)).resolves.toEqual({ verified: true });
  expect(dependencies.updateUser).toHaveBeenCalledWith({ where: { id: user.id }, data: { emailVerified: true } });
  expect(dependencies.del).toHaveBeenCalledWith(key);
});
