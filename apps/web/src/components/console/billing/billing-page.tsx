"use client";

import { Fragment, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@heroui/react";
import { ExternalLink, TriangleAlert } from "lucide-react";
import { REFUND_GUARANTEE_DAYS, type BillingInterval, type PaidPlanTier, type PlanQuota, type PlanTier } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import type { BillingSummary } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { formatLength } from "../leases/lease-model";
import { PageHeader } from "../section-page";
import { Segmented, Tag } from "../ui";

const TIERS: PlanTier[] = ["SPARK", "WARD", "SHIELD", "CITADEL"];
const NAME: Record<PlanTier, string> = { SPARK: "Spark", WARD: "Ward", SHIELD: "Shield", CITADEL: "Citadel" };
const PAID = new Set<string>(["WARD", "SHIELD", "CITADEL"]);
const UNLIMITED = 1000;
const amount = (n: number) => (n >= UNLIMITED ? "Unlimited" : n.toLocaleString("en-US"));
const date = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const param = (k: string) => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(k));

/** Rows of the plan comparison, read from the same quotas the API enforces. */
const ROWS: Array<{ label: string; value: (q: PlanQuota, t: PlanTier) => string }> = [
  { label: "Seats", value: (q) => amount(q.maxSeats) },
  { label: "Projects", value: (q) => amount(q.maxProjects) },
  // Every plan's secret limit is enforced, Citadel's 100,000 included, so show the number.
  { label: "Secrets per project", value: (q) => q.maxSecretsPerProject.toLocaleString("en-US") },
  { label: "Databases", value: (q) => amount(q.maxDbTargets) },
  { label: "Longest lease", value: (q) => (q.maxLeaseTtlSeconds >= 86400 ? `${q.maxLeaseTtlSeconds / 86400} ${q.maxLeaseTtlSeconds === 86400 ? "day" : "days"}` : formatLength(q.maxLeaseTtlSeconds)) },
  { label: "Canary keys", value: (q) => amount(q.maxCanaries) },
  { label: "Audit history", value: (q) => `Up to ${q.maxAuditRetentionDays / 365} ${q.maxAuditRetentionDays === 365 ? "year" : "years"}` },
  { label: "AI proxy tokens", value: (q) => (q.allowScopedProxy ? "Yes" : "—") },
  { label: "Webhooks", value: (q) => (q.allowWebhooks ? "Yes" : "—") },
  { label: "Scheduled revocation drills", value: (q) => (q.allowScheduledDrills ? "Yes" : "—") },
  { label: "Approval policies", value: (q) => (q.allowApprovalPolicies ? "Yes" : "—") },
  { label: "Workspace key rotation", value: (q) => (q.allowKekRotation ? "Yes" : "—") },
  { label: "SAML sign-in", value: (q) => (q.allowSaml ? "Yes" : "—") },
  { label: "SCIM provisioning", value: (q) => (q.allowScim ? "Yes" : "—") },
];

