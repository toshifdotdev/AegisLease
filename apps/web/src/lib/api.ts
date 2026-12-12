export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") ??
  "http://localhost:4000";

export interface StoredSession {
  accessToken: string;
  refreshToken: string;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly payload: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code = "API_ERROR",
    payload: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export function getStoredSession(): StoredSession | null {
  if (typeof window === "undefined") return null;
  const accessToken = window.localStorage.getItem("aegis_access_token");
  const refreshToken = window.localStorage.getItem("aegis_refresh_token");
  if (!accessToken || !refreshToken) return null;
  return { accessToken, refreshToken };
}

export function saveStoredSession(session: StoredSession): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem("aegis_access_token", session.accessToken);
  window.localStorage.setItem("aegis_refresh_token", session.refreshToken);
}

export function clearStoredSession(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem("aegis_access_token");
  window.localStorage.removeItem("aegis_refresh_token");
}

/**
 * Deduplicates concurrent 401 refresh calls so parallel dashboard fetches
 * never trigger server-side Refresh-Token Reuse family revocation.
 */
let inflightRefresh: Promise<StoredSession | null> | null = null;

async function refreshSessionOnce(currentRefreshToken: string): Promise<StoredSession | null> {
  if (inflightRefresh) {
    return inflightRefresh;
  }

  inflightRefresh = (async () => {
    try {
      // Check if another tab/call already rotated the token
      const latest = getStoredSession();
      if (latest && latest.refreshToken !== currentRefreshToken) {
        return latest;
      }

      const refreshRes = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: currentRefreshToken }),
      });

      if (!refreshRes.ok) {
        // Another tab may have rotated the same token a moment earlier. Use its tokens
        // rather than signing every tab out.
        const rotatedElsewhere = getStoredSession();
        if (rotatedElsewhere && rotatedElsewhere.refreshToken !== currentRefreshToken) {
          return rotatedElsewhere;
        }
        clearStoredSession();
        return null;
      }

      const nextTokens = (await refreshRes.json()) as StoredSession;
      saveStoredSession(nextTokens);
      return nextTokens;
    } catch {
      return null;
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

async function rawAuthenticatedFetch(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<Response> {
  const session = options.skipAuth ? null : getStoredSession();
  const headers = new Headers(options.headers ?? {});
  if (
    !headers.has("Content-Type") &&
    options.body !== undefined &&
    typeof options.body === "string"
  ) {
    headers.set("Content-Type", "application/json");
  }
  if (session?.accessToken) {
    headers.set("Authorization", `Bearer ${session.accessToken}`);
  }

  let res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && session?.refreshToken && !options.skipAuth) {
    const nextTokens = await refreshSessionOnce(session.refreshToken);
    if (nextTokens?.accessToken) {
      headers.set("Authorization", `Bearer ${nextTokens.accessToken}`);
      res = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        headers,
      });
    }
  }

  return res;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<T> {
  const res = await rawAuthenticatedFetch(path, options);
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;

  if (!res.ok) {
    const message =
      typeof payload?.message === "string"
        ? payload.message
        : `Request failed (${res.status})`;
    const code =
      typeof payload?.error === "string" ? payload.error : `HTTP_${res.status}`;
    throw new ApiError(message, res.status, code, payload);
  }

  return payload as T;
}

export async function apiFetchText(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<string> {
  const res = await rawAuthenticatedFetch(path, options);
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const message =
      typeof payload?.message === "string"
        ? payload.message
        : `Download failed (${res.status})`;
    const code =
      typeof payload?.error === "string" ? payload.error : `HTTP_${res.status}`;
    throw new ApiError(message, res.status, code, payload);
  }
  return res.text();
}

/** Fetches a binary response (such as a workspace logo) with the session attached. */
export async function apiFetchBlob(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<Blob> {
  const res = await rawAuthenticatedFetch(path, options);
  if (!res.ok) {
    throw new ApiError(`Request failed (${res.status})`, res.status, `HTTP_${res.status}`);
  }
  return res.blob();
}

/**
 * Reads a server-sent event stream with the session in the Authorization
 * header (EventSource can't send headers, and a token in the URL ends up in
 * proxy and server logs). Resolves when the stream ends; rejects on failure.
 */
export async function streamEvents(
  path: string,
  onEvent: (event: string, data: string) => void,
  signal: AbortSignal
): Promise<void> {
  const res = await rawAuthenticatedFetch(path, { headers: { Accept: "text/event-stream" }, signal });
  if (!res.ok || !res.body) {
    throw new ApiError(`Stream failed (${res.status})`, res.status, `HTTP_${res.status}`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (data.length) onEvent(event, data.join("\n"));
    }
  }
}
