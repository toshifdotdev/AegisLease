"use client";

import { useEffect, useState } from "react";
import type { AgentUsageReport } from "@/components/dashboard/types";
import { recordSpend, type SpendSample } from "./spend-forecast";

export function useSpendSamples(projectId: string | undefined, report: AgentUsageReport | undefined) {
  const [history, setHistory] = useState<{ projectId: string | undefined; samples: Map<string, SpendSample[]> }>({
    projectId, samples: new Map(),
  });

  useEffect(() => {
    if (!projectId || !report) return;
    const at = Date.parse(report.generatedAt);
    if (!Number.isFinite(at)) return;
    setHistory((previous) => {
      const samples = new Map<string, SpendSample[]>();
      for (const agent of report.agents) {
        for (const lease of agent.leases ?? []) {
          if (!lease.spendCapUsd || lease.spentUsd == null || !Number.isFinite(lease.spentUsd)) continue;
          const prior = previous.projectId === projectId ? previous.samples.get(lease.leaseId) : undefined;
          samples.set(lease.leaseId, recordSpend(prior ?? [], { at, spentUsd: lease.spentUsd }));
        }
      }
      return { projectId, samples };
    });
  }, [projectId, report]);

  return history.projectId === projectId ? history.samples : new Map<string, SpendSample[]>();
}
