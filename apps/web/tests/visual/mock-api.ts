import type { Page, Route } from "@playwright/test";

// Fixed "now" for every test so countdowns and relative times never drift.
export const NOW = new Date("2026-12-10T06:58:00.000Z");
const at = (secondsFromNow: number) => new Date(NOW.getTime() + secondsFromNow * 1000).toISOString();

const QUOTAS = {
  maxProjects: 20, maxSecretsPerProject: 1000, maxDbTargets: 10, maxLeaseTtlSeconds: 86400,
  maxSeats: 15, allowScopedProxy: true, allowKekRotation: true, allowEnterpriseSso: false,
};

const profile = {
  id: "usr_clara", email: "clara@kestrel.systems", name: "Clara Okafor", authType: "PASSWORD",
  emailVerified: true, twoFactorEnabled: true,
  organizations: [{ id: "org_kestrel", name: "Kestrel Systems", slug: "kestrel-systems", planTier: "SHIELD", role: "OWNER", quotas: QUOTAS }],
};

const target = (id: string, name: string, env: string) => ({
  id, name, environmentName: env, disconnectRequestedAt: null, defaultSchema: "public",
  maxLeaseTtlSeconds: 14400, isSandbox: false, createdAt: at(-86400 * 30), updatedAt: at(-86400 * 3),
});

const project = {
  id: "prj_payments", name: "payments-core", description: "Core billing API & RDS cluster",
  environments: ["dev", "staging", "prod"].map((name, i) => ({ id: `env_${name}`, name, maxLeaseTtlSeconds: 14400, _count: { secrets: 48 - i, leases: 3 } })),
  databaseTargets: [
    target("tgt_prod_replica", "payments-prod-replica", "prod"),
    target("tgt_prod_primary", "payments-prod-primary", "prod"),
    target("tgt_staging", "payments-staging-pg", "staging"),
    target("tgt_dev", "payments-dev-pg", "dev"),
  ],
  _count: { databaseTargets: 4, leases: 9 },
};

const lease = (id: string, env: string, scope: string, issuedTo: string, ttl: number, left: number) => ({
  id, type: "POSTGRES_DYNAMIC", scope, status: "ACTIVE", verification: null,
  pgRoleName: `lease_${id.slice(-6)}`, issuedTo, agentIdentityId: null, ttlSeconds: ttl,
  heartbeatIntervalSeconds: null, lastHeartbeatAt: null, expiresAt: at(left), revokedAt: null,
  revocationReason: null, createdAt: at(left - ttl), environment: { name: env },
});

const leases = [
  lease("lse_c2d8f1", "prod", "READ_ONLY", "agent:support-triage", 300, 125),
  lease("lse_7f3a2c", "prod", "READ_ONLY", "ci:deploy-api", 1800, 760),
  lease("lse_b91e04", "prod", "READ_WRITE", "clara@kestrel.systems", 3600, 2478),
  lease("lse_e44a90", "prod", "READ_ONLY", "agent:revenue-analyst", 14400, 11520),
];

// Path → JSON body. Anything unlisted answers 503, the same as an unreachable
// API, which every view already handles (an empty 200 crashes some of them).
const routes: Array<[RegExp, unknown]> = [
  [/^\/api\/auth\/me$/, profile],
  [/^\/api\/orgs\/[^/]+\/projects$/, { projects: [project] }],
  [/^\/api\/projects\/[^/]+\/leases$/, { leases }],
  [/^\/api\/projects\/[^/]+\/agents$/, { agents: [] }],
  [/^\/api\/projects\/[^/]+\/agent-usage$/, { agents: [], generatedAt: NOW.toISOString() }],
];

export async function mockApi(page: Page, { signedIn }: { signedIn: boolean }) {
  await page.clock.setFixedTime(NOW);
  if (signedIn) {
    await page.addInitScript(() => {
      localStorage.setItem("aegis_access_token", "test-access-token");
      localStorage.setItem("aegis_refresh_token", "test-refresh-token");
    });
  }
  await page.route("http://127.0.0.1:4999/**", async (route: Route) => {
    const { pathname } = new URL(route.request().url());
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (!signedIn && pathname === "/api/auth/me") return route.fulfill({ status: 401, headers: cors, json: { message: "Unauthorized" } });
    const hit = routes.find(([re]) => re.test(pathname));
    if (!hit) return route.fulfill({ status: 503, headers: cors, json: { message: "Service unavailable in visual tests" } });
    return route.fulfill({ status: 200, headers: cors, json: hit[1] });
  });
}

const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
