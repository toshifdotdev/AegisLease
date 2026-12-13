import type { Response } from "express";
import { createBullMqConnection } from "../../config/redis";
import { log } from "../../utils/logger";
import { AUDIT_STREAM_CHANNEL } from "./audit.service";

type Listener = (organizationId: string, rawMessage: string) => void;

/**
 * One Redis subscription per API instance, shared by every open live audit stream.
 * A connection per browser tab would multiply Redis connections, and Redis would
 * send every workspace's entries once per tab. ioredis resubscribes after a reconnect.
 */
let subscriber: ReturnType<typeof createBullMqConnection> | null = null;
const listeners = new Set<Listener>();
const openStreams = new Set<Response>();

function ensureSubscribed() {
  if (subscriber) return;
  subscriber = createBullMqConnection();
  subscriber.on("message", (channel: string, rawMessage: string) => {
    if (channel !== AUDIT_STREAM_CHANNEL) return;
    let organizationId: unknown;
    try {
      organizationId = (JSON.parse(rawMessage) as { organizationId?: unknown }).organizationId;
    } catch {
      return; // Ignore malformed messages
    }
    if (typeof organizationId !== "string") return;
    for (const listener of listeners) listener(organizationId, rawMessage);
  });
  subscriber.on("error", (err: Error) => log("warn", "audit stream subscription error", { error: err.message }));
  subscriber.subscribe(AUDIT_STREAM_CHANNEL).catch((err: Error) =>
    log("warn", "audit stream subscription failed; retrying on reconnect", { error: err.message }));
}

/** Registers one open stream. Returns the function that removes it. */
export function addAuditStream(res: Response, listener: Listener): () => void {
  ensureSubscribed();
  listeners.add(listener);
  openStreams.add(res);
  return () => {
    listeners.delete(listener);
    openStreams.delete(res);
  };
}

/**
 * Ends every open stream, so browsers reconnect to another instance during a
 * shutdown instead of holding this one open until it's killed.
 */
export async function closeAuditStreams(): Promise<void> {
  for (const res of openStreams) res.end();
  openStreams.clear();
  listeners.clear();
  const current = subscriber;
  subscriber = null;
  await current?.quit().catch(() => undefined);
}
