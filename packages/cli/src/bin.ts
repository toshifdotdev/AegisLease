#!/usr/bin/env node
import { Command } from "commander";
import { EnvironmentNameSchema, LeaseScopeSchema } from "@aegislease/shared";
import { AegisApiClient } from "./api-client";
import { loadCliConfig, saveCliConfig } from "./config-store";
import { runWithEphemeralLease } from "./runner";

const program = new Command();

program
  .name("aegislease")
  .description(
    "AegisLease CLI — Inject ephemeral secrets and dynamic DB leases strictly into RAM"
  )
  .version("0.1.0");

program
  .command("login")
  .description(
    "Authenticate the CLI using a Personal Access Token (agl_pat_...) or CI Service Token (agl_st_...)"
  )
  .requiredOption(
    "-t, --token <token>",
    "AegisLease Personal Access Token (agl_pat_...) or Service Token (agl_st_...)"
  )
  .option("-u, --url <url>", "AegisLease API base URL", "http://localhost:4000")
  .action(async (opts: { token: string; url: string }) => {
    const client = new AegisApiClient({
      apiUrl: opts.url,
      apiToken: opts.token,
    });
    const whoami = await client.verifyWhoami();
    saveCliConfig({ apiUrl: opts.url.replace(/\/+$/, ""), apiToken: opts.token });
    console.log(
      `[AegisLease] Authenticated as ${whoami.email} (${whoami.authType}, scoped org: ${whoami.scopedOrgId ?? "all"})`
    );
  });

program
  .command("whoami")
  .description("Display current authenticated CLI identity and token scope")
  .action(async () => {
    const cfg = loadCliConfig();
    const client = new AegisApiClient(cfg);
    const whoami = await client.verifyWhoami();
    console.log(JSON.stringify(whoami, null, 2));
  });

program
  .command("run")
  .description(
    "Execute a command with ephemeral secrets & optional dynamic Postgres lease injected in RAM"
  )
  .requiredOption("-p, --project <projectId>", "Target Project UUID")
  .option("-e, --env <environment>", "Environment (dev | staging | prod)", "dev")
  .option("--ttl <seconds>", "Requested lease TTL in seconds", "1800")
  .option(
    "--heartbeat <seconds>",
    "Enable Dead-Man's Switch lease heartbeats at this interval (seconds)"
  )
  .option(
    "--no-redact",
    "Disable automatic stdout/stderr secret redaction ([REDACTED:AEGIS])"
  )
  .option("--db", "Also provision a dynamic PostgreSQL role lease", false)
  .option(
    "--db-scope <scope>",
    "Dynamic PostgreSQL scope (READ_ONLY | READ_WRITE)",
    "READ_ONLY"
  )
  .option(
    "--db-env <varName>",
    "Environment variable name for leased DB URL",
    "DATABASE_URL"
  )
  .option("--db-target <targetId>", "Specific DatabaseTarget UUID")
  .argument("<command...>", "Command and arguments to execute")
  .allowUnknownOption(true)
  .passThroughOptions()
  .action(
    async (
      commandParts: string[],
      opts: {
        project: string;
        env: string;
        ttl: string;
        heartbeat?: string;
        redact: boolean;
        db: boolean;
        dbScope: string;
        dbEnv: string;
        dbTarget?: string;
      }
    ) => {
      const cfg = loadCliConfig();
      const client = new AegisApiClient(cfg);
      const environment = EnvironmentNameSchema.parse(opts.env);
      const dbScope = LeaseScopeSchema.parse(opts.dbScope);
      const ttlSeconds = Number(opts.ttl);
      const heartbeatIntervalSeconds = opts.heartbeat
        ? Number(opts.heartbeat)
        : undefined;

      const [cmd, ...args] = commandParts;
      if (!cmd) {
        throw new Error("Missing command to execute");
      }

      const result = await runWithEphemeralLease({
        client,
        projectId: opts.project,
        environment,
        ttlSeconds,
        heartbeatIntervalSeconds,
        redactSecrets: opts.redact,
        command: cmd,
        args,
        includeDynamicDb: opts.db,
        dbScope,
        dbEnvKey: opts.dbEnv,
        databaseTargetId: opts.dbTarget,
      });

      process.exit(result.exitCode);
    }
  );

program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(`[AegisLease CLI Error] ${(err as Error).message}`);
  process.exit(1);
});
