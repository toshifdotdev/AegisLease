import type { DatabaseTarget } from "@prisma/client";
import {
  buildLeasedPostgresUrl, ResultTooLargeError, runReadOnlyCursor, type InventoryRole, type LeaseScope, type RevokeRoleOutcome,
} from "@aegislease/connector";
import { DatabaseError } from "pg";
import { z } from "zod";
import { HttpError } from "../../utils/http-error";
import { ConnectorJobError, runConnectorJob } from "../connectors/connector-dispatch";
import {
  checkGrantableRoles, extendDynamicPostgresRoleExpiry, provisionDynamicPostgresRole, revokeDynamicPostgresRole,
} from "./pg-provisioner";
import { databaseTargetUrl } from "./target-credential";
import { targetClient } from "./target-egress";

/**
 * How AegisLease reaches a database: directly, or through a connector running
 * in the customer's network. Every database operation goes through here, so a
 * connector target never falls back to a direct connection.
 */
export type TargetAccess =
  | { kind: "direct"; adminUrl: string; sandbox: boolean; defaultSchema: string }
  | { kind: "connector"; connectorId: string; connectorDatabase: string; defaultSchema: string };

/** What the envelope holds for a connector target. It isn't a URL, so a direct connection can't use it. */
export const connectorPlaceholder = (connectorId: string, database: string) => `connector:${connectorId}/${database}`;

export async function targetAccess(target: DatabaseTarget, organizationId: string): Promise<TargetAccess> {
  if (target.connectorId) {
    if (!target.connectorDatabase) throw new Error("Connector target is missing its database name");
    return { kind: "connector", connectorId: target.connectorId, connectorDatabase: target.connectorDatabase, defaultSchema: target.defaultSchema };
  }
  return { kind: "direct", adminUrl: await databaseTargetUrl(target, organizationId), sandbox: target.isSandbox, defaultSchema: target.defaultSchema };
}

const route = (access: Extract<TargetAccess, { kind: "connector" }>) =>
  ({ connectorId: access.connectorId, connectorDatabase: access.connectorDatabase });

/** Connector failures keep the API's error codes; anything else surfaces like a database error. */
function connectorFailure(err: unknown): unknown {
  if (err instanceof ConnectorJobError) {
    if (err.code === "ROLE_NOT_GRANTABLE") return new HttpError(409, err.message, "ROLE_NOT_GRANTABLE");
    return new Error(err.message);
  }
  return err;
}

async function viaConnector<T>(access: Extract<TargetAccess, { kind: "connector" }>, op: Parameters<typeof runConnectorJob>[1], timeoutMs?: number) {
  try {
    return await runConnectorJob<T>(route(access), op, timeoutMs);
  } catch (err) {
    throw connectorFailure(err);
  }
}

export async function checkRoles(access: TargetAccess, roleNames: string[]): Promise<Record<string, string>> {
  if (access.kind === "direct") return checkGrantableRoles(access.adminUrl, roleNames);
  if (!roleNames.length) return {};
  const value = await viaConnector<unknown>(access, { op: "check_roles", roleNames });
  return z.record(z.string()).parse(value);
}

export interface ProvisionInput {
  roleName: string; password: string; scope: LeaseScope; expiresAt: Date;
  ownershipMarker: string; grantRole: string | null;
}

export async function provision(access: TargetAccess, input: ProvisionInput, assertPending: () => Promise<void>): Promise<{ connectionUrl: string }> {
  if (access.kind === "direct") {
    return provisionDynamicPostgresRole({ ...input, adminUrl: access.adminUrl, sandbox: access.sandbox, defaultSchema: access.defaultSchema }, assertPending);
  }
  // The connector can't call back mid-job. Its queue runs in order and drops jobs past
  // their deadline, so a provision can't overtake the cleanup queued after it.
  await assertPending();
  const value = await viaConnector<unknown>(access, {
    op: "provision", roleName: input.roleName, password: input.password, scope: input.scope,
    expiresAt: input.expiresAt.toISOString(), defaultSchema: access.defaultSchema,
    ownershipMarker: input.ownershipMarker, grantRole: input.grantRole,
  });
  const { clientUrl } = z.object({ clientUrl: z.string() }).parse(value);
  return { connectionUrl: buildLeasedPostgresUrl(clientUrl, input.roleName, input.password) };
}

