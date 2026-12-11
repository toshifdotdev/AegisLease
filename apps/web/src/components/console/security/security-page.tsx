"use client";

import { useServerNow } from "@/lib/server-clock";
import { useConsole } from "../console-context";
import { PageHeader } from "../section-page";
import { SessionsCard } from "./sessions";
import { SsoCard } from "./sso";
import { TwoFactorCard } from "./two-factor";

/** Your own sign-in (two-factor, sessions) and the workspace's single sign-on. */
export function SecurityPage() {
  const { profile, activeOrg } = useConsole();
  const now = useServerNow(60_000);
  return (
    <>
      <PageHeader id="security" />

      <section aria-labelledby="your-sign-in">
        <h2 id="your-sign-in" className="mb-1 text-[13px] font-semibold">Your sign-in</h2>
        <p className="mb-3 text-xs text-console-ink-3">These apply to {profile.email} in every workspace you belong to.</p>
        <div className="divide-y divide-console-line rounded-xl border border-console-line bg-console-panel">
          <TwoFactorCard />
          <SessionsCard now={now} />
        </div>
      </section>

      {activeOrg && (
        <section aria-labelledby="workspace-sso" className="mt-10">
          <h2 id="workspace-sso" className="mb-3 text-[13px] font-semibold">Workspace</h2>
          <div className="rounded-xl border border-console-line bg-console-panel">
            <SsoCard now={now} />
          </div>
        </section>
      )}
    </>
  );
}
