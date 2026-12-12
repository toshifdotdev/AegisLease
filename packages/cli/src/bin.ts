#!/usr/bin/env node
import { Command } from "commander";
import { EnvironmentNameSchema, LeaseScopeSchema } from "@aegislease/shared";
import { AegisApiClient } from "./api-client";
import { loadCliConfig, saveCliConfig } from "./config-store";
import { runWithEphemeralLease } from "./runner";

const program = new Command();

program
  .name("aegislease")
  .enablePositionalOptions()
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

program
  .command("burn")
  .description(
    "Create a one-time burn-after-reading secret link (payload stored encrypted in Redis RAM, destroyed on first read)"
  )
  .option("--payload <text>", "Secret text to share (use --file to read from a file instead)")
  .option("--file <path>", "Read the secret payload from a file (e.g. ./staging.key)")
  .option("--label <label>", "Optional label shown in the metadata preview", undefined)
  .option("--ttl <duration>", "Time to live: 15m, 1h, 24h or plain seconds (max 24h)", "15m")
  .option("--web-url <url>", "Base URL of the AegisLease web app for the shareable link", "http://localhost:3000")
  .action(
    async (opts: {
      payload?: string;
      file?: string;
      label?: string;
      ttl: string;
      webUrl: string;
    }) => {
      const ttlSeconds = parseDurationSeconds(opts.ttl);
      if (ttlSeconds < 30 || ttlSeconds > 86400) {
        throw new Error("TTL must be between 30 seconds and 24 hours");
      }

      let payload = opts.payload;
      if (opts.file) {
        if (payload !== undefined) {
          throw new Error("Use either --payload or --file, not both");
        }
        const fs = await import("node:fs");
        payload = fs.readFileSync(opts.file, "utf8");
      }
      if (!payload || payload.length === 0) {
        throw new Error("Nothing to share: pass --payload <text> or --file <path>");
      }

      const cfg = loadCliConfig();
      // Burn links work anonymously too — a configured token just scopes the
      // audit entry to the caller's organization.
      const client = new AegisApiClient({
        apiUrl: cfg.apiUrl,
        apiToken: cfg.apiToken ?? "",
      });

      const result = await client.createBurnLink({
        payload,
        ttlSeconds,
        label: opts.label,
      });

      const shareUrl = `${opts.webUrl.replace(/\/+$/, "")}/burn/${result.token}`;
      console.log("[AegisLease] One-time burn link created:");
      console.log(`  ${shareUrl}`);
      console.log(`  token: ${result.token}`);
      console.log(
        `  expires: ${result.expiresAt} (ttl ${result.ttlSeconds}s)${opts.label ? `, label: ${opts.label}` : ""}`
      );
      console.log("  The payload self-destructs on the first reveal (atomic GETDEL).");
    }
  );

// "15m" | "1h" | "24h" | "900" -> seconds
function parseDurationSeconds(raw: string): number {
  const match = /^(\d+)(s|m|h|d)?$/i.exec(raw.trim());
  if (!match) {
    throw new Error(`Invalid duration "${raw}" — use forms like 30s, 15m, 1h, 24h or plain seconds`);
  }
  const amount = Number(match[1]);
  const unit = (match[2] ?? "s").toLowerCase();
  const factor = unit === "s" ? 1 : unit === "m" ? 60 : unit === "h" ? 3600 : 86400;
  return Math.floor(amount * factor);
}

program
  .command("export")
  .description(
    "Print resolved environment secrets (with personal overrides + ${VAR} interpolation) to stdout — RAM only, never written to disk; the lease is revoked immediately after"
  )
  .requiredOption("-p, --project <projectId>", "Target Project UUID")
  .option("-e, --env <environment>", "Environment (dev | staging | prod)", "dev")
  .option("--format <format>", "Output format: dotenv | json", "dotenv")
  .option("--ttl <seconds>", "Lease TTL in seconds", "300")
  .action(
    async (opts: {
      project: string;
      env: string;
      format: string;
      ttl: string;
    }) => {
      const environment = EnvironmentNameSchema.parse(opts.env);
      const ttlSeconds = Number(opts.ttl);
      const cfg = loadCliConfig();
      const client = new AegisApiClient(cfg);

      const bundle = await client.issueEnvBundleLease({
        projectId: opts.project,
        environment,
        ttlSeconds,
      });

      if (opts.format === "json") {
        process.stdout.write(JSON.stringify(bundle.secrets, null, 2) + "\n");
      } else {
        const lines = Object.entries(bundle.secrets).map(
          ([key, value]) => `${key}=${JSON.stringify(value)}`
        );
        process.stdout.write(lines.join("\n") + "\n");
      }

      // Clean up immediately — the values were consumed; nothing should keep
      // an active lease around longer than the printed output.
      await client.revokeLease(bundle.lease.id, "cli_export_consumed").catch(() => undefined);
    }
  );

program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(`[AegisLease CLI Error] ${(err as Error).message}`);
  process.exit(1);
});
