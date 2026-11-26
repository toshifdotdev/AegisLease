export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") ??
  "http://localhost:4000";

export interface StoredSession {
  accessToken: string;
  refreshToken: string;
}

export function getStoredSession(): StoredSession | null {
  if (typeof window === "undefined") return null;
  const accessToken = window.localStorage.getItem("aegis_access_token");
  const refreshToken = window.localStorage.getItem("aegis_refresh_token");
  if (!accessToken || !refreshToken) return null;
  return { accessToken, refreshToken };
}

export function saveStoredSession(session: StoredSession): void {
  window.localStorage.setItem("aegis_access_token", session.accessToken);
  window.localStorage.setItem("aegis_refresh_token", session.refreshToken);
}

export function clearStoredSession(): void {
  window.localStorage.removeItem("aegis_access_token");
  window.localStorage.removeItem("aegis_refresh_token");
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<T> {
  const session = options.skipAuth ? null : getStoredSession();
  const headers = new Headers(options.headers ?? {});
  if (!headers.has("Content-Type") && options.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (session?.accessToken) {
    headers.set("Authorization", `Bearer ${session.accessToken}`);
  }

  let res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  // Automatic silent refresh-token rotation on 401
  if (res.status === 401 && session?.refreshToken && !options.skipAuth) {
    const refreshRes = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    });

    if (refreshRes.ok) {
      const nextTokens = (await refreshRes.json()) as StoredSession;
      saveStoredSession(nextTokens);
      headers.set("Authorization", `Bearer ${nextTokens.accessToken}`);
      res = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        headers,
      });
    } else {
      clearStoredSession();
    }
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof payload?.message === "string"
        ? payload.message
        : `Request failed (${res.status})`;
    throw new Error(message);
  }

  return payload as T;
}
