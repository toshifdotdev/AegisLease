"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  LayoutDashboard,
  Search,
  Lock,
  GitCompare,
  Database,
  Cpu,
  ShieldAlert,
  Webhook,
  Activity,
  Users,
  KeyRound,
  CreditCard,
  Flame,
  Plus,
  LogOut,
} from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import type { ConsoleSection } from "./types";

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

export function ConsoleCommandPalette({
  open,
  onClose,
  onNavigate,
  onSwitchEnv,
  onOpenNewProject,
  onOpenKillSwitch,
  onVerifyAudit,
  onSignOut,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (section: ConsoleSection) => void;
  onSwitchEnv: (env: EnvironmentName) => void;
  onOpenNewProject?: () => void;
  onOpenKillSwitch: () => void;
  onVerifyAudit: () => void;
  onSignOut: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const items = useMemo<CommandItem[]>(
    () => [
      {
        id: "nav-overview",
        group: "Navigation",
        label: "Workspace overview",
        hint: "Dashboard",
        icon: LayoutDashboard,
        onSelect: () => onNavigate("overview"),
      },
      {
        id: "nav-vault",
        group: "Navigation",
        label: "Secrets Explorer & Overrides",
        hint: "AES-256-GCM Vault",
        icon: Lock,
        onSelect: () => onNavigate("vault"),
      },
      {
        id: "nav-drift",
        group: "Navigation",
        label: "Cross-Environment Drift Matrix",
        hint: "dev vs staging vs prod",
        icon: GitCompare,
        onSelect: () => onNavigate("drift"),
      },
      {
        id: "nav-leases",
        group: "Navigation",
        label: "Dynamic PostgreSQL Leases & Targets",
        hint: "Ephemeral SQL Roles",
        icon: Database,
        onSelect: () => onNavigate("leases"),
      },
      {
        id: "nav-proxy",
        group: "Navigation",
        label: "AI Firewall Proxy, Agents & MCP",
        hint: "Spend Caps & Tools",
        icon: Cpu,
        onSelect: () => onNavigate("proxy"),
      },
      {
        id: "nav-jit",
        group: "Navigation",
        label: "JIT Break-Glass Access Queue",
        hint: "Incident Approvals",
        icon: KeyRound,
        onSelect: () => onNavigate("jit"),
      },
      {
        id: "nav-canaries",
        group: "Navigation",
        label: "Canary Honey-Secrets & Traps",
        hint: "Intrusion Detection",
        icon: Flame,
        onSelect: () => onNavigate("canaries"),
      },
      {
        id: "nav-webhooks",
        group: "Navigation",
        label: "Signed Outbound Webhooks",
        hint: "HMAC-SHA256 & Retries",
        icon: Webhook,
        onSelect: () => onNavigate("webhooks"),
      },
      {
        id: "nav-audit",
        group: "Navigation",
        label: "SHA-256 Audit Stream & SIEM Export",
        hint: "JSONL & ArcSight CEF",
        icon: Activity,
        onSelect: () => onNavigate("audit"),
      },
      {
        id: "nav-team",
        group: "Navigation",
        label: "Team RBAC, Invites & Machine Tokens",
        hint: "PATs & CI/CD Tokens",
        icon: Users,
        onSelect: () => onNavigate("team"),
      },
      {
        id: "nav-security",
        group: "Navigation",
        label: "SSO (SAML 2.0), SCIM 2.0 & 2FA",
        hint: "Identity & Sessions",
        icon: KeyRound,
        onSelect: () => onNavigate("security"),
      },
      {
        id: "nav-billing",
        group: "Navigation",
        label: "Workspace Billing & Quotas",
        hint: "Dodo Payments",
        icon: CreditCard,
        onSelect: () => onNavigate("billing"),
      },
      ...(onOpenNewProject ? [{
        id: "act-project",
        group: "Quick Actions",
        label: "Create New Encrypted Project",
        hint: "Action",
        icon: Plus,
        onSelect: onOpenNewProject,
      }] : []),
      {
        id: "act-env-dev",
        group: "Quick Actions",
        label: "Switch Environment → dev",
        hint: "Environment",
        icon: Lock,
        onSelect: () => onSwitchEnv("dev"),
      },
      {
        id: "act-env-staging",
        group: "Quick Actions",
        label: "Switch Environment → staging",
        hint: "Environment",
        icon: Lock,
        onSelect: () => onSwitchEnv("staging"),
      },
      {
        id: "act-env-prod",
        group: "Quick Actions",
        label: "Switch Environment → prod",
        hint: "Environment",
        icon: Lock,
        onSelect: () => onSwitchEnv("prod"),
      },
      {
        id: "act-verify",
        group: "Quick Actions",
        label: "Verify SHA-256 Audit Ledger Chain",
        hint: "Cryptography",
        icon: Activity,
        onSelect: onVerifyAudit,
      },
      {
        id: "act-kill",
        group: "Quick Actions",
        label: "Emergency Project Kill Switch",
        hint: "Sever All Active Leases",
        icon: ShieldAlert,
        onSelect: onOpenKillSwitch,
      },
      {
        id: "act-logout",
        group: "Quick Actions",
        label: "Sign Out of Console",
        hint: "Session",
        icon: LogOut,
        onSelect: onSignOut,
      },
    ],
    [
      onNavigate,
      onSwitchEnv,
      onOpenNewProject,
      onOpenKillSwitch,
      onVerifyAudit,
      onSignOut,
    ]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.hint.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) =>
          filtered.length === 0 ? 0 : (i + 1) % filtered.length
        );
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) =>
          filtered.length === 0
            ? 0
            : (i - 1 + filtered.length) % filtered.length
        );
      } else if (e.key === "Enter" && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].onSelect();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-4 pt-[12vh] backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/15 bg-[#09090c] shadow-[0_32px_90px_rgba(0,0,0,0.95)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-white/8 px-4 py-3.5">
          <Search className="h-4 w-4 text-neutral-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to view or run a security command..."
            className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-hidden"
          />
          <span className="noir-kbd">ESC</span>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-8 text-center font-mono text-xs text-neutral-500">
              No matching command for &quot;{query}&quot;
            </div>
          ) : (
            filtered.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    item.onSelect();
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-xs transition ${
                    selected
                      ? "bg-white text-neutral-950"
                      : "text-neutral-300 hover:bg-white/5"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <item.icon
                      className={`h-4 w-4 ${
                        selected ? "text-neutral-950" : "text-neutral-400"
                      }`}
                    />
                    <span className="font-medium">{item.label}</span>
                  </div>
                  <span
                    className={`font-mono text-[10px] ${
                      selected ? "text-neutral-700" : "text-neutral-500"
                    }`}
                  >
                    {item.hint}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.07] bg-black/40 px-4 py-2 font-mono text-[10px] text-neutral-500">
          <span>↑↓ Navigate · ↵ Execute</span>
          <span>AegisLease Command Bar</span>
        </div>
      </div>
    </div>
  );
}
