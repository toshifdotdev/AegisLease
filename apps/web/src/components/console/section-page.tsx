"use client";

import { useEffect, useState } from "react";
import type { BillingInterval, PaidPlanTier } from "@aegislease/shared";
import type { ConsoleSection } from "@/components/dashboard/types";
import { BillingAndQuotasView } from "@/components/dashboard/governance-views";
import { useConsole } from "./console-context";
import { SECTIONS } from "./sections";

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

/** Renders a section whose screen hasn't moved to the new console yet (only Billing is left). */
export function SectionPage({ id }: { id: "billing" }) {
  const { activeOrg, notify, reloadProjects, projectsStatus, projectsError } = useConsole();
  const orgId = activeOrg?.id ?? "";
  const [upgradeTier] = useState<PaidPlanTier | null>(() => {
    const u = param("upgrade")?.toUpperCase();
    return u && PAID.includes(u) ? (u as PaidPlanTier) : null;
  });
  const [interval] = useState<BillingInterval>(() => (param("interval") === "monthly" ? "monthly" : "annual"));

  useEffect(() => {
    if (param("checkout") === "return") {
      notify("ok", "Back from checkout. Your plan updates as soon as the payment provider confirms it.");
    }
  }, [notify]);

  return (
    <>
      <PageHeader id={id} />
      {projectsStatus === "error" && (
        <p role="alert" className="mb-4 rounded-lg border border-[var(--al-red)]/25 bg-[var(--al-red)]/5 px-3 py-2">
          {projectsError ?? "Projects could not be loaded."}{" "}
          <button type="button" className="underline" onClick={() => void reloadProjects()}>Retry</button>
        </p>
      )}
      <BillingAndQuotasView orgId={orgId} initialUpgradeTier={upgradeTier} initialInterval={interval} notify={notify} />
    </>
  );
}
