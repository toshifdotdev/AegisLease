import crypto from "node:crypto";
import { HttpError } from "../../utils/http-error";

/**
 * Breach-list password screening using the Have I Been Pwned k-anonymity
 * range API (no SDK dependency): only the first 5 characters of the SHA-1
 * hash ever leave the process, so the password itself is never transmitted.
 *
 * - Enabled via AEGIS_PASSWORD_BREACH_CHECK=on (default off — keeps CI/local
 *   runs deterministic and avoids a hard external dependency).
 * - Fails OPEN: if the Pwned Passwords API is unreachable, registration and
 *   resets proceed (the guard is additive hardening, not a gate).
 */

const HIBP_RANGE_URL = "https://api.pwnedpasswords.com/range/";
const CACHE_TTL_MS = 60 * 60 * 1000;
const PREFIX_CACHE_MAX = 500;
const prefixCache = new Map<
  string,
  { suffixes: Map<string, number>; at: number }
>();

async function fetchPrefixCounts(
  prefix: string,
  fetchImpl: typeof fetch
): Promise<Map<string, number>> {
  const cached = prefixCache.get(prefix);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.suffixes;
  }

  const response = await fetchImpl(`${HIBP_RANGE_URL}${prefix}`, {
    headers: { "add-padding": "true" },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error(`HIBP range API answered HTTP ${response.status}`);
  }

  const body = await response.text();
  const suffixes = new Map<string, number>();
  for (const line of body.split("\n")) {
    const [suffix, count] = line.trim().split(":");
    if (suffix && count) {
      suffixes.set(suffix.toLowerCase(), Number(count));
    }
  }

  // Each prefix holds about a thousand suffixes, and anyone can submit passwords at
  // registration, so the cache keeps only the newest prefixes (Maps iterate oldest first).
  prefixCache.delete(prefix);
  prefixCache.set(prefix, { suffixes, at: Date.now() });
  while (prefixCache.size > PREFIX_CACHE_MAX) {
    prefixCache.delete(prefixCache.keys().next().value!);
  }
  return suffixes;
}

export async function countPasswordBreaches(
  password: string,
  fetchImpl: typeof fetch = fetch
): Promise<number> {
  const sha1 = crypto.createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);

  const suffixes = await fetchPrefixCounts(prefix, fetchImpl);
  return suffixes.get(suffix.toLowerCase()) ?? 0;
}

/**
 * Throws 400 PASSWORD_COMPROMISED when the password appears in known breach
 * corpora and the screening flag is enabled. Never blocks on API failure.
 */
export async function assertPasswordNotBreached(password: string): Promise<void> {
  if (process.env.AEGIS_PASSWORD_BREACH_CHECK !== "on") {
    return;
  }
  let breaches: number;
  try {
    breaches = await countPasswordBreaches(password);
  } catch (err) {
    // Fail open: screening API unavailable must not lock anyone out.
    console.warn(
      "[AegisLease] Breach screening unavailable — continuing without it:",
      err instanceof Error ? err.message : err
    );
    return;
  }
  if (breaches > 0) {
    throw new HttpError(
      400,
      `This password appears in known data breaches (${breaches} occurrences). Choose a unique password.`,
      "PASSWORD_COMPROMISED"
    );
  }
}
