import type { EnvironmentName } from "@aegislease/shared";
import type { DatabaseTargetSummary } from "@/components/dashboard/types";
import type { AccessDraft } from "../console-context";

const ENV_WORDS: Array<[RegExp, EnvironmentName]> = [
  [/\b(prod|production|prd)\b/, "prod"],
  [/\b(staging|stage|stg)\b/, "staging"],
  [/\b(dev|development)\b/, "dev"],
];
const STOP = new Set(["read", "only", "write", "ro", "rw", "access", "for", "to", "on", "the", "a", "db", "database", "request", "lease", "min", "mins", "minutes", "hour", "hours", "h", "m", "pg", "postgres"]);

/**
 * Reads a typed request such as "read-only prod replica 30m" or
 * "rw staging 1h" into a draft for the Request access dialog.
 * Returns null unless the text names at least two of: access, environment
 * or database, and length (a database name alone also counts).
 */
export function parseAccessIntent(text: string, targets: DatabaseTargetSummary[]): (AccessDraft & { summary: string }) | null {
  const t = text.toLowerCase().trim();
  if (t.length < 3) return null;

  let scope: AccessDraft["scope"];
  if (/\b(read[\s-]?write|rw|write|writes)\b/.test(t)) scope = "READ_WRITE";
  else if (/\b(read[\s-]?only|ro|read|select)\b/.test(t)) scope = "READ_ONLY";

  let environment = ENV_WORDS.find(([re]) => re.test(t))?.[1];

  let ttlSeconds: number | undefined;
  const d = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)\b/.exec(t);
  if (d) {
    const n = Number(d[1]);
    ttlSeconds = Math.round(d[2]!.startsWith("h") ? n * 3600 : n * 60);
    ttlSeconds = Math.min(86400, Math.max(60, ttlSeconds));
  }

  // Score each database by the typed words found in its name.
  const words = t.split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w) && !/^\d/.test(w));
  let best: DatabaseTargetSummary | undefined;
  let bestScore = 0;
  for (const target of targets) {
    if (target.isSandbox || target.disconnectRequestedAt || !target.environmentName) continue;
    if (environment && target.environmentName !== environment) continue;
    const parts = target.name.toLowerCase().split(/[^a-z0-9]+/);
    const score = words.filter((w) => parts.some((p) => p === w || (w.length > 3 && p.startsWith(w)))).length;
    if (score > bestScore) { best = target; bestScore = score; }
  }
  // A database only counts when a word other than the environment name matched.
  const envOnly = best && environment && words.every((w) => !best!.name.toLowerCase().includes(w) || ENV_WORDS.some(([re]) => re.test(w)));
  if (envOnly) best = undefined;
  if (best) environment = best.environmentName ?? environment;

  const signals = [scope, environment ?? best, ttlSeconds].filter(Boolean).length;
  if (!best && signals < 2) return null;

  const length = ttlSeconds ? (ttlSeconds < 3600 ? `${Math.round(ttlSeconds / 60)} min` : `${+(ttlSeconds / 3600).toFixed(1)} h`) : null;
  const summary = [
    scope === "READ_WRITE" ? "Read & write" : scope === "READ_ONLY" ? "Read-only" : "Access",
    best ? `to ${best.name}` : environment ? `in ${environment}` : null,
    length ? `for ${length}` : null,
  ].filter(Boolean).join(" ");
  return { scope, environment, databaseTargetId: best?.id, ttlSeconds, leaseType: "POSTGRES_DYNAMIC", summary };
}
