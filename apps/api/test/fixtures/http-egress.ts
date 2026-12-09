import type { EnvironmentName } from "@aegislease/shared";
import { vi } from "vitest";

type FixtureRoutes = {
  proxy?: Partial<Record<EnvironmentName, Record<string, string>>>;
  webhook?: Record<string, string>;
};

export function approveFixtureHttpDestination(
  projectId: string,
  url: string,
  scope: { kind: "proxy"; environment: EnvironmentName } | { kind: "webhook" },
) {
  const routes = JSON.parse(process.env.AEGIS_HTTP_EGRESS_ROUTES || "{}") as Record<string, FixtureRoutes>;
  const project = routes[projectId] ??= {};
  const destinations = scope.kind === "webhook"
    ? project.webhook ??= {}
    : (project.proxy ??= {})[scope.environment] ??= {};
  destinations[new URL(url).origin] = "127.0.0.1";
  vi.stubEnv("AEGIS_HTTP_EGRESS_ROUTES", JSON.stringify(routes));
}
