#!/usr/bin/env node
import os from "node:os";
import path from "node:path";
import { enrollConnector, startConnector, type ConnectorConfig, type DatabaseConfig } from "./agent";

/**
 * aegislease-connector — runs inside your network and connects out to AegisLease.
 *
 *   AEGIS_API_URL          https://aegis.example.com
 *   AEGIS_CONNECTOR_DATABASES
 *       JSON: {"payments": "postgresql://aegis_admin:…@10.0.0.5:5432/payments?sslmode=verify-full"}
 *       or {"payments": {"url": "…", "clientHost": "payments-db.internal:5432"}}
 *   AEGIS_CONNECTOR_STATE  identity file (default ~/.aegislease-connector/state.json)
 *
 *   aegislease-connector enroll <one-time token>
 *   aegislease-connector run
 */
function loadConfig(): ConnectorConfig {
  const apiUrl = process.env.AEGIS_API_URL;
  if (!apiUrl) throw new Error("Set AEGIS_API_URL");
  let raw: Record<string, string | DatabaseConfig>;
  try {
    raw = JSON.parse(process.env.AEGIS_CONNECTOR_DATABASES ?? "{}");
  } catch {
    throw new Error("AEGIS_CONNECTOR_DATABASES must be JSON");
  }
  const databases = Object.fromEntries(Object.entries(raw).map(([key, value]) =>
    [key, typeof value === "string" ? { url: value } : value]));
  return {
    apiUrl,
    statePath: process.env.AEGIS_CONNECTOR_STATE ?? path.join(os.homedir(), ".aegislease-connector", "state.json"),
    databases,
  };
}

async function main() {
  const [command, token] = process.argv.slice(2);
  const config = loadConfig();
  if (command === "enroll") {
    if (!token) throw new Error("Usage: aegislease-connector enroll <token>");
    const { connectorId } = await enrollConnector(config, token);
    console.log(`Enrolled as ${connectorId}. Start it with: aegislease-connector run`);
    return;
  }
  if (command !== "run") throw new Error("Usage: aegislease-connector enroll <token> | run");
  const connector = startConnector(config);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void connector.stop().then(() => process.exit(0)));
  }
}

main().catch((err: Error) => {
  console.error(`aegislease-connector: ${err.message}`);
  process.exit(1);
});
