type LogLevel = "info" | "warn" | "error";

/**
 * Minimal structured JSON-line logger. Every line carries a timestamp, level,
 * and free-form fields — call sites pass `requestId` so a log line can be
 * correlated 1:1 with the `x-request-id` response header.
 */
export function log(level: LogLevel, msg: string, fields?: Record<string, unknown>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}
