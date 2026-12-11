import type { EnvironmentName, LeaseScope } from "@aegislease/shared";

/**
 * @aegislease/sdk — typed Node client for the AegisLease API.
 *
 * The CLI (`@aegislease/cli`) is built on this same client, so anything the
 * CLI can do, your Node/TypeScript services, scripts, and CI jobs can do too:
 * issue env-bundle leases, provision ephemeral PostgreSQL roles, send
 * heartbeats, renew/revoke leases, mint burn links, and verify identity.
 *
 * ```ts
 * import { AegisApiClient } from "@aegislease/sdk";
 *
 * const client = new AegisApiClient({
 *   apiUrl: "https://api.aegislease.example.com",
 *   apiToken: process.env.AEGIS_TOKEN!, // agl_pat_... or agl_st_...
 * });
 *
 * const bundle = await client.issueEnvBundleLease({
 *   projectId: "…",
 *   environment: "dev",
 *   ttlSeconds: 1800,
 * });
 * // bundle.secrets are decrypted in RAM only — write no files, log no values.
 * ```
 */

export interface WhoamiResponse {
  id: string;
  email: string;
  name: string;
  authType: "JWT" | "API_TOKEN" | "SERVICE_TOKEN";
  scopedOrgId: string | null;
  scopedProjectId?: string | null;
  scopedEnvironment?: EnvironmentName | null;
  organizations: Array<{
    id: string;
    name: string;
    slug: string;
    planTier: string;
    role: string;
  }>;
}

export interface EnvBundleLeaseResponse {
  lease: { id: string; expiresAt: string };
  secrets: Record<string, string>;
  ttlSeconds: number;
  cappedByPolicy: boolean;
  expiresAt: string;
}

export interface DynamicPgLeaseResponse {
  lease: { id: string; pgRoleName: string | null; expiresAt: string };
  credentials: {
    connectionUrl: string;
    username: string;
    password: string;
    expiresAt: string;
    ttlSeconds: number;
    cappedByPolicy: boolean;
  };
}

export interface QueryResult {
  leaseId: string;
  databaseTargetId: string | null;
  columns: string[];
  rows: unknown[][];
  rowCount: number;
  truncated: boolean;
  durationMs: number;
  /** CONFIRMED once the database shows the temporary login is gone. */
  revocation: { state: string; verifiedAt: string | null };
}

export interface BurnLinkResponse {
  token: string;
  tokenPrefix: string;
  label: string | null;
  ttlSeconds: number;
  expiresAt: string;
}

export class AegisApiClient {
  private readonly apiUrl: string;
  private readonly apiToken: string;

  constructor(params: { apiUrl: string; apiToken: string }) {
    this.apiUrl = params.apiUrl.replace(/\/+$/, "");
    this.apiToken = params.apiToken.trim();
  }

