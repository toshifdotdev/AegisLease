import type { Lease } from "@prisma/client";
import { targetClient } from "./target-egress";
import { prisma } from "../../config/prisma";
import { connectorInventory, targetAccess } from "./target-ops";

type LeaseRecord = Pick<Lease, "id" | "pgRoleName" | "pgOwnershipMarker" | "status" | "expiresAt">;
type Role = { name: string; marker: string | null; login: boolean; deadline: Date | null; sessions: number };

export function compareLeaseInventory(targetId: string, leases: LeaseRecord[], roles: Role[], now: Date) {
  const remaining = new Map(roles.map(role => [role.name, role]));
  const findings: Array<{ issue: string; leaseId: string | null; roleName: string | null; sessions: number }> = [];
  for (const lease of leases) {
    const role = lease.pgRoleName ? remaining.get(lease.pgRoleName) : undefined;
    if (role) remaining.delete(role.name);
    const report = (issue: string) => findings.push({ issue, leaseId: lease.id,
      roleName: lease.pgRoleName, sessions: role?.sessions ?? 0 });
    if (lease.status === "REVOKED" || lease.status === "EXPIRED") {
      if (role) report("terminal_lease_has_role");
      continue;
    }
    if (lease.status !== "ACTIVE") {
      report("provisioning_or_cleanup_pending");
    } else if (!role) {
      report("active_lease_missing_role");
    } else {
      if (!role.login) report("active_role_login_disabled");
      if (!(role.deadline instanceof Date) || role.deadline.getTime() !== lease.expiresAt.getTime()) {
        report("role_deadline_mismatch");
      }
      if (lease.expiresAt <= now) report("overdue_lease_has_role");
    }
    if (role && (lease.pgOwnershipMarker || role.marker?.startsWith("aegislease:v1:")) && role.marker !== lease.pgOwnershipMarker) {
      report("ownership_mismatch");
    }
  }

  let unattributedRoleCount = 0;
  const markerPrefix = `aegislease:v1:${targetId}:`;
  for (const role of remaining.values()) {
    if (role.marker?.startsWith(markerPrefix)) {
      findings.push({ issue: "target_role_missing_lease", roleName: role.name, leaseId: null, sessions: role.sessions });
    } else if (!role.marker?.startsWith("aegislease:v1:")) {
      unattributedRoleCount++;
    }
  }
  return { targetId, findings, unattributedRoleCount };
}

export async function inspectLeaseTarget(targetId: string) {
  const target = await prisma.databaseTarget.findUniqueOrThrow({ where: { id: targetId },
    include: { project: { select: { organizationId: true, organization: { select: { orgKekEnvelope: true } } } } } });
  // Reading a damaged restore must never initialize a replacement organization key.
  if (target.keyType === "org" && !target.project.organization.orgKekEnvelope) {
    throw new Error("Target organization key is missing");
  }
  const leasesFor = (roles: Role[]) => prisma.lease.findMany({
    where: { databaseTargetId: targetId, type: "POSTGRES_DYNAMIC", OR: [
      { status: { notIn: ["REVOKED", "EXPIRED"] } },
      { pgRoleName: { in: roles.map(role => role.name) } },
    ] },
    select: { id: true, status: true, pgRoleName: true, pgOwnershipMarker: true, expiresAt: true },
  });
  const access = await targetAccess(target, target.project.organizationId);
  if (access.kind === "connector") {
    const found = await connectorInventory(access, targetId);
    return { ...compareLeaseInventory(targetId, await leasesFor(found.roles), found.roles, new Date()),
      hasUnattributedSession: found.hasUnattributedSession };
  }
  const client = await targetClient(access.adminUrl, target.isSandbox);
  await client.connect();
  try {
    const { rows: roles } = await client.query<Role>(`
      SELECT rolname AS name, shobj_description(r.oid, 'pg_authid') AS marker,
             rolcanlogin AS login, rolvaliduntil AS deadline,
             (SELECT count(*)::int FROM pg_stat_activity a WHERE a.usesysid = r.oid) AS sessions
        FROM pg_roles r WHERE rolname ~ '^lease_[a-z0-9]{12}$'
          OR starts_with(shobj_description(r.oid, 'pg_authid'), $1)
       ORDER BY rolname
    `, [`aegislease:v1:${targetId}:`]);
    const leases = await leasesFor(roles);
    // An externally dropped role can leave a backend with only its former role OID.
    // Ownership of such a session cannot be established from the live catalog.
    const unresolved = await client.query(
      "SELECT 1 FROM pg_stat_activity a LEFT JOIN pg_roles r ON r.oid = a.usesysid " +
      "WHERE a.usesysid IS NOT NULL AND r.oid IS NULL LIMIT 1"
    );
    return { ...compareLeaseInventory(targetId, leases, roles, new Date()),
      hasUnattributedSession: Boolean(unresolved.rowCount) };
  } finally {
    await client.end();
  }
}
