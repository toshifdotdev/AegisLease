"use client";

import Link from "next/link";
import { Sparkles } from "lucide-react";
import type { PlanTier } from "@aegislease/shared";
import { sectionHref } from "./sections";

export const PLAN_NAME: Record<PlanTier, string> = { SPARK: "Spark", WARD: "Ward", SHIELD: "Shield", CITADEL: "Citadel" };

/** Says which plan includes a feature, with a link to compare plans. */
export function PlanNotice({ tier, children, className = "mb-4" }: { tier: PlanTier; children: React.ReactNode; className?: string }) {
  return (
    <div className={`${className} flex items-center gap-3 rounded-lg border border-[var(--al-accent)]/25 bg-[var(--al-accent)]/[0.05] px-4 py-2.5`}>
      <Sparkles className="h-4 w-4 shrink-0 text-[var(--al-accent)]" aria-hidden />
      <p className="flex-1">{children}</p>
      <Link href={`${sectionHref("billing")}?upgrade=${tier}`} className="shrink-0 font-medium hover:underline">See plans</Link>
    </div>
  );
}
