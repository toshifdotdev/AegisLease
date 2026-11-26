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
  stdio?: StdioOptions;
  captureStdout?: boolean;
}

export interface RunWithLeaseResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  acquiredLeaseIds: string[];
  revokedLeaseIds: string[];
}

/**
 * Fetches ephemeral secrets + optional dynamic PostgreSQL role into RAM,
 * spawns the target child process without writing any `.env` file to disk,
 * and revokes all acquired leases on exit or SIGINT/SIGTERM.
 */
export async function runWithEphemeralLease(
  options: RunWithLeaseOptions
): Promise<RunWithLeaseResult> {
  const acquiredLeaseIds: string[] = [];
  const revokedLeaseIds: string[] = [];
  const injectedEnv: Record<string, string> = {};
  const issuedTo = `cli:${os.hostname()}`;

  try {
    const envBundle = await options.client.issueEnvBundleLease({
      projectId: options.projectId,
      environment: options.environment,
      ttlSeconds: options.ttlSeconds,
      issuedTo,
    });
    acquiredLeaseIds.push(envBundle.lease.id);
    Object.assign(injectedEnv, envBundle.secrets);

    if (options.includeDynamicDb) {
      const dbLease = await options.client.issueDynamicPostgresLease({
        projectId: options.projectId,
        environment: options.environment,
        scope: options.dbScope ?? "READ_ONLY",
        ttlSeconds: options.ttlSeconds,
        databaseTargetId: options.databaseTargetId,
        issuedTo,
      });
      acquiredLeaseIds.push(dbLease.lease.id);
      const dbVarName = options.dbEnvKey ?? "DATABASE_URL";
      injectedEnv[dbVarName] = dbLease.credentials.connectionUrl;
    }

    const stdioMode: StdioOptions = options.captureStdout
      ? ["ignore", "pipe", "pipe"]
      : options.stdio ?? "inherit";

    const child = spawn(options.command, options.args, {
      stdio: stdioMode,
      shell: process.platform === "win32" && !options.command.endsWith(".exe"),
      env: {
        ...process.env,
        ...injectedEnv,
        AEGIS_LEASE_ACTIVE: "1",
      },
    });

    let stdout = "";
    let stderr = "";

    if (options.captureStdout) {
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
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
      // Wipe injected plaintext secrets from parent CLI object map
      for (const key of Object.keys(injectedEnv)) {
        injectedEnv[key] = "";
      }
    });

    return {
      exitCode,
      stdout,
      stderr,
      acquiredLeaseIds,
      revokedLeaseIds,
    };
  } finally {
    await Promise.all(
      acquiredLeaseIds.map(async (leaseId) => {
        try {
          await options.client.revokeLease(leaseId, "cli_process_exit");
          revokedLeaseIds.push(leaseId);
        } catch {
          // Best-effort revoke; server TTL reaper still guarantees cleanup if offline
        }
      })
    );
  }
}
