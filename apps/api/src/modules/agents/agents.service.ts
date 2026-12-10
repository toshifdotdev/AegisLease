import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { buildPagination, type ListPagination } from "../../utils/pagination";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import type { CreateAgentIdentityInput } from "@aegislease/shared";
import { reapOrRevokeLease } from "../leases/lease.service";

/**
 * Agent registry: named, persistent identities for AI agents. Proxy leases
 * link to an identity, so spend/usage reports and kill switches operate on
 * "the cursor-backend agent" instead of anonymous tokens.
 */

export async function createAgentIdentity(
  principal: AuthenticatedPrincipal,
  projectId: string,
  input: CreateAgentIdentityInput
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "ADMIN");

  const duplicate = await prisma.agentIdentity.findUnique({
    where: { projectId_name: { projectId, name: input.name } },
  });
  if (duplicate && !duplicate.revokedAt) {
    throw new HttpError(409, "An agent with this name already exists", "AGENT_EXISTS");
  }

  const agent = await prisma.agentIdentity.create({
    data: {
      organizationId: project.organizationId,
      projectId,
      name: input.name,
      description: input.description,
    },
  });

  await recordAuditEvent({
    organizationId: project.organizationId,
    projectId,
    actor: principal.email,
    action: "AGENT_IDENTITY_CREATED",
    targetId: agent.id,
    metadata: { agentName: agent.name, description: agent.description },
  });

  return {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    createdAt: agent.createdAt,
  };
}

export async function listProjectAgents(
  principal: AuthenticatedPrincipal,
  projectId: string,
  pagination?: ListPagination
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "READER");

  const where = { projectId, revokedAt: null };
  const { offset, limit } = pagination ?? { offset: 0, limit: 50 };
  const [agents, total] = await Promise.all([
    prisma.agentIdentity.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
      select: {
        id: true,
        name: true,
        description: true,
        createdAt: true,
      },
    }),
    prisma.agentIdentity.count({ where }),
  ]);

  return { agents, pagination: buildPagination(total, offset, limit) };
}

export async function revokeAgentIdentity(
  principal: AuthenticatedPrincipal,
  projectId: string,
  agentId: string
): Promise<{ revoked: boolean; revokedLeases: number }> {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new HttpError(404, "Project not found", "NOT_FOUND");
  }
  await assertOrgRole(principal, project.organizationId, "ADMIN");

  const agent = await prisma.agentIdentity.findFirst({
    where: { id: agentId, projectId, revokedAt: null },
  });
  if (!agent) {
    throw new HttpError(404, "Agent identity not found", "NOT_FOUND");
  }

  await prisma.agentIdentity.update({
    where: { id: agent.id },
    data: { revokedAt: new Date() },
  });

  // An agent that is no longer trusted keeps nothing it was given.
  const live = await prisma.lease.findMany({
    where: { projectId, agentIdentityId: agent.id, status: { in: ["ACTIVE", "PROVISIONING"] } },
    select: { id: true },
  });
  const results = await Promise.allSettled(
    live.map(({ id }) => reapOrRevokeLease(id, "REVOKED", principal.email, "agent_identity_revoked"))
  );
  const revokedLeases = results.filter((r) => r.status === "fulfilled").length;

  await recordAuditEvent({
    organizationId: project.organizationId,
    projectId,
    actor: principal.email,
    action: "AGENT_IDENTITY_REVOKED",
    targetId: agent.id,
    metadata: { agentName: agent.name, revokedLeases, failedLeases: live.length - revokedLeases },
  });

  return { revoked: true, revokedLeases };
}
