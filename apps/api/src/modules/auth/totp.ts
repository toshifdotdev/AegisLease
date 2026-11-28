import crypto from "node:crypto";

/**
 * Minimal RFC 6238 TOTP implementation (SHA-1, 6 digits, 30-second period —
 * the default profile accepted by Google Authenticator, 1Password, Authy, and
 * Aegis) plus RFC 4648 base32 helpers. Implemented with node:crypto so the
 * two-factor feature adds zero third-party dependencies.
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(encoded: string): Buffer {
  const clean = encoded.replace(/=+$/, "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const char of clean) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/**
 * Computes the TOTP for a given unix time (ms). RFC 6238: HMAC-SHA-1 over the
 * 8-byte big-endian counter, dynamic truncation, modulo 10^6.
 */
export function totpCodeAt(secretBase32: string, unixTimeMs = Date.now()): string {
  const counter = Math.floor(unixTimeMs / 1000 / 30);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));

  const hmac = crypto.createHmac("sha1", base32Decode(secretBase32))
    .update(counterBuffer)
    .digest();

  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);

  return String(binary % 1_000_000).padStart(6, "0");
}

/**
 * Verifies a code against the current window plus `windowSteps` on each side,
 * tolerating small clock drift between the server and the authenticator app.
 */
export function verifyTotpCode(
  secretBase32: string,
  code: string,
  windowSteps = 1
): boolean {
  const normalized = code.trim();
  if (!/^\d{6}$/.test(normalized)) {
    return false;
  }
  const nowMs = Date.now();
  for (let step = -windowSteps; step <= windowSteps; step++) {
    if (totpCodeAt(secretBase32, nowMs + step * 30_000) === normalized) {
      return true;
    }
  }
  return false;
}

export function buildOtpauthUrl(email: string, secretBase32: string): string {
  const label = encodeURIComponent(`AegisLease:${email}`);
  return (
    `otpauth://totp/${label}` +
    `?secret=${secretBase32}` +
    `&issuer=AegisLease` +
    `&algorithm=SHA1&digits=6&period=30`
  );
}
