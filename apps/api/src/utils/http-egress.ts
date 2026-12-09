import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import type { EnvironmentName } from "@aegislease/shared";
import { HttpError } from "./http-error";

type DestinationScope = { projectId: string } & (
  | { kind: "proxy"; environment: EnvironmentName }
  | { kind: "webhook" }
);

const blocked = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(address, bits, "ipv4");
for (const [address, bits] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) blocked.addSubnet(address, bits, "ipv6");
const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");

function approvedValue(rules: unknown, key: string): unknown {
  if (rules && typeof rules === "object" && Object.hasOwn(rules, key)) {
    return (rules as Record<string, unknown>)[key];
  }
}

function denied() {
  return new HttpError(400, "Outbound HTTP destination is not approved", "HTTP_DESTINATION_DENIED");
}

function resolveDestination(value: string | URL, scope: DestinationScope) {
  let url: URL;
  let policy: unknown;
  try {
    url = new URL(value);
    policy = JSON.parse(process.env.AEGIS_HTTP_EGRESS_ROUTES || "{}");
  } catch {
    throw denied();
  }
  if (url.username || url.password || url.hash || url.port === "0") throw denied();

  const project = approvedValue(policy, scope.projectId);
  const routes = scope.kind === "proxy"
    ? approvedValue(approvedValue(project, "proxy"), scope.environment)
    : approvedValue(project, "webhook");
  const address = approvedValue(routes, url.origin);
  if (typeof address !== "string") throw denied();

  // Opt-in loopback fixtures use the same exact-origin policy as real routes.
  if (process.env.NODE_ENV === "test" && url.protocol === "http:" && address === "127.0.0.1" &&
      (url.hostname === "127.0.0.1" || url.hostname.endsWith(".example.test"))) {
    return { url, address, family: 4 };
  }

  const family = isIP(address);
  if (url.protocol !== "https:" || isIP(url.hostname.replace(/^\[|\]$/g, "")) || address.includes("%") ||
      !family || blocked.check(address, family === 4 ? "ipv4" : "ipv6") ||
      (family === 6 && !globalIpv6.check(address, "ipv6"))) {
    throw denied();
  }
  return { url, address, family };
}

export function requireApprovedHttpDestination(value: string | URL, scope: DestinationScope): void {
  resolveDestination(value, scope);
}

export async function requestApprovedHttpDestination(
  value: string | URL,
  scope: DestinationScope,
  options: { method: string; headers: Record<string, string>; body?: Buffer | string; signal?: AbortSignal },
): Promise<IncomingMessage> {
  const { url, address, family } = resolveDestination(value, scope);
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const outbound = request(url, {
      agent: false,
      family,
      rejectUnauthorized: true,
      // Keep the approved hostname for Host, SNI, and certificate verification.
      lookup: (_hostname, _options, done) => done(null, address, family),
      method: options.method,
      headers: { ...options.headers, host: url.host, "accept-encoding": "identity" },
      signal: options.signal,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode ?? 0) && res.headers.location) {
        res.destroy();
        reject(new HttpError(502, "Outbound HTTP redirects are disabled", "HTTP_REDIRECT_DENIED"));
        return;
      }
      resolve(res);
    });
    outbound.once("error", () => reject(new HttpError(502, "Outbound HTTP request failed", "HTTP_UPSTREAM_FAILED")));
    outbound.end(options.body);
  });
}
