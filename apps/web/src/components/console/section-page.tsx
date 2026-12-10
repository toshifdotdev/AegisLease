"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { BillingInterval, PaidPlanTier } from "@aegislease/shared";
import type { ConsoleSection } from "@/components/dashboard/types";
import { DriftMatrixView, VaultExplorerView } from "@/components/dashboard/vault-views";
import { AiProxyAndAgentsView, LeasesAndTargetsView } from "@/components/dashboard/leases-proxy-views";
import { CanariesAndTrapsView, JitBreakGlassView, SignedWebhooksView } from "@/components/dashboard/defense-views";
import { AuditAndSiemView, BillingAndQuotasView, SecurityAndSsoView, TeamAndTokensView } from "@/components/dashboard/governance-views";
import { useConsole } from "./console-context";
import { SECTIONS, sectionHref } from "./sections";

const PAID = ["WARD", "SHIELD", "CITADEL"];
const param = (k: string) => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(k));

export function PageHeader({ id, actions }: { id: ConsoleSection; actions?: React.ReactNode }) {
  const s = SECTIONS[id];
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-[-0.015em]">{s.title}</h1>
        <p className="mt-0.5 max-w-2xl text-console-ink-3">{s.description}</p>
      </div>
      {actions}
    </div>
  );
}

/** Renders one console section inside the shell. The views themselves are unchanged in Phase 1. */
export function SectionPage({ id }: { id: Exclude<ConsoleSection, "overview"> }) {
  const router = useRouter();
  const c = useConsole();
  const { profile, activeOrg, activeProject: project, env, notify, copyText, reloadProjects, canManage, projectsStatus, projectsError } = c;
  const orgId = activeOrg?.id ?? "";
  const [upgradeTier] = useState<PaidPlanTier | null>(() => {
    const u = param("upgrade")?.toUpperCase();
    return u && PAID.includes(u) ? (u as PaidPlanTier) : null;
  });
  const [interval] = useState<BillingInterval>(() => (param("interval") === "monthly" ? "monthly" : "annual"));
  const [targetId] = useState(() => param("target") ?? "");

  useEffect(() => {
    if (id === "billing" && param("checkout") === "return") {
      notify("ok", "Back from checkout. Your plan updates as soon as the payment provider confirms it.");
    }
  }, [id, notify]);

  const view = (() => {
    switch (id) {
      case "vault": return <VaultExplorerView orgId={orgId} project={project} selectedEnv={env} notify={notify} copyText={copyText} onReloadProjects={reloadProjects} />;
      case "drift": return <DriftMatrixView project={project} notify={notify} onJumpToVaultEnv={(e) => { c.setEnv(e); router.push(sectionHref("vault")); }} />;
      case "leases": return <LeasesAndTargetsView key={`${project?.id}/${env}`} initialTargetId={targetId} project={project} selectedEnv={env} canManageTargets={canManage} notify={notify} copyText={copyText} onReloadProjects={reloadProjects} />;
      case "proxy": return <AiProxyAndAgentsView project={project} selectedEnv={env} notify={notify} copyText={copyText} />;
      case "jit": return <JitBreakGlassView currentUserId={profile.id} project={project} selectedEnv={env} notify={notify} copyText={copyText} />;
      case "canaries": return <CanariesAndTrapsView project={project} selectedEnv={env} notify={notify} copyText={copyText} />;
      case "webhooks": return <SignedWebhooksView project={project} notify={notify} copyText={copyText} />;
      case "audit": return <AuditAndSiemView orgId={orgId} notify={notify} />;
      case "team": return <TeamAndTokensView orgId={orgId} project={project} selectedEnv={env} notify={notify} copyText={copyText} />;
      case "security": return <SecurityAndSsoView orgId={orgId} planTier={activeOrg?.planTier ?? "SPARK"} twoFactorEnabled={profile.twoFactorEnabled} onProfileRefresh={c.refreshProfile} onJumpToUpgrade={() => router.push(`${sectionHref("billing")}?upgrade=CITADEL`)} notify={notify} copyText={copyText} />;
      case "billing": return <BillingAndQuotasView orgId={orgId} initialUpgradeTier={upgradeTier} initialInterval={interval} notify={notify} />;
    }
  })();

  return (
    <>
      <PageHeader id={id} />
      {projectsStatus === "error" && (
        <p role="alert" className="mb-4 rounded-lg border border-[var(--al-red)]/25 bg-[var(--al-red)]/5 px-3 py-2">
          {projectsError ?? "Projects could not be loaded."}{" "}
          <button type="button" className="underline" onClick={() => void reloadProjects()}>Retry</button>
        </p>
      )}
      {view}
    </>
  );
}
