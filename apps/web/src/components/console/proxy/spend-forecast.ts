export interface SpendSample {
  at: number;
  spentUsd: number;
}

const SAMPLE_WINDOW_MS = 120_000;
const MIN_OBSERVATION_MS = 30_000;
const MAX_SAMPLE_AGE_MS = 45_000;

export function recordSpend(samples: readonly SpendSample[], latest: SpendSample): SpendSample[] {
  const previous = samples.at(-1);
  if (previous && latest.at <= previous.at) return [...samples];
  if (previous && latest.spentUsd < previous.spentUsd) return [latest];
  return [...samples.filter((sample) => latest.at - sample.at <= SAMPLE_WINDOW_MS).slice(-8), latest];
}

export function forecastCap(samples: readonly SpendSample[], cap: number, expiresAt: number, now: number): number | null {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last || cap <= 0 || !Number.isFinite(expiresAt) || now - last.at > MAX_SAMPLE_AGE_MS) return null;
  const elapsed = last.at - first.at;
  const spend = last.spentUsd - first.spentUsd;
  const remaining = cap - last.spentUsd;
  if (elapsed < MIN_OBSERVATION_MS || spend < Math.max(0.001, cap * 0.005) || remaining <= 0) return null;
  const eta = last.at + (remaining / spend) * elapsed;
  return eta > now && eta < expiresAt ? eta : null;
}
