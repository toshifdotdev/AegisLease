import crypto from "node:crypto";
import { SecretEnvelopeSchema } from "@aegislease/shared";

export type SecretEnvelope = import("@aegislease/shared").SecretEnvelope;

const ALGORITHM = "aes-256-gcm";
const KEY_BYTE_LENGTH = 32;
const IV_BYTE_LENGTH = 12;
const AUTH_TAG_BYTE_LENGTH = 16;
const HEX_KEY_REGEX = /^[0-9a-fA-F]{64}$/;

/**
 * Generates a cryptographically secure 256-bit Master KEK encoded as 64 hex chars.
 */
export function generateMasterKekHex(): string {
  return crypto.randomBytes(KEY_BYTE_LENGTH).toString("hex");
}

function parseMasterKek(masterKekHex: string): Buffer {
  if (!HEX_KEY_REGEX.test(masterKekHex)) {
    throw new Error(
      "Invalid Master KEK: expected a 64-character hexadecimal string (256-bit key)"
    );
  }
  return Buffer.from(masterKekHex, "hex");
}

function wrapDek(
  dek: Buffer,
  kek: Buffer
): { encryptedDek: string; dekIv: string; dekAuthTag: string } {
  const dekIv = crypto.randomBytes(IV_BYTE_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, kek, dekIv, {
    authTagLength: AUTH_TAG_BYTE_LENGTH,
  });
  const encrypted = Buffer.concat([cipher.update(dek), cipher.final()]);
  const dekAuthTag = cipher.getAuthTag();

  return {
    encryptedDek: encrypted.toString("base64"),
    dekIv: dekIv.toString("base64"),
    dekAuthTag: dekAuthTag.toString("base64"),
  };
}

function unwrapDek(envelope: SecretEnvelope, kek: Buffer): Buffer {
  const dekIv = Buffer.from(envelope.dekIv, "base64");
  const dekAuthTag = Buffer.from(envelope.dekAuthTag, "base64");
  const encryptedDek = Buffer.from(envelope.encryptedDek, "base64");

  if (dekIv.length !== IV_BYTE_LENGTH) {
    throw new Error("Envelope decryption failed: invalid DEK IV length");
  }
  if (dekAuthTag.length !== AUTH_TAG_BYTE_LENGTH) {
    throw new Error("Envelope decryption failed: invalid DEK auth tag length");
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, kek, dekIv, {
    authTagLength: AUTH_TAG_BYTE_LENGTH,
  });
  decipher.setAuthTag(dekAuthTag);

  return Buffer.concat([decipher.update(encryptedDek), decipher.final()]);
}

/**
 * Encrypts plaintext using two-layer AES-256-GCM envelope encryption:
 * 1) Generates a unique 256-bit DEK to encrypt the plaintext.
 * 2) Wraps that DEK using the given KEK (deployment Master KEK or the
 *    organization's own per-tenant KEK).
 * 3) Zeroes both in-memory key buffers before returning.
 */
export function encryptSecret(
  plaintext: string,
  masterKekHex: string,
  kekVersion = 1,
  keyType: "org" | "deployment" = "deployment"
): SecretEnvelope {
  if (!Number.isInteger(kekVersion) || kekVersion <= 0) {
    throw new Error("Invalid kekVersion: expected a positive integer");
  }

  const kek = parseMasterKek(masterKekHex);
  const dek = crypto.randomBytes(KEY_BYTE_LENGTH);

  try {
    const iv = crypto.randomBytes(IV_BYTE_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, dek, iv, {
      authTagLength: AUTH_TAG_BYTE_LENGTH,
    });
    const encrypted = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    const wrapped = wrapDek(dek, kek);

    return {
      ciphertext: encrypted.toString("base64"),
      iv: iv.toString("base64"),
      authTag: authTag.toString("base64"),
      encryptedDek: wrapped.encryptedDek,
      dekIv: wrapped.dekIv,
      dekAuthTag: wrapped.dekAuthTag,
      kekVersion,
      keyType,
    };
  } finally {
    dek.fill(0);
    kek.fill(0);
  }
}

/**
 * Unwraps the per-secret DEK with the Master KEK, verifies authentication tags,
 * and decrypts the ciphertext back to UTF-8 plaintext.
 */
export function decryptSecret(
  envelope: SecretEnvelope,
  masterKekHex: string
): string {
  const parsed = SecretEnvelopeSchema.parse(envelope);
  const kek = parseMasterKek(masterKekHex);
  let dek: Buffer | null = null;

  try {
    dek = unwrapDek(parsed, kek);

    const iv = Buffer.from(parsed.iv, "base64");
    const authTag = Buffer.from(parsed.authTag, "base64");
    const ciphertext = Buffer.from(parsed.ciphertext, "base64");

    if (iv.length !== IV_BYTE_LENGTH) {
      throw new Error("Envelope decryption failed: invalid payload IV length");
    }
    if (authTag.length !== AUTH_TAG_BYTE_LENGTH) {
      throw new Error("Envelope decryption failed: invalid auth tag length");
    }

    const decipher = crypto.createDecipheriv(ALGORITHM, dek, iv, {
      authTagLength: AUTH_TAG_BYTE_LENGTH,
    });
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return plaintext.toString("utf8");
  } finally {
    if (dek) {
      dek.fill(0);
    }
    kek.fill(0);
  }
}

/**
 * Rotates the wrapping Master KEK for an existing SecretEnvelope without
 * decrypting or modifying the encrypted secret ciphertext.
 */
export function rotateEnvelopeKek(
  envelope: SecretEnvelope,
  oldKekHex: string,
  newKekHex: string,
  newKekVersion: number
): SecretEnvelope {
  if (!Number.isInteger(newKekVersion) || newKekVersion <= 0) {
    throw new Error("Invalid newKekVersion: expected a positive integer");
  }

  const parsed = SecretEnvelopeSchema.parse(envelope);
  const oldKek = parseMasterKek(oldKekHex);
  const newKek = parseMasterKek(newKekHex);
  let dek: Buffer | null = null;

  try {
    dek = unwrapDek(parsed, oldKek);
    const rewrapped = wrapDek(dek, newKek);

    return {
      ciphertext: parsed.ciphertext,
      iv: parsed.iv,
      authTag: parsed.authTag,
      encryptedDek: rewrapped.encryptedDek,
      dekIv: rewrapped.dekIv,
      dekAuthTag: rewrapped.dekAuthTag,
      kekVersion: newKekVersion,
      keyType: parsed.keyType,
    };
  } finally {
    if (dek) {
      dek.fill(0);
    }
    oldKek.fill(0);
    newKek.fill(0);
  }
}
