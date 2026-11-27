import crypto from "node:crypto";
import type { RequestHandler } from "express";

const REQUEST_ID_HEADER = "x-request-id";

// Inbound correlation ids from tracing proxies are trusted only when they look
// like sane opaque tokens (UUIDs, trace ids); anything else is replaced.
const SAFE_REQUEST_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_.-]{7,63}$/;

/**
 * Browsers enforce HSTS globally once seen, so the header is only sent when the
 * API actually runs behind HTTPS (production). Sending it on plain-HTTP test or
 * localhost runs would pin browsers to HTTPS for 1 year.
 */
const HSTS_HEADER = "max-age=31536000; includeSubDomains";

const PERMISSIONS_POLICY =
  "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()";

/**
 * Propagates or mints an `x-request-id` correlation id on every request and
 * echoes it back on the response, so audit ledger entries, proxied upstream
 * calls, and client support tickets can all be tied to one log line.
 */
export const attachRequestId: RequestHandler = (req, res, next) => {
  const inbound = req.headers[REQUEST_ID_HEADER];
  const requestId =
    typeof inbound === "string" && SAFE_REQUEST_ID_REGEX.test(inbound)
      ? inbound
      : crypto.randomUUID();

  res.setHeader(REQUEST_ID_HEADER, requestId);
  res.locals.requestId = requestId;
  next();
};

/**
 * Baseline production security headers applied to every API response,
 * including error responses produced by the error handler.
 */
export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", PERMISSIONS_POLICY);

  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", HSTS_HEADER);
  }

  next();
};
