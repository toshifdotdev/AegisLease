import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { Client, type ClientConfig } from "pg";
import { env } from "../../config/env";
import { HttpError } from "../../utils/http-error";
import { egressMode, resolvePublicAddress } from "../../utils/public-address";

const denied = () => new HttpError(400, "PostgreSQL target destination is not approved", "DB_TARGET_DENIED");
const hostname = (url: URL) => url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
const endpoint = (url: URL) => `${url.hostname.toLowerCase()}:${url.port || "5432"}`;
const blocked = new BlockList();
for (const [network, bits] of [["0.0.0.0", 8], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(network, bits, "ipv4");
const ipv6Targets = new BlockList();
ipv6Targets.addSubnet("2000::", 3, "ipv6");
ipv6Targets.addSubnet("fc00::", 7, "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");
blocked.addSubnet("2001::", 32, "ipv6");

/**
 * Operator routes pin a customer host to an address. Without one, `public` egress mode resolves the
 * host on every connection and accepts it only if every address is public (`allowlist` refuses it).
 */
export async function targetClientConfig(raw: string, sandbox = false): Promise<ClientConfig> {
  let url: URL;
  try { url = new URL(raw); } catch { throw denied(); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || url.port === "0" || !url.username ||
      !url.password || !/^\/[^/]+$/.test(url.pathname) || url.hash || /%00/i.test(url.href)) throw denied();
  const keys = [...url.searchParams.keys()];
  if (keys.some(key => !["sslmode", "application_name"].includes(key)) || new Set(keys).size !== keys.length) throw denied();
  const mode = url.searchParams.get("sslmode");
  if (mode !== null && !["disable", "require", "verify-ca", "verify-full"].includes(mode)) throw denied();
  const demo = new URL(env.SANDBOX_TARGET_DATABASE_URL);
  const isDemo = endpoint(url) === endpoint(demo) && url.pathname === demo.pathname;
  const fixture = process.env.NODE_ENV === "test" && process.env.AEGIS_TEST_SANDBOX_TARGET === "1" && isDemo;
  let host = hostname(url);
  if (sandbox || fixture) {
    if (!isDemo) throw denied();
    host = hostname(demo);
  } else {
    let routes: Record<string, unknown>;
    try { routes = JSON.parse(env.AEGIS_PG_TARGET_ROUTES); } catch { throw denied(); }
    let pin = routes && Object.hasOwn(routes, endpoint(url)) ? routes[endpoint(url)] : undefined;
    if (pin === undefined && egressMode() === "public") {
      // Self-serve: a customer database reachable on the public internet (Neon, Supabase, a public RDS
      // endpoint). Resolved on every connection and pinned. Private networks use a connector, or an
      // operator route in self-hosted deployments.
      const resolved = await resolvePublicAddress(host);
      if (!resolved) throw new HttpError(400, "PostgreSQL target destination is not approved: its host must resolve only to public internet addresses. Use a connector for a database in a private network.", "DB_TARGET_DENIED");
      pin = resolved.address;
    }
    if (typeof pin !== "string" || !isIP(pin)) throw denied();
    if (isIP(host) && pin !== host) throw denied();
    const family = isIP(pin) === 6 ? "ipv6" : "ipv4";
    if (pin.includes("%") || blocked.check(pin, family) || (family === "ipv6" && !ipv6Targets.check(pin, family))) throw denied();
    const reserved = new BlockList();
    for (const service of [new URL(env.DATABASE_URL), new URL(env.REDIS_URL), demo]) {
      if (hostname(url) === hostname(service)) throw denied();
      const serviceHost = hostname(service);
      const addresses = isIP(serviceHost) ? [{ address: serviceHost }] : await lookup(serviceHost, { all: true }).catch(() => { throw denied(); });
      if (!addresses.length) throw denied();
      for (const { address } of addresses) reserved.addAddress(address, isIP(address) === 6 ? "ipv6" : "ipv4");
    }
    if (reserved.check(pin, family)) throw denied();
    host = pin;
  }
  // Build explicit driver options: a second connection-string parser must never change the destination.
  const sslMode = mode ?? process.env.PGSSLMODE;
  const ssl = sslMode && sslMode !== "disable"
    ? { rejectUnauthorized: true, ...(!isIP(hostname(url)) && { servername: hostname(url) }) }
    : false;
  return { host, port: Number(url.port || 5432), database: decodeURIComponent(url.pathname.slice(1)),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    ...(url.searchParams.has("application_name") && { application_name: url.searchParams.get("application_name")! }),
    ssl,
  };
}

export async function targetClient(raw: string, sandbox = false) {
  const client = new Client({ ...await targetClientConfig(raw, sandbox), connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  // A customer database that drops the connection fails the query in flight. pg also emits
  // it as an 'error' event, which would crash the API with no listener.
  client.on("error", () => undefined);
  return client;
}
