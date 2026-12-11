"use client";

import React, { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { AnimatedPrice } from "@/components/motion-primitives";
import {
  CreditCard,
  ExternalLink,
  Check,
} from "lucide-react";
import type {
  BillingInterval,
  PaidPlanTier,
} from "@aegislease/shared";
import {
  apiFetch,
} from "@/lib/api";
import type {
  BillingSummary,
  NotifyFn,
} from "./types";

export function BillingAndQuotasView({
  orgId,
  initialUpgradeTier,
  initialInterval,
  notify,
}: {
  orgId: string;
  initialUpgradeTier?: PaidPlanTier | null;
  initialInterval?: BillingInterval;
  notify: NotifyFn;
}) {
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [interval, setIntervalState] = useState<BillingInterval>(
    initialInterval ?? "annual"
  );
  const [busyTier, setBusyTier] = useState<string | null>(null);
  const [openingPortal, setOpeningPortal] = useState(false);

  const loadBilling = useCallback(async () => {
    if (!orgId) return;
    try {
      const res = await apiFetch<BillingSummary>(`/api/orgs/${orgId}/billing`);
      setSummary(res);
    } catch (err) {
      notify("err", (err as Error).message);
    }
  }, [orgId, notify]);

  useEffect(() => {
    loadBilling();
  }, [loadBilling]);

  const handleCheckout = async (tier: PaidPlanTier) => {
    setBusyTier(tier);
    try {
      const res = await apiFetch<{ checkoutUrl: string }>(
        `/api/orgs/${orgId}/billing/checkout`,
        {
          method: "POST",
          body: JSON.stringify({ tier, interval }),
        }
      );
      window.location.href = res.checkoutUrl;
    } catch (err) {
      notify("err", (err as Error).message);
      setBusyTier(null);
    }
  };

  const handlePortal = async () => {
    setOpeningPortal(true);
    try {
      const res = await apiFetch<{ portalUrl: string }>(
        `/api/orgs/${orgId}/billing/portal`,
        { method: "POST" }
      );
      window.location.href = res.portalUrl;
    } catch (err) {
      notify("err", (err as Error).message);
      setOpeningPortal(false);
    }
  };

  if (!summary) {
    return (
      <div className="console-panel rounded-2xl p-10 text-center font-mono text-xs text-neutral-400">
        Loading workspace billing &amp; quota telemetry...
      </div>
    );
  }

  const paidTiers: PaidPlanTier[] = ["WARD", "SHIELD", "CITADEL"];

  return (
    <div className="space-y-6">
      {/* Current Subscription & Usage Telemetry */}
      <div className="console-panel rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/8 pb-5">
          <div>
            <div className="flex items-center gap-2.5">
              <CreditCard className="h-4 w-4 text-white" />
              <h3 className="text-base font-semibold text-white">
                {summary.organizationName} · {summary.planTier} Plan
              </h3>
              <span className="rounded-full border border-white/15 bg-white/6 px-2.5 py-0.5 font-mono text-[10px] uppercase text-neutral-200">
                {summary.subscriptionStatus}
              </span>
            </div>
            <p className="mt-1 text-xs text-neutral-400">
              Merchant of Record billing powered by{" "}
              <strong className="text-neutral-200">Dodo Payments</strong> (
              {summary.environment}).
            </p>
          </div>

          {summary.hasCustomerPortal && (
            <button
              type="button"
              onClick={handlePortal}
              disabled={openingPortal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-neutral-950 hover:bg-neutral-200"
            >
              <span>
                {openingPortal
                  ? "Opening Portal..."
                  : "Manage Invoices & Subscription"}
              </span>
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-4">
          {[
            {
              label: "RBAC Seats",
              used: summary.usage.seatsUsed,
              max: summary.quotas.maxSeats,
            },
            {
              label: "Encrypted Projects",
              used: summary.usage.projectsUsed,
              max: summary.quotas.maxProjects,
            },
            {
              label: "PostgreSQL Targets",
              used: summary.usage.dbTargetsUsed,
              max: summary.quotas.maxDbTargets,
            },
            {
              label: "Active Leases",
              used: summary.usage.activeLeases,
              max: 999,
              unbounded: true,
            },
          ].map((m) => {
            const pct = Math.min(100, Math.round((m.used / m.max) * 100));
            return (
              <div
                key={m.label}
                className="rounded-xl border border-white/[0.07] bg-black/40 p-4 tabular-nums"
              >
                <div className="font-mono text-[10px] uppercase text-neutral-500">
                  {m.label}
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-white">
                  {m.used}{" "}
                  {!m.unbounded && (
                    <span className="text-xs font-normal text-neutral-500">
                      / {m.max >= 1000 ? "∞" : m.max}
                    </span>
                  )}
                </div>
                {!m.unbounded && (
                  <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-white/8">
                    <div
                      className="h-full rounded-full bg-white"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Upgrade Plan Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-white">
            Workspace Tier Allocations
          </h3>
          <p className="text-xs text-neutral-400">
            Upgrades reconcile automatically via signed Standard Webhooks.
          </p>
        </div>

        <div className="relative inline-flex items-center rounded-xl border border-white/[0.14] bg-[#09090b] p-1">
          <button
            type="button"
            onClick={() => setIntervalState("monthly")}
            className={`relative z-10 rounded-lg px-3.5 py-1 text-xs font-semibold transition-colors ${
              interval === "monthly"
                ? "text-neutral-950"
                : "text-neutral-400 hover:text-white"
            }`}
          >
            {interval === "monthly" && (
              <motion.span
                layoutId="console-billing-pill"
                transition={{ type: "spring", stiffness: 440, damping: 32 }}
                className="absolute inset-0 -z-10 rounded-lg bg-white"
              />
            )}
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setIntervalState("annual")}
            className={`relative z-10 rounded-lg px-3.5 py-1 text-xs font-semibold transition-colors ${
              interval === "annual"
                ? "text-neutral-950"
                : "text-neutral-400 hover:text-white"
            }`}
          >
            {interval === "annual" && (
              <motion.span
                layoutId="console-billing-pill"
                transition={{ type: "spring", stiffness: 440, damping: 32 }}
                className="absolute inset-0 -z-10 rounded-lg bg-white"
              />
            )}
            Annual (-20%)
          </button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        {paidTiers.map((tierKey) => {
          const p = summary.pricing[tierKey];
          const q = summary.allQuotas[tierKey];
          const price =
            interval === "annual"
              ? p.annualMonthlyEquivalentUsd
              : p.monthlyUsd;
          const isCurrent = summary.planTier === tierKey;
          const isHighlighted =
            initialUpgradeTier === tierKey || tierKey === "SHIELD";

          return (
            <div
              key={tierKey}
              className={`flex flex-col justify-between rounded-2xl border p-6 ${
                isHighlighted
                  ? "featured-shield-card border-white/35"
                  : "console-panel"
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-base font-semibold text-white">
                    {tierKey}
                  </span>
                  {tierKey === "SHIELD" && (
                    <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[10px] font-bold text-neutral-950">
                      RECOMMENDED
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-neutral-400">{p.tagline}</p>

                <div className="mt-4 flex items-baseline gap-1 border-b border-white/8 pb-4 tabular-nums">
                  <AnimatedPrice
                    value={price}
                    className="text-3xl font-bold text-white"
                  />
                  <span className="text-xs text-neutral-400">
                    / workspace / mo
                  </span>
                </div>

                <ul className="mt-4 space-y-2 text-xs text-neutral-300">
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-white" />
                    <span>
                      Up to {q.maxSeats >= 1000 ? "Unlimited" : q.maxSeats} team
                      seats
                    </span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-white" />
                    <span>
                      {q.maxProjects >= 1000 ? "Unlimited" : q.maxProjects}{" "}
                      projects · {q.maxDbTargets >= 100 ? "Unlimited" : q.maxDbTargets}{" "}
                      DB targets
                    </span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-white" />
                    <span>
                      AI Proxy Firewall &amp; MCP:{" "}
                      {q.allowScopedProxy ? "Included" : "None"}
                    </span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-white" />
                    <span>
                      Tenant Master KEK Rotation:{" "}
                      {q.allowKekRotation ? "Included" : "Shield+"}
                    </span>
                  </li>
                </ul>
              </div>

              <button
                type="button"
                disabled={isCurrent || busyTier !== null}
                onClick={() => handleCheckout(tierKey)}
                className={`mt-6 w-full rounded-xl py-2.5 text-xs font-semibold transition ${
                  isCurrent
                    ? "border border-white/15 bg-white/4 text-neutral-400"
                    : "bg-white text-neutral-950 hover:bg-neutral-200"
                }`}
              >
                {isCurrent
                  ? "Current Active Tier"
                  : busyTier === tierKey
                    ? "Redirecting to Dodo Checkout..."
                    : `Upgrade to ${tierKey} →`}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
