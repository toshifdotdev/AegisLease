import crypto from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * Zero-dependency Prometheus exposition: request counters and duration
 * histograms keyed by route TEMPLATE (never by raw path, which would leak
 * unbounded cardinality from :id params). Unmatched paths report as
 * "unmatched" so 404 scanning stays visible but bounded.
 */

const DURATION_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

interface RouteStats {
  count: number;
  sumMs: number;
  buckets: number[];
}

const statusCounts = new Map<string, number>();
const routeStats = new Map<string, RouteStats>();
const bootTimeMs = Date.now();

function routeKey(req: Request): string {
  const base = req.baseUrl || "";
  const pattern = req.route?.path;
  if (typeof pattern !== "string") {
    return "unmatched";
  }
  return `${base}${pattern}`;
}

export const metricsRecorder: RequestHandler = (req, res, next) => {
  const startMs = process.hrtime.bigint();
  res.on("finish", () => {
    const route = routeKey(req);
    const statusKey = `${req.method}|${route}|${res.statusCode}`;
    statusCounts.set(statusKey, (statusCounts.get(statusKey) ?? 0) + 1);

    const durationMs = Number(process.hrtime.bigint() - startMs) / 1_000_000;
    const statsKey = `${req.method}|${route}`;
    const stats = routeStats.get(statsKey) ?? {
      count: 0,
      sumMs: 0,
      buckets: new Array(DURATION_BUCKETS_MS.length).fill(0),
    };
    stats.count += 1;
    stats.sumMs += durationMs;
    DURATION_BUCKETS_MS.forEach((le, i) => {
      if (durationMs <= le) {
        stats.buckets[i]! += 1;
      }
    });
    routeStats.set(statsKey, stats);
  });
  next();
};

function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function renderPrometheusMetrics(): string {
  const lines: string[] = [];

  lines.push("# HELP aegislease_http_requests_total Total HTTP requests by method, route and status.");
  lines.push("# TYPE aegislease_http_requests_total counter");
  for (const [key, count] of statusCounts) {
    const [method, route, status] = key.split("|");
    lines.push(
      `aegislease_http_requests_total{method="${escapeLabel(method ?? "")}",route="${escapeLabel(
        route ?? ""
      )}",status="${escapeLabel(status ?? "")}"} ${count}`
    );
  }

  lines.push("# HELP aegislease_http_request_duration_ms Request duration in ms.");
  lines.push("# TYPE aegislease_http_request_duration_ms histogram");
  for (const [key, stats] of routeStats) {
    const [method, route] = key.split("|");
    const labels = `method="${escapeLabel(method ?? "")}",route="${escapeLabel(route ?? "")}"`;
    let cumulative = 0;
    DURATION_BUCKETS_MS.forEach((le, i) => {
      cumulative = stats.buckets[i]!;
      lines.push(
        `aegislease_http_request_duration_ms_bucket{${labels},le="${le}"} ${cumulative}`
      );
    });
    lines.push(`aegislease_http_request_duration_ms_bucket{${labels},le="+Inf"} ${stats.count}`);
    lines.push(`aegislease_http_request_duration_ms_sum{${labels}} ${stats.sumMs.toFixed(3)}`);
    lines.push(`aegislease_http_request_duration_ms_count{${labels}} ${stats.count}`);
  }

  lines.push("# HELP aegislease_process_uptime_seconds Process uptime in seconds.");
  lines.push("# TYPE aegislease_process_uptime_seconds gauge");
  lines.push(`aegislease_process_uptime_seconds ${((Date.now() - bootTimeMs) / 1000).toFixed(1)}`);

  lines.push("# HELP aegislease_process_heap_used_bytes V8 heap used bytes.");
  lines.push("# TYPE aegislease_process_heap_used_bytes gauge");
  lines.push(`aegislease_process_heap_used_bytes ${process.memoryUsage().heapUsed}`);

  return `${lines.join("\n")}\n`;
}

/**
 * GET /metrics — Prometheus scrape endpoint. Behind a public load balancer it would
 * show anyone the API's traffic, so production requires `AEGIS_METRICS_TOKEN` as a
 * bearer token and answers 404 when none is configured.
 */
export const metricsEndpoint: RequestHandler = (req, res) => {
  const token = process.env.AEGIS_METRICS_TOKEN;
  const presented = req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
  const allowed = token
    ? presented.length === token.length && crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(token))
    : process.env.NODE_ENV !== "production";
  if (!allowed) {
    res.status(404).json({ error: "NOT_FOUND", message: "Not found" });
    return;
  }
  res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
  res.send(renderPrometheusMetrics());
};