export function BillingPage() {
  const { activeOrg, canManage, notify } = useConsole();
  const billing = useQuery({
    queryKey: ["billing", activeOrg?.id],
    enabled: Boolean(activeOrg),
    queryFn: () => apiFetch<BillingSummary>(`/api/orgs/${activeOrg!.id}/billing`),
  });
  const [interval, setInterval] = useState<BillingInterval>(() => (param("interval") === "monthly" ? "monthly" : "annual"));
  const [suggested] = useState<PlanTier | null>(() => {
    const u = param("upgrade")?.toUpperCase();
    return u && PAID.has(u) ? (u as PlanTier) : null;
  });
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (param("checkout") === "return") notify("ok", "Back from checkout. Your plan changes as soon as the payment provider confirms the payment.");
  }, [notify]);

  const go = async (kind: "portal" | PaidPlanTier) => {
    if (!activeOrg) return;
    setBusy(kind);
    try {
      const r = kind === "portal"
        ? await apiFetch<{ portalUrl: string }>(`/api/orgs/${activeOrg.id}/billing/portal`, { method: "POST", body: "{}" }).then((x) => x.portalUrl)
        : await apiFetch<{ checkoutUrl: string }>(`/api/orgs/${activeOrg.id}/billing/checkout`, { method: "POST", body: JSON.stringify({ tier: kind, interval }) }).then((x) => x.checkoutUrl);
      window.location.assign(r);
    } catch (err) {
      notify("err", (err as Error).message);
      setBusy(null);
    }
  };

  const s = billing.data;
  if (!activeOrg) return <PageHeader id="billing" />;

  const subscribed = !!s && s.planTier !== "SPARK" && ["active", "past_due"].includes(s.subscriptionStatus);
  return (
    <>
      <PageHeader id="billing" actions={s?.hasCustomerPortal && canManage && (
        <Button size="sm" variant="secondary" isDisabled={busy !== null || !s.dodoConfigured} onPress={() => void go("portal")}>
          {busy === "portal" ? "Opening…" : "Manage billing"}<ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </Button>
      )} />

      {billing.isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading billing">{[0, 1].map((i) => <div key={i} className="h-28 animate-pulse rounded-xl bg-white/[0.02]" />)}</div>
      ) : billing.isError || !s ? (
        <p role="alert" className="rounded-xl border border-console-line px-4 py-10 text-center text-console-ink-2">
          Billing could not be loaded. <button type="button" className="text-[var(--al-accent)] underline" onClick={() => void billing.refetch()}>Try again</button>
        </p>
      ) : (
        <>
          <CurrentPlan summary={s} />
          <Usage summary={s} />

          <section aria-labelledby="plans" className="mt-10">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h2 id="plans" className="text-[13px] font-semibold">Plans</h2>
              {/* On phones the table's first column is too narrow for the period switch, so it sits here. */}
              <div className="sm:hidden"><PeriodSwitch interval={interval} onChange={setInterval} /></div>
            </div>
            <PlanTable summary={s} interval={interval} onInterval={setInterval} suggested={suggested} subscribed={subscribed} canManage={canManage} busy={busy} onChoose={(t) => void go(t)} />
            <p className="mt-3 text-xs text-console-ink-3">
              {!canManage ? "Admins and owners change the plan."
                : !s.dodoConfigured ? "Payments aren't set up on this server, so plans can't be bought here. Whoever runs it can add a Dodo Payments key."
                  : subscribed ? "To switch plans or cancel, use Manage billing. Starting a new checkout would add a second subscription, so it's turned off while this one is active."
                    : "Checkout opens Dodo Payments, which handles payment, tax and invoices. You come back here afterwards."}
            </p>
            <p className="mt-1 text-xs text-console-ink-3">
              Your first payment has a {REFUND_GUARANTEE_DAYS}-day money-back guarantee. <a href="/refund" className="underline hover:text-console-ink">Refund policy</a>
            </p>
          </section>
        </>
      )}
    </>
  );
}

function CurrentPlan({ summary: s }: { summary: BillingSummary }) {
  const price = s.pricing[s.planTier];
  const paid = s.planTier !== "SPARK";
  const perMonth = s.billingInterval === "annual" ? price.annualMonthlyEquivalentUsd : price.monthlyUsd;
  const status =
    s.subscriptionStatus === "past_due" ? { text: "Payment failed", tone: "warn" as const }
      : s.subscriptionStatus === "cancelled" ? { text: "Cancelled", tone: "neutral" as const }
        : s.subscriptionStatus === "expired" ? { text: "Expired", tone: "neutral" as const }
          : paid ? { text: "Active", tone: "ok" as const } : { text: "Free", tone: "neutral" as const };
  return (
    <section aria-label="Current plan" className="console-card px-5 py-4">
      <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
        <div>
          <div className="text-xs text-console-ink-3">Current plan</div>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-lg font-semibold leading-6 tracking-[-0.01em]">{NAME[s.planTier]}</span>
            <Tag tone={status.tone} dot={status.tone === "ok" || status.tone === "warn"}>{status.text}</Tag>
          </div>
        </div>
        <div className="text-console-ink-2">
          {paid ? <><span className="tabular-nums text-console-ink">${perMonth}</span> a month{s.billingInterval === "annual" ? `, billed yearly ($${price.annualTotalUsd.toLocaleString("en-US")})` : ", billed monthly"}</> : "No charge"}
        </div>
        {s.currentPeriodEnd && (
          <div className="text-console-ink-2">
            {s.subscriptionStatus === "cancelled" || s.subscriptionStatus === "expired" ? "Ended" : "Renews"} {date(s.currentPeriodEnd)}
          </div>
        )}
        {s.environment === "test_mode" && s.dodoConfigured && <span className="text-xs text-brand-amber">Test payments: no real charges</span>}
      </div>
      {s.subscriptionStatus === "past_due" && (
        <p className="mt-3 flex gap-2 rounded-lg bg-brand-amber/[0.07] px-3 py-2 text-xs text-console-ink-2">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-brand-amber" aria-hidden />
          The last payment didn't go through. {NAME[s.planTier]} stays on while the payment is retried; update the card in Manage billing to keep it.
        </p>
      )}
    </section>
  );
}

