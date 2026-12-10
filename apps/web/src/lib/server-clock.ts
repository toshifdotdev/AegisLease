"use client";

import { useEffect, useState } from "react";

// Difference between the API's clock and this device's, so a laptop that is
// a few minutes off can't make a countdown say access ended (or hasn't).
let offsetMs = 0;

/** Records the server time from a response, using the request midpoint. */
export function syncServerClock(serverIso: string | undefined, sentAt: number, receivedAt: number) {
  const server = serverIso ? Date.parse(serverIso) : NaN;
  if (Number.isNaN(server)) return;
  offsetMs = server - (sentAt + receivedAt) / 2;
}

export const serverNow = () => Date.now() + offsetMs;

/** Server-aligned "now" that re-renders every `intervalMs`. */
export function useServerNow(intervalMs = 1000) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
