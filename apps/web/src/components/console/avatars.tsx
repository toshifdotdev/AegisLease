"use client";

import { useQuery } from "@tanstack/react-query";
import { apiFetchBlob } from "@/lib/api";

/** Gradients from the brand palette. A name always gets the same one. */
const TONES = [
  ["#39e2d7", "#248ce7"],
  ["#248ce7", "#4850d4"],
  ["#4850d4", "#8f5bd8"],
  ["#faac47", "#e46f3c"],
  ["#3ddc97", "#1fa3a0"],
  ["#5aa9ff", "#39e2d7"],
] as const;

function toneFor(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return TONES[h % TONES.length];
}

export const initialsOf = (name: string) =>
  name.trim().split(/[\s._@-]+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?";

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/**
 * The workspace logo as a data URL. Logos need the session, so an <img src>
 * can't load them directly; the version in the key makes each upload a new
 * cache entry and lets the API mark the response immutable.
 */
export function useOrgLogo(org?: { id: string; logoVersion?: string | null }) {
  const version = org?.logoVersion ?? null;
  return useQuery({
    queryKey: ["org-logo", org?.id, version],
    enabled: Boolean(org?.id && version),
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: false,
    queryFn: async () => readAsDataUrl(await apiFetchBlob(`/api/orgs/${org!.id}/logo?v=${encodeURIComponent(version!)}`)),
  });
}

/** A workspace's logo, or its initials on a brand gradient while there is none. */
export function OrgAvatar({ org, size = 28, className = "" }: {
  org?: { id: string; name: string; logoVersion?: string | null }; size?: number; className?: string;
}) {
  const logo = useOrgLogo(org);
  const radius = Math.round(size * 0.28);
  const style = { width: size, height: size, borderRadius: radius };
  if (logo.data) {
    return (
      <span aria-hidden className={`console-fade-in block shrink-0 overflow-hidden bg-white/5 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)] ${className}`} style={style}>
        <img src={logo.data} alt="" className="h-full w-full object-cover" />
      </span>
    );
  }
  const [from, to] = toneFor(org?.id ?? "none");
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),inset_0_0_0_1px_rgba(255,255,255,0.08)] ${className}`}
      style={{ ...style, fontSize: Math.max(9, Math.round(size * 0.4)), background: `linear-gradient(135deg, ${from}, ${to})`, textShadow: "0 1px 1px rgba(0,0,0,0.25)" }}
    >
      {initialsOf(org?.name ?? "?").slice(0, size < 24 ? 1 : 2)}
    </span>
  );
}

/** A person's profile picture (uploaded, or copied from Google, GitHub or Microsoft at sign-in). */
export function useUserAvatar(userId?: string, version?: string | null) {
  return useQuery({
    queryKey: ["user-avatar", userId, version ?? null],
    enabled: Boolean(userId && version),
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: false,
    queryFn: async () => readAsDataUrl(await apiFetchBlob(`/api/users/${userId}/avatar?v=${encodeURIComponent(version!)}`)),
  });
}

/** A person: their picture, or initials on a soft gradient circle. */
export function UserAvatar({ name, seed, userId, version, size = 28, className = "" }: {
  name: string; seed?: string; userId?: string; version?: string | null; size?: number; className?: string;
}) {
  const picture = useUserAvatar(userId, version);
  const [from, to] = toneFor(seed ?? userId ?? name);
  if (picture.data) {
    return (
      <span aria-hidden className={`console-fade-in block shrink-0 overflow-hidden rounded-full bg-white/5 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] ${className}`} style={{ width: size, height: size }}>
        <img src={picture.data} alt="" className="h-full w-full object-cover" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full font-semibold text-white ${className}`}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.36)), background: `linear-gradient(135deg, ${from}cc, ${to}cc)`, boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.12)" }}
    >
      {initialsOf(name)}
    </span>
  );
}