  private async requestJson<T>(
    method: string,
    routePath: string,
    body?: unknown
  ): Promise<T> {
    const response = await fetch(`${this.apiUrl}${routePath}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiToken,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const data = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;

    if (!response.ok) {
      const msg =
        typeof data.message === "string"
          ? data.message
          : `HTTP ${response.status}`;
      const error = new Error(
        `AegisLease API error (${response.status}): ${msg}`
      ) as Error & { status?: number; code?: string };
      error.status = response.status;
      error.code = typeof data.error === "string" ? data.error : undefined;
      throw error;
    }

    return data as T;
  }

  public verifyWhoami(): Promise<WhoamiResponse> {
    return this.requestJson<WhoamiResponse>("GET", "/api/auth/me");
  }

  public issueEnvBundleLease(params: {
    projectId: string;
    environment: EnvironmentName;
    ttlSeconds: number;
    heartbeatIntervalSeconds?: number;
    interpolate?: boolean;
    includePersonalOverrides?: boolean;
    issuedTo?: string;
  }): Promise<EnvBundleLeaseResponse> {
    return this.requestJson<EnvBundleLeaseResponse>(
      "POST",
      "/api/leases/env-bundle",
      params
    );
  }

  public issueDynamicPostgresLease(params: {
    projectId: string;
    environment: EnvironmentName;
    scope: LeaseScope;
    ttlSeconds: number;
    heartbeatIntervalSeconds?: number;
    databaseTargetId?: string;
    /** An existing role the target admin approved for leases. */
    grantRole?: string;
    issuedTo?: string;
  }): Promise<DynamicPgLeaseResponse> {
    return this.requestJson<DynamicPgLeaseResponse>("POST", "/api/leases", {
      ...params,
      type: "POSTGRES_DYNAMIC",
    });
  }

  /**
   * Runs one read-only statement without receiving any database credential.
   * The server issues a short READ_ONLY lease, runs the statement and revokes it.
   */
  public queryDatabase(params: {
    projectId: string;
    environment: EnvironmentName;
    sql: string;
    maxRows?: number;
    databaseTargetId?: string;
    grantRole?: string;
    issuedTo?: string;
  }): Promise<QueryResult> {
    return this.requestJson<QueryResult>("POST", "/api/leases/query", params);
  }

  public sendLeaseHeartbeat(
    leaseId: string
  ): Promise<{ id: string; lastHeartbeatAt: string; status: string }> {
    return this.requestJson("POST", `/api/leases/${leaseId}/heartbeat`, {});
  }

  public renewLease(
    leaseId: string,
    additionalSeconds = 1800
  ): Promise<{ id: string; expiresAt: string; status: string }> {
    return this.requestJson("POST", `/api/leases/${leaseId}/renew`, {
      additionalSeconds,
    });
  }

  public revokeLease(
    leaseId: string,
    reason = "sdk_process_exit"
  ): Promise<void> {
    return this.requestJson("POST", `/api/leases/${leaseId}/revoke`, {
      reason,
    }).then(() => undefined);
  }

  public listOrgProjects(
    orgId: string
  ): Promise<{ projects: Array<{ id: string; name: string; environments?: Array<{ id: string; name: string }> }> }> {
    return this.requestJson("GET", `/api/orgs/${orgId}/projects`);
  }

  public listEnvironmentSecretMetadata(params: {
    projectId: string;
    environment: EnvironmentName;
  }): Promise<{
    secrets: Array<{
      id: string;
      key: string;
      folder: string | null;
      tags: string[];
      currentVersion: number;
    }>;
    pagination: { total: number; offset: number; limit: number; hasMore: boolean };
  }> {
    return this.requestJson(
      "GET",
      `/api/projects/${params.projectId}/environments/${params.environment}/secrets`
    );
  }

  public getLeaseUsage(leaseId: string): Promise<{
    leaseId: string;
    issuedTo: string | null;
    status: string;
    /** The token's stored key=value labels. */
    labels: string[];
    usedRequests: number | null;
    remainingRequests: number | null;
    maxRequests: number | null;
  }> {
    return this.requestJson("GET", `/api/leases/${leaseId}/usage`);
  }

  public issueScopedProxyLease(params: {
    projectId: string;
    environment: EnvironmentName;
    secretKey: string;
    upstreamBaseUrl: string;
    headerName?: string;
    headerPrefix?: string;
    maxRequests?: number;
    maxRequestsPerMinute?: number;
    allowedMethods?: string[];
    blockedPathPrefixes?: string[];
    allowedPathPrefixes?: string[];
    /** Up to 20 key=value labels for the token's run, ticket or other metadata. */
    labels?: string[];
    ttlSeconds?: number;
    issuedTo?: string;
    heartbeatIntervalSeconds?: number;
    costPerRequestUsd?: number;
    spendCapUsd?: number;
    agentId?: string;
  }): Promise<{
    lease: { id: string; expiresAt: string; labels: string[] };
    proxy: {
      proxyToken: string;
      proxyBasePath: string;
      maxRequests: number;
      ttlSeconds: number;
      expiresAt: string;
    };
  }> {
    return this.requestJson("POST", "/api/leases/scoped-proxy", params);
  }

  public async proxyRequest(params: {
    proxyToken: string;
    path: string;
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  }): Promise<{ status: number; bodyText: string; contentType: string | null }> {
    const method = (params.method ?? "POST").toUpperCase();
    const hasBody =
      params.body !== undefined && method !== "GET" && method !== "HEAD";
    // The token goes in a header so it never appears in access logs that record URLs.
    const url = `${this.apiUrl}/api/proxy/${params.path.replace(/^\/+/, "")}`;
    const response = await fetch(url, {
      method,
      headers: {
        ...(hasBody ? { "content-type": "application/json" } : {}),
        ...(params.headers ?? {}),
        "x-aegis-proxy-token": params.proxyToken,
      },
      body: hasBody ? JSON.stringify(params.body) : undefined,
    });
    return {
      status: response.status,
      bodyText: await response.text(),
      contentType: response.headers.get("content-type"),
    };
  }

  public createAgentIdentity(params: {
    projectId: string;
    name: string;
    description?: string;
  }): Promise<{ id: string; name: string; description: string | null }> {
    return this.requestJson(
      "POST",
      `/api/projects/${params.projectId}/agents`,
      params
    );
  }

  public listProjectAgents(projectId: string): Promise<{
    agents: Array<{ id: string; name: string; description: string | null }>;
    pagination: { total: number };
  }> {
    return this.requestJson("GET", `/api/projects/${projectId}/agents`);
  }

  public createBurnLink(params: {
    payload: string;
    ttlSeconds: number;
    label?: string;
  }): Promise<BurnLinkResponse> {
    return this.requestJson<BurnLinkResponse>("POST", "/api/burn", params);
  }
}
