import {
  buildLeasedPostgresUrl,
  checkGrantableRoles as checkGrantableRolesOn,
  extendRoleExpiry,
  parseDatabaseName,
  provisionRole,
  revokeRole,
  RoleNotGrantableError,
  verifyConnectivity,
  type LeaseScope,
  type RevokeRoleOutcome,
} from "@aegislease/connector";
import { targetClient } from "./target-egress";
import { HttpError } from "../../utils/http-error";

// The SQL lives in @aegislease/connector so a connector inside a private network
// runs exactly what the API runs. These wrappers keep the direct path's names.
export {
  buildLeasedPostgresUrl,
  generatePostgresLeaseCredentials,
  IDENTIFIER_REGEX,
  quoteIdent,
  quoteLiteral,
  type TargetServerIdentity,
} from "@aegislease/connector";
export type RevokePgRoleOutcome = RevokeRoleOutcome;

const direct = (adminUrl: string, sandbox?: boolean) => () => targetClient(adminUrl, sandbox);

/** Maps the connector package's typed refusal to the API's error. */
export function asHttpError(err: unknown): unknown {
  return err instanceof RoleNotGrantableError ? new HttpError(409, err.message, "ROLE_NOT_GRANTABLE") : err;
}

export async function verifyTargetDatabaseConnectivity(adminUrl: string): Promise<void> {
  await verifyConnectivity(direct(adminUrl));
}

export async function checkGrantableRoles(adminUrl: string, roleNames: string[]): Promise<Record<string, string>> {
  return checkGrantableRolesOn(direct(adminUrl), roleNames);
}

export interface ProvisionPgRoleParams {
  adminUrl: string;
  roleName: string;
  password: string;
  scope: LeaseScope;
  expiresAt: Date;
  defaultSchema?: string;
  ownershipMarker?: string | null;
  sandbox?: boolean;
  /** Grant this existing role instead of the built-in schema grants. */
  grantRole?: string | null;
}

export async function provisionDynamicPostgresRole(
  params: ProvisionPgRoleParams,
  assertPending?: () => Promise<void>
): Promise<{ connectionUrl: string }> {
  const { adminUrl, sandbox, ...role } = params;
  try {
    await provisionRole(direct(adminUrl, sandbox), { ...role, databaseName: parseDatabaseName(adminUrl) }, assertPending);
  } catch (err) {
    throw asHttpError(err);
  }
  return { connectionUrl: buildLeasedPostgresUrl(adminUrl, params.roleName, params.password) };
}

export interface RevokePgRoleParams {
  adminUrl: string;
  roleName: string;
  defaultSchema?: string;
  ownershipMarker?: string | null;
  sandbox?: boolean;
}

export async function revokeDynamicPostgresRole(params: RevokePgRoleParams): Promise<RevokeRoleOutcome> {
  const { adminUrl, sandbox, ...role } = params;
  return revokeRole(direct(adminUrl, sandbox), { ...role, databaseName: parseDatabaseName(adminUrl) });
}

export async function extendDynamicPostgresRoleExpiry(params: {
  adminUrl: string;
  roleName: string;
  newExpiresAt: Date;
  ownershipMarker?: string | null;
  sandbox?: boolean;
}): Promise<void> {
  const { adminUrl, sandbox, ...role } = params;
  await extendRoleExpiry(direct(adminUrl, sandbox), role);
}
