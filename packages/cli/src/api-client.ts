import type { EnvironmentName, LeaseScope } from "@aegislease/shared";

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
      throw new Error(`AegisLease API error (${response.status}): ${msg}`);
    }

    return data as T;
  }

  public verifyWhoami(): Promise<WhoamiResponse> {
    return this.requestJson<WhoamiResponse>("GET", "/api/auth/me");
  }

  public createBurnLink(params: {
    payload: string;
    ttlSeconds: number;
    label?: string;
  }): Promise<BurnLinkResponse> {
    return this.requestJson<BurnLinkResponse>("POST", "/api/burn", params);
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
    issuedTo?: string;
  }): Promise<DynamicPgLeaseResponse> {
    return this.requestJson<DynamicPgLeaseResponse>("POST", "/api/leases", {
      ...params,
      type: "POSTGRES_DYNAMIC",
    });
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
    reason = "cli_process_exit"
  ): Promise<void> {
    return this.requestJson("POST", `/api/leases/${leaseId}/revoke`, {
      reason,
    }).then(() => undefined);
  }
}
