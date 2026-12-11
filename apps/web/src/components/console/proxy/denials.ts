import type { ProxyDenialCode } from "@aegislease/shared";

/** Why the proxy refused a request, in the words the console uses. */
export const DENIAL_LABEL: Record<ProxyDenialCode, string> = {
  PROXY_PATH_BLOCKED: "blocked path",
  PROXY_PATH_FORBIDDEN: "path not allowed",
  PROXY_METHOD_FORBIDDEN: "method not allowed",
  PROXY_RATE_LIMITED: "rate limit",
  QUOTA_EXHAUSTED: "out of requests",
  SPEND_CAP_EXCEEDED: "spend cap",
  PROXY_CALL_COST_LIMIT: "per-call cost limit",
  LEASE_EXPIRED: "token expired",
  LEASE_REVOKED: "token revoked",
};

export const denialLabel = (code: unknown) =>
  typeof code === "string" && code in DENIAL_LABEL ? DENIAL_LABEL[code as ProxyDenialCode] : "policy";

/** "19 blocked path · 2 path not allowed", largest first. */
export function denialBreakdown(byCode: Partial<Record<ProxyDenialCode, number>>) {
  return (Object.entries(byCode) as Array<[ProxyDenialCode, number]>)
    .sort((a, b) => b[1] - a[1])
    .map(([code, count]) => `${count} ${DENIAL_LABEL[code]}`)
    .join(" · ");
}
