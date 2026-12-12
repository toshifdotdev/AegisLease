import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * How outbound destinations chosen by customers (webhooks, AI proxy upstreams,
 * directly connected PostgreSQL targets) are approved.
 * - `public` (default): any destination whose name resolves only to public
 *   internet addresses. The address is resolved for every connection and the
 *   connection is pinned to it, so a DNS change between check and connect
 *   can't redirect it to an internal service.
 * - `allowlist`: only destinations the operator pinned in AEGIS_HTTP_EGRESS_ROUTES
 *   or AEGIS_PG_TARGET_ROUTES. Operator pins also apply in `public` mode.
 */
export const egressMode = (): "public" | "allowlist" =>
  process.env.AEGIS_EGRESS_MODE === "allowlist" ? "allowlist" : "public";

// Special-purpose IPv4 ranges (RFC 6890 and successors): private, shared,
// loopback, link-local (cloud metadata), documentation, benchmarking, multicast.
const reservedV4 = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) reservedV4.addSubnet(address, bits, "ipv4");
// Only global unicast IPv6, minus Teredo/ORCHID, documentation and 6to4 (which embed other addresses).
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const reservedV6 = new BlockList();
for (const [address, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) {
  reservedV6.addSubnet(address, bits, "ipv6");
}

/** True only for a globally routable unicast address. Scoped IPv6 (`%`) is never public. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !reservedV4.check(address, "ipv4");
  if (family === 6) return !address.includes("%") && globalV6.check(address, "ipv6") && !reservedV6.check(address, "ipv6");
  return false;
}

const LOOKUP_TIMEOUT_MS = 3000;

/**
 * Resolves a hostname and returns one address to connect to, or null when the
 * name doesn't resolve or any of its addresses is not public. Refusing on any
 * non-public answer stops a name that mixes public and internal records.
 */
export async function resolvePublicAddress(hostname: string): Promise<{ address: string; family: 4 | 6 } | null> {
  const literal = hostname.replace(/^\[|\]$/g, "");
  if (isIP(literal)) return isPublicAddress(literal) ? { address: literal, family: isIP(literal) as 4 | 6 } : null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const answers = await Promise.race([
      lookup(literal, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("lookup timed out")), LOOKUP_TIMEOUT_MS); }),
    ]);
    if (!answers.length || answers.some(({ address }) => !isPublicAddress(address))) return null;
    const [first] = answers;
    return { address: first!.address, family: first!.family === 6 ? 6 : 4 };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
