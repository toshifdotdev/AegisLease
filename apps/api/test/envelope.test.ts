import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  generateMasterKekHex,
  rotateEnvelopeKek,
} from "../src/modules/crypto/envelope";

function flipBase64Byte(b64: string): string {
  const buf = Buffer.from(b64, "base64");
  const lastIndex = buf.length - 1;
  buf[lastIndex] = (buf[lastIndex] ?? 0) ^ 0xff;
  return buf.toString("base64");
}

describe("AES-256-GCM Envelope Encryption Engine", () => {
  it("encrypts and decrypts secrets including multiline .env payloads and unicode", () => {
    const kek = generateMasterKekHex();
    const secret =
      "DATABASE_URL=postgres://user:p@ss#123@db:5432/app\nOPENAI_API_KEY=sk-test-🔥";

    const envelope = encryptSecret(secret, kek, 1);
    const decrypted = decryptSecret(envelope, kek);

    expect(envelope.kekVersion).toBe(1);
    expect(envelope.ciphertext).not.toContain("OPENAI_API_KEY");
    expect(decrypted).toBe(secret);
  });

  it("generates unique DEKs and IVs on every encryption of identical plaintext", () => {
    const kek = generateMasterKekHex();
    const secret = "super-secret-token";

    const first = encryptSecret(secret, kek);
    const second = encryptSecret(secret, kek);

    expect(first.iv).not.toBe(second.iv);
    expect(first.dekIv).not.toBe(second.dekIv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(first.encryptedDek).not.toBe(second.encryptedDek);
    expect(decryptSecret(first, kek)).toBe(secret);
    expect(decryptSecret(second, kek)).toBe(secret);
  });

  it("rejects decryption when ciphertext, authTag, encryptedDek, or dekAuthTag are tampered", () => {
    const kek = generateMasterKekHex();
    const envelope = encryptSecret("sensitive-api-key-999", kek);

    expect(() =>
      decryptSecret(
        { ...envelope, ciphertext: flipBase64Byte(envelope.ciphertext) },
        kek
      )
    ).toThrow();

    expect(() =>
      decryptSecret(
        { ...envelope, authTag: flipBase64Byte(envelope.authTag) },
        kek
      )
    ).toThrow();

    expect(() =>
      decryptSecret(
        { ...envelope, encryptedDek: flipBase64Byte(envelope.encryptedDek) },
        kek
      )
    ).toThrow();

    expect(() =>
      decryptSecret(
        { ...envelope, dekAuthTag: flipBase64Byte(envelope.dekAuthTag) },
        kek
      )
    ).toThrow();
  });

  it("rejects decryption with a wrong Master KEK or malformed KEK", () => {
    const kek1 = generateMasterKekHex();
    const kek2 = generateMasterKekHex();
    const envelope = encryptSecret("jwt-signing-secret", kek1);

    expect(() => decryptSecret(envelope, kek2)).toThrow();
    expect(() => encryptSecret("test", "not-a-valid-hex-key")).toThrow(
      /Invalid Master KEK/
    );
  });

  it("rotates the Master KEK without re-encrypting ciphertext or payload IV", () => {
    const oldKek = generateMasterKekHex();
    const newKek = generateMasterKekHex();
    const secret = "STRIPE_SECRET_KEY=sk_live_abc123";

    const v1 = encryptSecret(secret, oldKek, 1);
    const v2 = rotateEnvelopeKek(v1, oldKek, newKek, 2);

    // Ciphertext, payload IV, and payload authTag remain untouched
    expect(v2.ciphertext).toBe(v1.ciphertext);
    expect(v2.iv).toBe(v1.iv);
    expect(v2.authTag).toBe(v1.authTag);

    // Wrapped DEK and metadata updated to KEK v2
    expect(v2.kekVersion).toBe(2);
    expect(v2.encryptedDek).not.toBe(v1.encryptedDek);
    expect(v2.dekIv).not.toBe(v1.dekIv);

    // Old KEK can no longer decrypt v2; new KEK decrypts cleanly
    expect(() => decryptSecret(v2, oldKek)).toThrow();
    expect(decryptSecret(v2, newKek)).toBe(secret);
  });
});
