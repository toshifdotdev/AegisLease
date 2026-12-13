import { Prisma } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { HttpError } from "../utils/http-error";
import { log } from "../utils/logger";

// Prisma: can't reach the database, it timed out or closed the connection, the
// connection pool stayed full, or a transaction ran out of time.
const DATABASE_UNAVAILABLE_CODES = new Set(["P1001", "P1002", "P1008", "P1017", "P2024", "P2028"]);

/**
 * True when the database or Redis couldn't be reached, as opposed to a bug. These
 * answer 503 with Retry-After, so clients and load balancers retry instead of
 * treating them as a failed request.
 */
export function isDependencyUnavailable(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientInitializationError) return true;
  if (err instanceof Prisma.PrismaClientKnownRequestError) return DATABASE_UNAVAILABLE_CODES.has(err.code);
  if (!(err instanceof Error)) return false;
  // ioredis: the retry limit was reached, a command timed out, or the offline queue is off.
  if (err.name === "MaxRetriesPerRequestError") return true;
  return /^(Command timed out|Connection is closed\.?|Stream isn't writeable and enableOfflineQueue options is false)$/.test(err.message)
    || /^OOM command not allowed/.test(err.message);
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  // A streamed response (an audit export) already sent its status: Express ends the
  // connection, so the client sees an incomplete download rather than a JSON body.
  if (res.headersSent) {
    log("warn", "error after the response started", {
      requestId: (res.locals.requestId as string | undefined) ?? null,
      error: err instanceof Error ? err.message : String(err),
    });
    next(err);
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: "VALIDATION_ERROR",
      message: "Invalid request payload",
      details: err.errors.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  if (err instanceof HttpError) {
    res.status(err.statusCode).json({
      error: err.code,
      blockers: err.blockers,
      message: err.message,
    });
    return;
  }

  // Body-parser errors are the client's: malformed JSON or an oversized body.
  const parserType = typeof err === "object" && err !== null ? (err as { type?: unknown }).type : undefined;
  if (parserType === "entity.parse.failed") {
    res.status(400).json({ error: "INVALID_JSON", message: "The request body isn't valid JSON" });
    return;
  }
  if (parserType === "entity.too.large") {
    res.status(413).json({ error: "PAYLOAD_TOO_LARGE", message: "The request body is too large" });
    return;
  }

  if (isDependencyUnavailable(err)) {
    log("warn", "dependency unavailable", {
      requestId: (res.locals.requestId as string | undefined) ?? null,
      error: err instanceof Error ? err.message : String(err),
    });
    res.setHeader("Retry-After", "5");
    res.status(503).json({
      error: "SERVICE_UNAVAILABLE",
      message: "AegisLease can't reach its database or cache right now. Try again in a few seconds.",
    });
    return;
  }

  log("error", "unhandled API error", {
    requestId: (res.locals.requestId as string | undefined) ?? null,
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  res.status(500).json({
    error: "INTERNAL_SERVER_ERROR",
    message: "An unexpected internal server error occurred",
  });
}
