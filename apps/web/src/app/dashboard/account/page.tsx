"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { useConsole } from "@/components/console/console-context";
import { LifecycleAction } from "@/components/console/lifecycle-dialog";
import { PageHeader } from "@/components/console/section-page";
import { apiFetch, apiFetchBlob } from "@/lib/api";

export default function Page() {
  const { profile, notify, signOut } = useConsole();
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      const url = URL.createObjectURL(await apiFetchBlob("/api/auth/me/export"));
      const link = document.createElement("a");
      link.href = url;
      link.download = "aegislease-account.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (err) { notify("err", (err as Error).message); }
    finally { setBusy(false); }
  }

  return <>
    <PageHeader id="account" />
    <div className="console-card flex flex-wrap items-center justify-between gap-4 p-4">
      <p className="min-w-0 flex-1 basis-64 text-console-ink-2">
        Download your profile, memberships, session history, audit activity and personal override metadata as JSON. Secret values are excluded.
      </p>
      <Button size="sm" variant="secondary" onPress={download} isDisabled={busy}>{busy ? "Preparing…" : "Export my data"}</Button>
    </div>
    <h2 className="mb-3 mt-8 font-semibold">Danger zone</h2>
    <LifecycleAction label="Delete account" name={profile.email} reauth
      description="Permanently remove your account, personal overrides, sessions and tokens across all workspaces. Existing audit entries will still identify you."
      onConfirm={async input => {
        await apiFetch("/api/auth/me", { method: "DELETE", body: JSON.stringify(input) });
        signOut();
      }} />
  </>;
}
