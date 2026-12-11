"use client";

import { useServerNow } from "@/lib/server-clock";
import { useConsole } from "../console-context";
import { UserAvatar } from "../avatars";
import { ImageField } from "../image-field";
import { PageHeader } from "../section-page";
import { SessionsCard } from "./sessions";
import { SsoCard } from "./sso";
import { TwoFactorCard } from "./two-factor";

/** Your own sign-in (two-factor, sessions) and the workspace's single sign-on. */
export function SecurityPage() {
  const { profile, activeOrg, refreshProfile } = useConsole();
  const now = useServerNow(60_000);
  // CLI and service tokens can read the profile but not change the picture.
  const person = profile.authType !== "API_TOKEN" && profile.authType !== "SERVICE_TOKEN";
  return (
    <>
      <PageHeader id="security" />

      <section aria-labelledby="your-sign-in">
        <h2 id="your-sign-in" className="mb-1 text-[13px] font-semibold">Your sign-in</h2>
        <p className="mb-3 text-xs text-console-ink-3">These apply to {profile.email} in every workspace you belong to.</p>
        <div className="divide-y divide-console-line console-card">
          <ImageField
            preview={<UserAvatar name={profile.name} userId={profile.id} version={profile.avatarVersion} size={48} />}
            label="Profile picture"
            hint={person
              ? "Shown to people in your workspaces. If you sign in with Google, GitHub or Microsoft, their picture is used until you upload or remove one here."
              : "Sign in with your account (not a token) to change your picture."}
            unavailable={profile.imageUploadsEnabled === false ? "Profile pictures need file storage, which this server doesn't have set up." : undefined}
            canEdit={person}
            hasImage={Boolean(profile.avatarVersion)}
            shape="round"
            path="/api/auth/me/avatar"
            noun="profile picture"
            onChanged={refreshProfile}
          />
          <TwoFactorCard />
          <SessionsCard now={now} />
        </div>
      </section>

      {activeOrg && (
        <section aria-labelledby="workspace-sso" className="mt-10">
          <h2 id="workspace-sso" className="mb-3 text-[13px] font-semibold">Workspace</h2>
          <div className="console-card">
            <SsoCard now={now} />
          </div>
        </section>
      )}
    </>
  );
}