function Usage({ summary: s }: { summary: BillingSummary }) {
  const rows = [
    { label: "Seats", used: s.usage.seatsUsed, max: s.quotas.maxSeats, hint: "Members of the workspace" },
    { label: "Projects", used: s.usage.projectsUsed, max: s.quotas.maxProjects, hint: "Across the workspace" },
    { label: "Databases", used: s.usage.dbTargetsUsed, max: s.quotas.maxDbTargets, hint: "Registered for leases, not counting the sandbox" },
    { label: "Canary keys", used: s.usage.canariesUsed, max: s.quotas.maxCanaries, hint: "Planted across all projects" },
  ];
  return (
    <section aria-labelledby="usage" className="mt-6">
      <h2 id="usage" className="mb-3 text-[13px] font-semibold">What you're using</h2>
      <div className="grid gap-px overflow-hidden console-card bg-console-line sm:grid-cols-2 xl:grid-cols-4">
        {rows.map((r) => {
          const unlimited = r.max >= UNLIMITED;
          const ratio = unlimited ? 0 : Math.min(1, r.used / Math.max(1, r.max));
          const over = !unlimited && r.used > r.max;
          const full = !unlimited && r.used >= r.max;
          return (
            <div key={r.label} className="bg-console-panel px-4 py-3.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-console-ink-2">{r.label}</span>
                <span className={`tabular-nums ${over ? "text-[var(--al-red)]" : full ? "text-brand-amber" : "text-console-ink"}`}>
                  {r.used}<span className="text-console-ink-3"> of {unlimited ? "unlimited" : r.max}</span>
                </span>
              </div>
              {!unlimited && (
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
                  <div className={`console-grow-x h-full rounded-full ${over ? "bg-[var(--al-red)]" : full ? "bg-brand-amber" : "bg-[linear-gradient(90deg,var(--al-teal),var(--al-blue))]"}`} style={{ width: `${Math.max(ratio * 100, 2)}%` }} />
                </div>
              )}
              <p className="mt-1.5 text-xs text-console-ink-3">{over ? "Over this plan's limit: nothing new can be added until you remove some or upgrade." : full ? "At the limit." : r.hint}</p>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-console-ink-3">{s.usage.activeLeases} {s.usage.activeLeases === 1 ? "lease is" : "leases are"} live right now. Leases aren't counted toward the plan.</p>
    </section>
  );
}

function PeriodSwitch({ interval, onChange }: { interval: BillingInterval; onChange: (i: BillingInterval) => void }) {
  return (
    <Segmented label="Billing period" size="sm" value={interval} onChange={onChange} options={[
      { id: "monthly", label: "Monthly" }, { id: "annual", label: "Yearly" },
    ]} />
  );
}

function PlanTable({ summary: s, interval, onInterval, suggested, subscribed, canManage, busy, onChoose }: {
  summary: BillingSummary; interval: BillingInterval; onInterval: (i: BillingInterval) => void; suggested: PlanTier | null;
  subscribed: boolean; canManage: boolean; busy: string | null; onChoose: (t: PaidPlanTier) => void;
}) {
  const cell = "px-4 py-2.5 text-left align-top";
  // The feature names stay in view while the plans scroll sideways on a phone.
  const pin = "sticky left-0 z-10 bg-console-panel";
  // The best yearly saving across the paid plans, rounded down so it's never overstated.
  const bestSaving = Math.max(0, ...TIERS.map((t) => s.pricing[t]).filter((p) => p.monthlyUsd > 0)
    .map((p) => Math.floor(((p.monthlyUsd * 12 - p.annualTotalUsd) / (p.monthlyUsd * 12)) * 100)));
  return (
    <div className="relative overflow-x-auto console-card">
      <table className="w-full min-w-[640px] border-collapse text-[13px]" aria-label="Plans">
        <thead>
          <tr className="border-b border-console-line">
            <th scope="col" className={`${cell} sticky left-0 z-10 w-32 bg-[color-mix(in_srgb,var(--al-panel)_82%,black)] font-normal sm:w-48`}>
              <span className="sr-only">Feature</span>
              {/* The corner explains the prices beside it and switches the period. */}
              <span aria-hidden className="hidden text-[13px] font-semibold text-console-ink sm:block">Compare plans</span>
              <span className="mt-2 hidden sm:block"><PeriodSwitch interval={interval} onChange={onInterval} /></span>
              {bestSaving > 0 && (
                <span key={interval} className={`console-fade-in mt-2 hidden text-xs sm:block ${interval === "annual" ? "text-[var(--al-green)]" : "text-console-ink-3"}`}>
                  {interval === "annual" ? `Saving up to ${bestSaving}% with yearly billing` : `Yearly billing saves up to ${bestSaving}%`}
                </span>
              )}
              <span className="mt-1 hidden text-xs leading-snug text-console-ink-3 sm:block">Per workspace, in US dollars</span>
            </th>
            {TIERS.map((t) => {
              const p = s.pricing[t];
              const price = interval === "annual" ? p.annualMonthlyEquivalentUsd : p.monthlyUsd;
              const current = s.planTier === t;
              const highlight = suggested === t;
              return (
                <th key={t} scope="col" className={`${cell} font-normal transition-colors ${highlight ? "bg-[var(--al-accent)]/[0.06]" : ""}`}>
                  <span className="flex items-center gap-2 font-semibold text-console-ink">
                    {NAME[t]}
                    {current && <Tag tone="accent">Your plan</Tag>}
                  </span>
                  <span key={`${t}-${interval}`} className="console-rise-in mt-1 block tabular-nums text-console-ink">{price ? <><span className="text-[17px] font-semibold tracking-[-0.01em]">${price}</span><span className="text-xs text-console-ink-3"> / month</span></> : <span className="text-[17px] font-semibold">Free</span>}</span>
                  {price > 0 && interval === "annual" && (
                    <span className="console-fade-in block text-xs tabular-nums text-console-ink-3">${p.annualTotalUsd.toLocaleString("en-US")} a year, saves ${(p.monthlyUsd * 12 - p.annualTotalUsd).toLocaleString("en-US")}</span>
                  )}
                  <span className="mt-1 block text-xs leading-snug text-console-ink-3">{p.tagline}</span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.label} className="border-b border-console-line">
              <th scope="row" className={`${cell} ${pin} font-normal text-console-ink-2`}>{r.label}</th>
              {TIERS.map((t) => {
                const v = r.value(s.allQuotas[t], t);
                return <td key={t} className={`${cell} tabular-nums ${v === "—" ? "text-console-ink-3" : "text-console-ink"} ${suggested === t ? "bg-[var(--al-accent)]/[0.06]" : ""}`}>{v}</td>;
              })}
            </tr>
          ))}
          <tr>
            <td className={`${cell} ${pin}`} />
            {TIERS.map((t) => (
              <td key={t} className={`${cell} py-3 ${suggested === t ? "bg-[var(--al-accent)]/[0.06]" : ""}`}>
                {s.planTier === t ? null : t === "SPARK" ? (
                  subscribed && <span className="text-xs text-console-ink-3">Cancel in Manage billing</span>
                ) : (
                  <Fragment>
                    {canManage && !subscribed && (
                      <Button size="sm" variant={suggested === t || (!suggested && t === "SHIELD") ? "primary" : "secondary"} className="h-8"
                        isDisabled={busy !== null || !s.dodoConfigured} onPress={() => onChoose(t as PaidPlanTier)} aria-label={`Choose ${NAME[t]}, ${interval === "annual" ? "billed yearly" : "billed monthly"}`}>
                        {busy === t ? "Opening checkout…" : `Choose ${NAME[t]}`}
                      </Button>
                    )}
                  </Fragment>
                )}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
