import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client, DatabaseError } from "pg";
import {
  checkGrantableRoles, extendRoleExpiry, inspectLeaseRoles, parseDatabaseName, provisionRole,
  ResultTooLargeError, revokeRole, RoleNotGrantableError, runReadOnlyCursor, verifyConnectivity, type ClientSource,
} from "./pg-ops";
import {
  CONNECTOR_PROTOCOL_VERSION, DATABASE_KEY_REGEX, exportPublicKey, importPublicKey, keyIdOf,
  requestSigningInput, verifyJob, type AdvertisedDatabase, type Job, type JobResult, type SignedJob,
} from "./protocol";

export const CONNECTOR_VERSION = "0.1.0";
const KEY_MAX_AGE_MS = 30 * 24 * 3600_000;
const QUERY_CONCURRENCY = 4;

export interface DatabaseConfig {
  /** Admin connection string. It stays on this host. */
  url: string;
  /** Host (and optional port) lease holders use, when it differs from the one in `url`. */
  clientHost?: string;
}

export interface ConnectorConfig {
  apiUrl: string;
  /** Where the connector keeps its identity and private key (mode 0600). */
  statePath: string;
  databases: Record<string, DatabaseConfig>;
  log?: (level: "info" | "warn" | "error", message: string, extra?: Record<string, unknown>) => void;
}

interface ConnectorState {
  connectorId: string;
  privateKeyPem: string;
  keyCreatedAt: number;
  apiPublicKey: string;
  apiKeyId: string;
}

function readState(statePath: string): ConnectorState | null {
  try {
    return JSON.parse(fs.readFileSync(statePath, "utf8")) as ConnectorState;
  } catch {
    return null;
  }
}

function writeState(statePath: string, state: ConnectorState) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
  const tmp = `${statePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, statePath);
}

/** Checks the config before anything reaches the network. */
export function validateConfig(config: ConnectorConfig) {
  const api = new URL(config.apiUrl);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(api.hostname);
  if (api.protocol !== "https:" && !local) throw new Error("AEGIS_API_URL must use https://");
  const keys = Object.keys(config.databases);
  if (!keys.length) throw new Error("Configure at least one database");
  for (const key of keys) {
    if (!DATABASE_KEY_REGEX.test(key)) throw new Error(`Database name "${key}" must be lowercase letters, digits, - or _`);
    const url = new URL(config.databases[key]!.url);
    if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error(`Database "${key}" needs a postgresql:// URL`);
    parseDatabaseName(url.toString());
  }
}

/** The credential-free address lease holders use. Only this leaves the network. */
export function advertisedUrl(db: DatabaseConfig): string {
  const url = new URL(db.url);
  const client = new URL(`postgresql://${db.clientHost ?? url.host}`);
  const out = new URL(`postgresql://${client.host}${url.pathname}`);
  const sslmode = url.searchParams.get("sslmode");
  if (sslmode) out.searchParams.set("sslmode", sslmode);
  return out.toString();
}

