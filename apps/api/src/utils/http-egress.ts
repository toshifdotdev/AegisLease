import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import type { EnvironmentName } from "@aegislease/shared";
import { HttpError } from "./http-error";
import { egressMode, isPublicAddress, resolvePublicAddress } from "./public-address";

type DestinationScope = { projectId: string } & (
  | { kind: "proxy"; environment: EnvironmentName }
  | { kind: "webhook" }
);

function approvedValue(rules: unknown, key: string): unknown {
  if (rules && typeof rules === "object" && Object.hasOwn(rules, key)) {
    return (rules as Record<string, unknown>)[key];
  }
}

function denied(hint = "Outbound HTTP destination is not approved") {
  return new HttpError(400, hint, "HTTP_DESTINATION_DENIED");
}

/** The operator's pinned address for this project, feature and origin, if any. */
function operatorPin(url: URL, scope: DestinationScope): unknown {
  let policy: unknown;
  try { policy = JSON.parse(process.env.AEGIS_HTTP_EGRESS_ROUTES || "{}"); } catch { throw denied(); }
  const project = approvedValue(policy, scope.projectId);
  const routes = scope.kind === "proxy"
    ? approvedValue(approvedValue(project, "proxy"), scope.environment)
    : approvedValue(project, "webhook");
  return approvedValue(routes, url.origin);
}

async function resolveDestination(value: string | URL, scope: DestinationScope) {
  let url: URL;
  try { url = new URL(value); } catch { throw denied(); }
  if (url.username || url.password || url.hash || url.port === "0") throw denied();

  const pin = operatorPin(url, scope);
  if (pin !== undefined) {
    if (typeof pin !== "string") throw denied();
    // Opt-in loopback fixtures use the same exact-origin policy as real routes.
    if (process.env.NODE_ENV === "test" && url.protocol === "http:" && pin === "127.0.0.1" &&
        (url.hostname === "127.0.0.1" || url.hostname.endsWith(".example.test"))) {
      return { url, address: pin, family: 4 as const };
    }
    if (url.protocol !== "https:" || isIP(url.hostname.replace(/^\[|\]$/g, "")) || !isPublicAddress(pin)) throw denied();
    return { url, address: pin, family: isIP(pin) as 4 | 6 };
  }

  if (egressMode() === "allowlist") throw denied();
  // Self-serve destinations: HTTPS to a name, resolved now and only to public addresses.
  // Pinning the socket to this answer means a later DNS change can't reach an internal service.
  if (url.protocol !== "https:" || isIP(url.hostname.replace(/^\[|\]$/g, ""))) {
    throw denied("Outbound HTTP destination is not approved: use an https:// address with a hostname");
  }
  const resolved = await resolvePublicAddress(url.hostname);
  if (!resolved) throw denied("Outbound HTTP destination is not approved: its hostname must resolve only to public internet addresses");
  return { url, ...resolved };
}

/** Checks a destination before it's saved. Every request checks it again. */
export async function requireApprovedHttpDestination(value: string | URL, scope: DestinationScope): Promise<void> {
  await resolveDestination(value, scope);
}

export async function requestApprovedHttpDestination(
  value: string | URL,
  scope: DestinationScope,
  options: { method: string; headers: Record<string, string>; body?: Buffer | string; signal?: AbortSignal },
): Promise<IncomingMessage> {
  const { url, address, family } = await resolveDestination(value, scope);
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