const RevokeOutcomeSchema = z.object({
  dropped: z.boolean(), terminatedSessions: z.number().int().min(0), keptObjects: z.number().int().min(0),
  loginDisabledFirst: z.boolean(),
  server: z.object({ databaseName: z.string().nullable(), serverVersion: z.string().nullable(), systemIdentifier: z.string().nullable() }),
});

export async function revoke(access: TargetAccess, input: { roleName: string; ownershipMarker: string | null }): Promise<RevokeRoleOutcome> {
  if (access.kind === "direct") {
    return revokeDynamicPostgresRole({ ...input, adminUrl: access.adminUrl, sandbox: access.sandbox, defaultSchema: access.defaultSchema });
  }
  // Revoking waits up to 5 s for sessions to drain on the database.
  const value = await viaConnector<unknown>(access, { op: "revoke", roleName: input.roleName, defaultSchema: access.defaultSchema, ownershipMarker: input.ownershipMarker }, 25_000);
  return RevokeOutcomeSchema.parse(value);
}

export async function extend(access: TargetAccess, input: { roleName: string; newExpiresAt: Date; ownershipMarker: string | null }): Promise<void> {
  if (access.kind === "direct") {
    return extendDynamicPostgresRoleExpiry({ ...input, adminUrl: access.adminUrl, sandbox: access.sandbox });
  }
  await viaConnector(access, { op: "extend", roleName: input.roleName, newExpiresAt: input.newExpiresAt.toISOString(), ownershipMarker: input.ownershipMarker });
}

const InventorySchema = z.object({
  roles: z.array(z.object({
    name: z.string(), marker: z.string().nullable(), login: z.boolean(), deadline: z.string().nullable(), sessions: z.number().int(),
  })),
  hasUnattributedSession: z.boolean(),
});

/** Lease roles on a connector database. The direct path reads them in target-inventory.ts. */
export async function connectorInventory(access: Extract<TargetAccess, { kind: "connector" }>, targetId: string): Promise<{ roles: InventoryRole[]; hasUnattributedSession: boolean }> {
  const value = InventorySchema.parse(await viaConnector<unknown>(access, { op: "inventory", targetId }));
  return { ...value, roles: value.roles.map((r) => ({ ...r, deadline: r.deadline ? new Date(r.deadline) : null })) };
}

/** A statement the database refused, with its SQLSTATE. */
export class QueryRefused extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

/** Runs the read-only cursor as the lease. Direct targets connect from here; connector targets from inside the network. */
export async function readOnlyQuery(access: TargetAccess, lease: { connectionUrl: string; username: string; password: string }, sql: string, maxRows: number) {
  if (access.kind === "direct") {
    try {
      return await runReadOnlyCursor(() => targetClient(lease.connectionUrl), sql, maxRows);
    } catch (err) {
      if (err instanceof DatabaseError) throw new QueryRefused(err.code ?? "PG_ERROR", err.message);
      if (err instanceof ResultTooLargeError) throw new QueryRefused(err.code, err.message);
      throw err;
    }
  }
  try {
    const value = await runConnectorJob<unknown>(route(access), { op: "query", username: lease.username, password: lease.password, sql, maxRows }, 15_000);
    return z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.unknown())) }).parse(value);
  } catch (err) {
    if (err instanceof ConnectorJobError && err.code === "DATABASE_ERROR") throw new QueryRefused(err.sqlState ?? "PG_ERROR", err.message);
    throw err;
  }
}
