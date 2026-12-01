import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { registerUser } from "../src/modules/auth/auth.service";
import { createProject } from "../src/modules/leases/lease.service";
import { upsertSecret } from "../src/modules/vault/vault.service";
import { createCanarySecret } from "../src/modules/canary/canary.service";
import { createAgentIdentity } from "../src/modules/agents/agents.service";
import type { AuthenticatedPrincipal } from "../src/modules/auth/auth.middleware";

const DEMO_EMAIL = "demo@aegislease.io";
const DEMO_PASSWORD = "AegisDemo!2026#Vault";
const DEMO_NAME = "Clara Lindqvist";
const DEMO_ORG = "Kestrel Systems";

async function main() {
  let user = await prisma.user.findUnique({
    where: { email: DEMO_EMAIL },
    include: { memberships: { include: { organization: true } } },
  });

  let orgId = user?.memberships[0]?.organizationId ?? "";

  if (!user) {
    const created = await registerUser({
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
      name: DEMO_NAME,
      organizationName: DEMO_ORG,
    });
    orgId = created.organization.id;
    user = await prisma.user.findUniqueOrThrow({
      where: { id: created.user.id },
      include: { memberships: { include: { organization: true } } },
    });
  }

  // Upgrade demo workspace to SHIELD so KEK rotation, AI proxy, and SIEM export can be explored
  await prisma.organization.update({
    where: { id: orgId },
    data: {
      planTier: "SHIELD",
      subscriptionStatus: "active",
      billingInterval: "annual",
    },
  });

  const principal: AuthenticatedPrincipal = {
    userId: user.id,
    email: user.email,
    name: user.name,
    authType: "JWT",
  };

  let project = await prisma.project.findFirst({
    where: { organizationId: orgId, name: "core-platform" },
  });

  if (!project) {
    project = await createProject(principal, {
      organizationId: orgId,
      name: "core-platform",
      description: "Primary API gateway, PostgreSQL cluster & agent fleet",
    });

    await upsertSecret(principal, {
      projectId: project.id,
      environment: "dev",
      key: "LLM_GATEWAY_KEY",
      value: "agl_gw_dev_demo_key_9f8e7d6c5b4a",
      folder: "ai",
      tags: ["gateway", "metered"],
    });
    await upsertSecret(principal, {
      projectId: project.id,
      environment: "staging",
      key: "LLM_GATEWAY_KEY",
      value: "agl_gw_stg_demo_key_1a2b3c4d5e6f",
      folder: "ai",
      tags: ["gateway", "metered"],
    });
    await upsertSecret(principal, {
      projectId: project.id,
      environment: "prod",
      key: "LLM_GATEWAY_KEY",
      value: "agl_gw_prd_demo_key_7c8d9e0f1a2b",
      folder: "ai",
      tags: ["gateway", "metered"],
    });
    await upsertSecret(principal, {
      projectId: project.id,
      environment: "dev",
      key: "WEBHOOK_SIGNING_SECRET",
      value: "whsec_demo_dev_signing_secret_4491",
      folder: "webhooks",
      tags: ["hmac"],
    });

    await createAgentIdentity(principal, project.id, {
      name: "autonomous-deploy-agent",
      description: "CI verification & database diagnostics worker",
    });

    await createCanarySecret(
      principal,
      {
        projectId: project.id,
        environment: "prod",
        keyName: "INTERNAL_BACKUP_CANARY_URL",
        autoKillSwitch: true,
      },
      "http://localhost:4000"
    );
  }

  console.log(
    JSON.stringify({
      seeded: true,
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
      organization: DEMO_ORG,
      planTier: "SHIELD",
    })
  );

  await redis.quit();
  await prisma.$disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error(err);
  await redis.quit().catch(() => undefined);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