function adminSource(db: DatabaseConfig): ClientSource {
  return async () => new Client({ connectionString: db.url, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
}

function leaseSource(db: DatabaseConfig, username: string, password: string): ClientSource {
  const url = new URL(db.url);
  url.username = username;
  url.password = password;
  return async () => new Client({ connectionString: url.toString(), connectionTimeoutMillis: 5000 });
}

class ApiClient {
  offsetMs = 0;
  constructor(private readonly apiUrl: string, private state: ConnectorState | null) {}

  setState(state: ConnectorState) { this.state = state; }
  now() { return Date.now() + this.offsetMs; }

  async call<T>(route: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const url = new URL(`/api/connector/${route}`, this.apiUrl);
    const text = JSON.stringify(body);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.state) {
      const timestamp = String(Math.round(this.now()));
      const nonce = crypto.randomBytes(16).toString("hex");
      const key = crypto.createPrivateKey(this.state.privateKeyPem);
      headers["x-aegis-connector"] = this.state.connectorId;
      headers["x-aegis-timestamp"] = timestamp;
      headers["x-aegis-nonce"] = nonce;
      headers["x-aegis-signature"] = crypto.sign(null, requestSigningInput("POST", url.pathname, timestamp, nonce, text), key).toString("base64");
    }
    const res = await fetch(url, { method: "POST", headers, body: text, signal });
    const json = await res.json().catch(() => ({})) as { error?: string; message?: string; serverTime?: string } & T;
    if (json.serverTime) this.offsetMs = Date.parse(json.serverTime) - Date.now();
    // Error responses carry no body time; the Date header is close enough for a 60 s window.
    else if (json.error === "CONNECTOR_CLOCK_SKEW" && res.headers.get("date")) {
      this.offsetMs = Date.parse(res.headers.get("date")!) - Date.now();
    }
    if (!res.ok) {
      const err = new Error(json.message ?? `HTTP ${res.status}`) as Error & { code?: string; status?: number };
      err.code = json.error;
      err.status = res.status;
      throw err;
    }
    return json;
  }
}

/** Exchanges a one-time enrollment token for this connector's own key pair. */
export async function enrollConnector(config: ConnectorConfig, token: string) {
  validateConfig(config);
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const api = new ApiClient(config.apiUrl, null);
  const res = await api.call<{ connectorId: string; apiPublicKey: string; apiKeyId: string }>("enroll", {
    token, publicKey: exportPublicKey(publicKey), protocolVersion: CONNECTOR_PROTOCOL_VERSION, version: CONNECTOR_VERSION,
    databases: describeDatabases(config),
  });
  if (keyIdOf(res.apiPublicKey) !== res.apiKeyId) throw new Error("The API's signing key doesn't match its key ID");
  writeState(config.statePath, {
    connectorId: res.connectorId, privateKeyPem: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    keyCreatedAt: Date.now(), apiPublicKey: res.apiPublicKey, apiKeyId: res.apiKeyId,
  });
  return { connectorId: res.connectorId };
}

function describeDatabases(config: ConnectorConfig): AdvertisedDatabase[] {
  return Object.entries(config.databases).map(([key, db]) => ({ key, clientUrl: advertisedUrl(db) }));
}

async function rotateKeyIfOld(config: ConnectorConfig, api: ApiClient, state: ConnectorState): Promise<ConnectorState> {
  if (Date.now() - state.keyCreatedAt < KEY_MAX_AGE_MS) return state;
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  await api.call("rotate-key", { publicKey: exportPublicKey(publicKey) });
  const next = { ...state, privateKeyPem: privateKey.export({ format: "pem", type: "pkcs8" }).toString(), keyCreatedAt: Date.now() };
  writeState(config.statePath, next);
  api.setState(next);
  return next;
}

function failure(jobId: string, err: unknown): JobResult {
  if (err instanceof RoleNotGrantableError) return { jobId, ok: false, code: err.code, message: err.message };
  // The API reports this like a database refusal, with its own code in place of a SQLSTATE.
  if (err instanceof ResultTooLargeError) return { jobId, ok: false, code: "DATABASE_ERROR", message: err.message, sqlState: err.code };
  if (err instanceof DatabaseError) {
    return { jobId, ok: false, code: "DATABASE_ERROR", message: err.message.slice(0, 2000), ...(err.code && { sqlState: err.code }) };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { jobId, ok: false, code: "FAILED", message: message.slice(0, 2000) };
}

/** Runs one verified job against the local database. */
export async function executeJob(config: ConnectorConfig, job: Job): Promise<JobResult> {
  const db = config.databases[job.database];
  if (!db) return { jobId: job.id, ok: false, code: "UNKNOWN_DATABASE", message: `This connector has no database named ${job.database}` };
  const admin = adminSource(db);
  const databaseName = parseDatabaseName(db.url);
  const op = job.op;
  try {
    switch (op.op) {
      case "describe": {
        await verifyConnectivity(admin);
        return { jobId: job.id, ok: true, value: { clientUrl: advertisedUrl(db) } };
      }
      case "check_roles":
        return { jobId: job.id, ok: true, value: await checkGrantableRoles(admin, op.roleNames) };
      case "provision":
        await provisionRole(admin, {
          roleName: op.roleName, password: op.password, scope: op.scope, expiresAt: new Date(op.expiresAt), databaseName,
          defaultSchema: op.defaultSchema, ownershipMarker: op.ownershipMarker, grantRole: op.grantRole,
        });
        return { jobId: job.id, ok: true, value: { clientUrl: advertisedUrl(db) } };
      case "revoke":
        return { jobId: job.id, ok: true, value: await revokeRole(admin, {
          roleName: op.roleName, databaseName, defaultSchema: op.defaultSchema, ownershipMarker: op.ownershipMarker,
        }) };
      case "extend":
        await extendRoleExpiry(admin, { roleName: op.roleName, newExpiresAt: new Date(op.newExpiresAt), ownershipMarker: op.ownershipMarker });
        return { jobId: job.id, ok: true, value: {} };
      case "inventory": {
        const found = await inspectLeaseRoles(admin, op.targetId);
        return { jobId: job.id, ok: true, value: {
          ...found, roles: found.roles.map((r) => ({ ...r, deadline: r.deadline ? r.deadline.toISOString() : null })),
        } };
      }
      case "query":
        return { jobId: job.id, ok: true, value: await runReadOnlyCursor(leaseSource(db, op.username, op.password), op.sql, op.maxRows) };
    }
  } catch (err) {
    return failure(job.id, err);
  }
}

/**
 * Polls the API for signed jobs and runs them. Role changes run one at a time,
 * in the order the API queued them, so a late provision can never overtake the
 * revoke queued after it. Read-only queries run alongside.
 */
export function startConnector(config: ConnectorConfig) {
  validateConfig(config);
  const log = config.log ?? ((level, message, extra) => console[level === "info" ? "log" : level](`[aegislease-connector] ${message}`, extra ?? ""));
  const initial = readState(config.statePath);
  if (!initial) throw new Error(`No connector identity at ${config.statePath}. Run "aegislease-connector enroll" first.`);
  let state: ConnectorState = initial;
  const api = new ApiClient(config.apiUrl, state);
  const apiKey = importPublicKey(state.apiPublicKey);
  const seen = new Map<string, number>();
  let ddl: Promise<unknown> = Promise.resolve();
  let queries = 0;
  const waiting: Array<() => void> = [];
  const abort = new AbortController();
  let stopped = false;

  const report = async (result: JobResult) => {
    for (let attempt = 0; attempt < 5 && !stopped; attempt++) {
      try {
        await api.call("results", { results: [result] });
        return;
      } catch (err) {
        log("warn", "Could not report a job result; retrying", { jobId: result.jobId, error: (err as Error).message });
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
  };

  const runQuery = async (job: Job) => {
    while (queries >= QUERY_CONCURRENCY) await new Promise<void>((r) => waiting.push(r));
    queries++;
    try {
      await report(await executeJob(config, job));
    } finally {
      queries--;
      waiting.shift()?.();
    }
  };

  const accept = (signed: SignedJob) => {
    const checked = verifyJob(signed, apiKey, state.apiKeyId, state.connectorId, api.now());
    if (!checked.ok) {
      log("warn", `Refused a job: ${checked.reason}`);
      return;
    }
    const job = checked.job;
    if (seen.has(job.id)) return;
    seen.set(job.id, job.notAfter);
    for (const [id, notAfter] of seen) if (notAfter < api.now()) seen.delete(id);
    if (job.op.op === "query") {
      void runQuery(job);
    } else {
      ddl = ddl.then(async () => {
        // Re-check the deadline when the job's turn comes: the API has given up on it by then.
        if (job.notAfter < api.now()) return report({ jobId: job.id, ok: false, code: "DEADLINE_PASSED", message: "The job's deadline passed before it ran" });
        return report(await executeJob(config, job));
      }).catch((err) => log("error", "Job failed unexpectedly", { error: (err as Error).message }));
    }
  };

  const loop = (async () => {
    let backoff = 1000;
    try {
      state = await rotateKeyIfOld(config, api, state);
    } catch (err) {
      log("warn", "Key rotation failed; keeping the current key", { error: (err as Error).message });
    }
    log("info", `Connected as ${state.connectorId}`, { databases: Object.keys(config.databases) });
    while (!stopped) {
      try {
        const res = await api.call<{ jobs: SignedJob[] }>("poll", {
          protocolVersion: CONNECTOR_PROTOCOL_VERSION, version: CONNECTOR_VERSION, databases: describeDatabases(config),
        }, abort.signal);
        for (const signed of res.jobs ?? []) accept(signed);
        backoff = 1000;
      } catch (err) {
        if (stopped) break;
        const e = err as Error & { code?: string; status?: number };
        if (e.status === 401 && e.code === "CONNECTOR_REVOKED") {
          log("error", "This connector was removed in AegisLease. Stopping.");
          stopped = true;
          break;
        }
        if (e.status === 426) {
          log("error", "The API needs a newer connector. Stopping.", { error: e.message });
          stopped = true;
          break;
        }
        log("warn", "Poll failed; retrying", { error: e.message, retryInMs: backoff });
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
  })();

  return {
    connectorId: state.connectorId,
    async stop() {
      stopped = true;
      abort.abort();
      await loop.catch(() => undefined);
      await ddl.catch(() => undefined);
    },
  };
}
