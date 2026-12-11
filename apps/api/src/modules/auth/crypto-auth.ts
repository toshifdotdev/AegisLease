import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "../../config/env";
import { HttpError } from "../../utils/http-error";

const SCRYPT_KEYLEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `${salt}:${derivedKey.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;

  const expectedBuf = Buffer.from(keyHex, "hex");
  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, expectedBuf.length, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });

  if (derivedKey.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derivedKey, expectedBuf);
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function generateRefreshToken(): { rawToken: string; tokenHash: string } {
  const rawToken = `agl_rt_${crypto.randomBytes(32).toString("hex")}`;
  return { rawToken, tokenHash: sha256Hex(rawToken) };
}

export function generateCliApiToken(): {
  rawToken: string;
  tokenPrefix: string;
  tokenHash: string;
} {
  const rawToken = `agl_pat_${crypto.randomBytes(24).toString("hex")}`;
  return {
    rawToken,
    tokenPrefix: rawToken.slice(0, 16),
    tokenHash: sha256Hex(rawToken),
  };
}

export function generateServiceToken(): {
  rawToken: string;
  tokenPrefix: string;
  tokenHash: string;
} {
  const rawToken = `agl_st_${crypto.randomBytes(24).toString("hex")}`;
  return {
    rawToken,
    tokenPrefix: rawToken.slice(0, 15),
    tokenHash: sha256Hex(rawToken),
  };
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  name: string;
  /** The refresh session this token came from, so revoking it takes effect at once. */
  sid?: string;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: "15m",
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ["HS256"],
    }) as jwt.JwtPayload;

    if (
      typeof decoded.sub !== "string" ||
      typeof decoded.email !== "string" ||
      typeof decoded.name !== "string"
    ) {
      throw new HttpError(401, "Invalid access token payload", "UNAUTHORIZED");
    }

    return {
      sub: decoded.sub,
      email: decoded.email,
      name: decoded.name,
      ...(typeof decoded.sid === "string" && { sid: decoded.sid }),
    };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(401, "Invalid or expired access token", "UNAUTHORIZED");
  }
}
