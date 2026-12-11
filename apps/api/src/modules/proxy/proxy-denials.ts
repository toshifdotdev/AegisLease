import { ProxyDenialCodeSchema, type ProxyDenialCode } from "@aegislease/shared";

export const DENIAL_WINDOW_SECONDS = 600;
export const PROBING_THRESHOLD = 21;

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
