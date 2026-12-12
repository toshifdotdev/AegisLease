import { ProxyDenialCodeSchema, type ProxyDenialCode } from "@aegislease/shared";

export const DENIAL_WINDOW_SECONDS = 600;
export const PROBING_THRESHOLD = 21;
/** Refusals that suggest an agent is testing its limits. The rest are counted but never warn. */
export const PROBING_CODES: readonly ProxyDenialCode[] = [
  "PROXY_PATH_BLOCKED", "PROXY_PATH_FORBIDDEN", "PROXY_METHOD_FORBIDDEN", "LEASE_REVOKED",
];
/** The audit batches each reason per minute; this writes whatever arrived after the last batch. */
export const DENIAL_FLUSH_DELAY_MS = 61_000;

export function denialSummary(fields: Record<string, string>) {
  const byCode: Partial<Record<ProxyDenialCode, number>> = {};
  let total = 0;
  for (const code of ProxyDenialCodeSchema.options) {
    const count = Number(fields[`denied:${code}`]);
    if (Number.isSafeInteger(count) && count > 0) {
      byCode[code] = count;
      total += count;
    }
  }
  const last = ProxyDenialCodeSchema.safeParse(fields.lastDenial);
  return { total, byCode, lastCode: last.success ? last.data : null };
}
