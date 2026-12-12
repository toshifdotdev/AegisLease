import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { HttpError } from "../utils/http-error";
import { log } from "../utils/logger";

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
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
