"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@heroui/react";
import { Laptop, Smartphone } from "lucide-react";
import { apiFetch } from "@/lib/api";
import type { DeviceSessionRecord } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { timeAgo } from "../leases/lease-model";

const td = "px-4 py-3 align-middle";

/** "Chrome on macOS" from a user agent, without a library. */
export function describeDevice(ua: string | null): { label: string; mobile: boolean } {
  if (!ua) return { label: "Unknown device", mobile: false };
  if (ua === "oidc-sso") return { label: "Single sign-on", mobile: false };
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari"
    : /aegislease|node|undici/i.test(ua) ? "AegisLease CLI" : /curl\//i.test(ua) ? "curl" : "Browser";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : null;
  return { label: os ? `${browser} on ${os}` : browser, mobile: /iPhone|Android|Mobile/.test(ua) };
}

export function SessionsCard({ now }: { now: number }) {
  const { notify, signOut } = useConsole();
  const queryClient = useQueryClient();
  const sessions = useQuery({
    queryKey: ["sessions"],
    queryFn: () => apiFetch<{ sessions: DeviceSessionRecord[] }>("/api/auth/sessions").then((r) => r.sessions ?? []),
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"others" | "all" | null>(null);
  const list = [...(sessions.data ?? [])].sort((a, b) => Number(!!b.current) - Number(!!a.current));
  const others = list.filter((s) => !s.current).length;

  const revoke = async (s: DeviceSessionRecord) => {
    setBusy(s.id);
    try {
      await apiFetch(`/api/auth/sessions/${s.id}`, { method: "DELETE" });
      if (s.current) return signOut();
      await queryClient.invalidateQueries({ queryKey: ["sessions"] });
      notify("ok", `Signed out ${describeDevice(s.userAgent).label}`);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const revokeMany = async () => {
    const all = confirm === "all";
    setBusy("many");
    try {
      const r = await apiFetch<{ revokedCount: number }>("/api/auth/sessions/revoke-all", { method: "POST", body: JSON.stringify({ exceptCurrent: !all }) });
      if (all) return signOut();
      await queryClient.invalidateQueries({ queryKey: ["sessions"] });
      notify("ok", `Signed out ${r.revokedCount} other ${r.revokedCount === 1 ? "session" : "sessions"}`);
      setConfirm(null);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="px-4 py-4">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <div className="text-console-ink">Where you're signed in</div>
          <p className="mt-0.5 text-xs text-console-ink-3">Signing a session out takes effect on its next request. A session ends by itself after 30 days without use.</p>
        </div>
        <div className="flex items-center gap-2">
          {others > 0 && <Button size="sm" variant="secondary" onPress={() => setConfirm("others")}>Sign out other sessions</Button>}
          <Button size="sm" variant="ghost" className="text-[var(--al-red)]" onPress={() => setConfirm("all")}>Sign out everywhere</Button>
        </div>
      </div>
      <div className="mt-3 overflow-hidden rounded-lg border border-console-line">
        {sessions.isLoading ? (
          <div className="h-14 animate-pulse bg-white/[0.02]" role="status" aria-label="Loading sessions" />
        ) : sessions.isError ? (
          <p role="alert" className="px-4 py-6 text-center text-console-ink-2">Sessions could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void sessions.refetch()}>Try again</button></p>
        ) : (
          <table className="w-full border-collapse text-[13px]" aria-label="Sessions">
            <tbody>
              {list.map((s) => {
                const d = describeDevice(s.userAgent);
                const Icon = d.mobile ? Smartphone : Laptop;
                return (
                  <tr key={s.id} className="border-b border-console-line last:border-b-0">
                    <td className={td}>
                      <span className="flex items-center gap-3">
                        <Icon className="h-4 w-4 shrink-0 text-console-ink-3" aria-hidden />
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-console-ink">
                            {d.label}
                            {s.current && <span className="whitespace-nowrap rounded px-1.5 py-px text-[11px] text-[var(--al-green)] ring-1 ring-inset ring-[var(--al-green)]/30">This browser</span>}
                          </span>
                          <span className="block text-xs text-console-ink-3">
                            {s.ipAddress ?? "Unknown address"} · signed in {timeAgo(s.createdAt, now)}{s.lastUsedAt ? ` · active ${timeAgo(s.lastUsedAt, now)}` : ""}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className={`${td} w-px whitespace-nowrap text-right`}>
                      <button type="button" disabled={busy !== null} onClick={() => void revoke(s)} aria-label={`Sign out ${d.label}${s.current ? " (this browser)" : ""}`}
                        className="h-7 rounded-md px-2.5 text-xs text-console-ink-2 hover:bg-white/5 hover:text-console-ink disabled:opacity-50">
                        {busy === s.id ? "Signing out…" : "Sign out"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <FormModal open={confirm !== null} onClose={() => setConfirm(null)} onSubmit={() => void revokeMany()} busy={busy === "many"} busyLabel="Signing out…" danger
        title={confirm === "all" ? "Sign out everywhere?" : "Sign out your other sessions?"} submitLabel={confirm === "all" ? "Sign out everywhere" : "Sign them out"}
        description={confirm === "all"
          ? "Every browser and device signed in to your account is signed out, including this one. Do this if you think someone else has your sign-in."
          : `${others} other ${others === 1 ? "session is" : "sessions are"} signed out. You stay signed in here.`} />
    </div>
  );
}
