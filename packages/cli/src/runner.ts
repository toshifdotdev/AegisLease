import { spawn, type StdioOptions } from "node:child_process";
import os from "node:os";
import type { EnvironmentName, LeaseScope } from "@aegislease/shared";
import { AegisApiClient } from "./api-client";

export interface RunWithLeaseOptions {
  client: AegisApiClient;
  projectId: string;
  environment: EnvironmentName;
  ttlSeconds: number;
  command: string;
  args: string[];
  includeDynamicDb?: boolean;
  dbScope?: LeaseScope;
  dbEnvKey?: string;
  databaseTargetId?: string;
  heartbeatIntervalSeconds?: number;
  redactSecrets?: boolean;
  stdio?: StdioOptions;
  captureStdout?: boolean;
}

export interface RunWithLeaseResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  acquiredLeaseIds: string[];
  revokedLeaseIds: string[];
  redactedCount: number;
}

/**
 * Scrubs any leased secret values or dynamic credentials from stdout/stderr text
 * so accidental console.log(process.env) or stack trace dumps never leak secrets into CI logs.
 */
export function redactSensitiveText(
  text: string,
  sensitiveValues: string[]
): { output: string; replacements: number } {
  if (!text || sensitiveValues.length === 0) {
    return { output: text, replacements: 0 };
  }

  const normalized = Array.from(
    new Set(
      sensitiveValues
        .map((v) => v.trim())
        .filter((v) => v.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  let output = text;
  let replacements = 0;

  for (const secret of normalized) {
    if (output.includes(secret)) {
      const parts = output.split(secret);
      replacements += parts.length - 1;
      output = parts.join("[REDACTED:AEGIS]");
    }
  }

  return { output, replacements };
}

/**
 * Fetches ephemeral secrets + optional dynamic PostgreSQL role into RAM,
 * spawns the target child process without writing any `.env` file to disk,
 * scrubs accidental secret leaks from stdout/stderr, optionally sends Dead-Man's Switch
 * heartbeats, and revokes all acquired leases on exit or SIGINT/SIGTERM.
 */
export async function runWithEphemeralLease(
  options: RunWithLeaseOptions
): Promise<RunWithLeaseResult> {
  const acquiredLeaseIds: string[] = [];
  const revokedLeaseIds: string[] = [];
  const injectedEnv: Record<string, string> = {};
  const sensitiveValues: string[] = [];
  const issuedTo = `cli:${os.hostname()}`;
  const shouldRedact = options.captureStdout
    ? options.redactSecrets === true
    : options.redactSecrets !== false;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let redactedCount = 0;

  try {
    const envBundle = await options.client.issueEnvBundleLease({
      projectId: options.projectId,
      environment: options.environment,
      ttlSeconds: options.ttlSeconds,
      heartbeatIntervalSeconds: options.heartbeatIntervalSeconds,
      issuedTo,
    });
    acquiredLeaseIds.push(envBundle.lease.id);
    Object.assign(injectedEnv, envBundle.secrets);
    sensitiveValues.push(...Object.values(envBundle.secrets));

    if (options.includeDynamicDb) {
      const dbLease = await options.client.issueDynamicPostgresLease({
        projectId: options.projectId,
        environment: options.environment,
        scope: options.dbScope ?? "READ_ONLY",
        ttlSeconds: options.ttlSeconds,
        heartbeatIntervalSeconds: options.heartbeatIntervalSeconds,
        databaseTargetId: options.databaseTargetId,
        issuedTo,
      });
      acquiredLeaseIds.push(dbLease.lease.id);
      const dbVarName = options.dbEnvKey ?? "DATABASE_URL";
      injectedEnv[dbVarName] = dbLease.credentials.connectionUrl;
      sensitiveValues.push(
        dbLease.credentials.connectionUrl,
        dbLease.credentials.password,
        encodeURIComponent(dbLease.credentials.password)
      );
    }

    if (
      options.heartbeatIntervalSeconds &&
      options.heartbeatIntervalSeconds >= 5 &&
      acquiredLeaseIds.length > 0
    ) {
      heartbeatTimer = setInterval(() => {
        for (const leaseId of acquiredLeaseIds) {
          options.client.sendLeaseHeartbeat(leaseId).catch(() => {
            // Best-effort heartbeat; server Dead-Man's Switch handles prolonged silence
          });
        }
      }, options.heartbeatIntervalSeconds * 1000);
      heartbeatTimer.unref?.();
    }

    const usePipedStreams =
      options.captureStdout || (shouldRedact && options.stdio === undefined);

    const stdioMode: StdioOptions = options.captureStdout
      ? ["ignore", "pipe", "pipe"]
      : usePipedStreams
      ? ["inherit", "pipe", "pipe"]
      : options.stdio ?? "inherit";

    const childEnv = { ...process.env };
    delete childEnv.AEGIS_API_TOKEN;
    const child = spawn(options.command, options.args, {
      stdio: stdioMode,
      shell: process.platform === "win32" && !options.command.endsWith(".exe"),
      env: {
        ...childEnv,
        ...injectedEnv,
        AEGIS_LEASE_ACTIVE: "1",
      },
    });

    let stdout = "";
    let stderr = "";

    if (usePipedStreams) {
      child.stdout?.on("data", (chunk: Buffer) => {
        const raw = chunk.toString("utf8");
        const processed = shouldRedact
          ? redactSensitiveText(raw, sensitiveValues)
          : { output: raw, replacements: 0 };
        redactedCount += processed.replacements;

        if (options.captureStdout) {
          stdout += processed.output;
        } else {
          process.stdout.write(processed.output);
        }
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        const raw = chunk.toString("utf8");
        const processed = shouldRedact
          ? redactSensitiveText(raw, sensitiveValues)
          : { output: raw, replacements: 0 };
        redactedCount += processed.replacements;

        if (options.captureStdout) {
          stderr += processed.output;
        } else {
          process.stderr.write(processed.output);
        }
      });
    }

    const forwardSigint = () => {
      child.kill("SIGINT");
    };
    const forwardSigterm = () => {
      child.kill("SIGTERM");
    };

    process.on("SIGINT", forwardSigint);
    process.on("SIGTERM", forwardSigterm);

    const exitCode = await new Promise<number>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => resolve(code ?? 0));
    }).finally(() => {
      process.off("SIGINT", forwardSigint);
      process.off("SIGTERM", forwardSigterm);
      for (const key of Object.keys(injectedEnv)) {
        injectedEnv[key] = "";
      }
      sensitiveValues.fill("");
    });

    return {
      exitCode,
      stdout,
      stderr,
      acquiredLeaseIds,
      revokedLeaseIds,
      redactedCount,
    };
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }
    await Promise.all(
      acquiredLeaseIds.map(async (leaseId) => {
        try {
          await options.client.revokeLease(leaseId, "cli_process_exit");
          revokedLeaseIds.push(leaseId);
        } catch {
          // Best-effort revoke; server TTL reaper + Dead-Man's Switch guarantee cleanup if offline
        }
      })
    );
  }
}
