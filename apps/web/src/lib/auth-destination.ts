const fallback = "/dashboard";
const storageKey = "aegis.auth.returnTo";

export function localDestination(raw: string | null): string {
  if (!raw?.startsWith("/")) return fallback;
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin === window.location.origin && !url.pathname.startsWith("//")) {
      return url.pathname + url.search + url.hash;
    }
  } catch {
    // An invalid destination falls back to the workspace.
  }
  return fallback;
}

export function rememberAuthDestination(path: string) {
  sessionStorage.setItem(storageKey, localDestination(path));
}

export function takeAuthDestination() {
  const path = sessionStorage.getItem(storageKey);
  sessionStorage.removeItem(storageKey);
  return localDestination(path);
}
