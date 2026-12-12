import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Bot,
  Building2,
  CircleUser,
  CreditCard,
  Database,
  Flame,
  FolderCog,
  GitCompare,
  KeyRound,
  LayoutGrid,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  Users,
  Webhook,
} from "lucide-react";
import type { ConsoleSection } from "@/components/dashboard/types";

/**
 * Single source of truth for console navigation. Routes, the sidebar, the
 * command menu, page headers and legacy `?tab=` redirects all read from here.
 */
export interface SectionDef {
  id: ConsoleSection;
  /** Path segment under /dashboard ("" for the overview). */
  slug: string;
  label: string;
  title: string;
  description: string;
  icon: LucideIcon;
  /** The page acts on the selected environment, so the top bar shows the switcher. */
  usesEnvironment: boolean;
  /** Extra words the command menu matches on. */
  keywords: string[];
}

export const SECTIONS: Record<ConsoleSection, SectionDef> = {
  overview: {
    id: "overview", slug: "", label: "Overview", title: "Overview",
    description: "What has access right now, and what needs you.",
    icon: LayoutGrid, usesEnvironment: true, keywords: ["home", "dashboard"],
  },
  leases: {
    id: "leases", slug: "leases", label: "Database leases", title: "Database leases",
    description: "Temporary PostgreSQL logins that end on their own, and the databases they open.",
    icon: Database, usesEnvironment: false, keywords: ["postgres", "grant", "role", "target", "revoke", "register"],
  },
  jit: {
    id: "jit", slug: "access-requests", label: "Access requests", title: "Access requests",
    description: "Ask for more access than your role allows, review other people's requests, and collect what was approved for you.",
    icon: UserCheck, usesEnvironment: false, keywords: ["break-glass", "jit", "approve", "review", "claim"],
  },
  proxy: {
    id: "proxy", slug: "ai-proxy", label: "AI proxy & MCP", title: "AI proxy & MCP",
    description: "Let agents call APIs through limited, revocable tokens without ever seeing the real key, and connect them over MCP.",
    icon: Bot, usesEnvironment: false, keywords: ["agent", "llm", "spend", "budget", "mcp", "token", "claude", "cursor"],
  },
  vault: {
    id: "vault", slug: "secrets", label: "Secrets", title: "Secrets",
    description: "Encrypted values per environment, with history, rollback and personal overrides.",
    icon: Lock, usesEnvironment: true, keywords: ["vault", "env", "variables", "config"],
  },
  drift: {
    id: "drift", slug: "drift", label: "Drift", title: "Drift between environments",
    description: "Which secrets are missing in dev, staging or production, and when each last changed. Values are never decrypted.",
    icon: GitCompare, usesEnvironment: false, keywords: ["compare", "parity", "missing"],
  },
  canaries: {
    id: "canaries", slug: "canaries", label: "Canary keys", title: "Canary keys",
    description: "Decoy secrets that nothing legitimate uses. If one is ever called, someone has your secrets, and you hear about it at once.",
    icon: Flame, usesEnvironment: false, keywords: ["honeytoken", "trap", "intrusion", "decoy", "tripwire"],
  },
  webhooks: {
    id: "webhooks", slug: "webhooks", label: "Webhooks", title: "Webhooks",
    description: "Signed notifications to your own systems when something important happens, retried if they fail.",
    icon: Webhook, usesEnvironment: false, keywords: ["events", "notifications", "hmac"],
  },
  audit: {
    id: "audit", slug: "audit", label: "Audit log", title: "Audit log",
    description: "Every change and access decision, in a tamper-evident chain you can verify and export.",
    icon: Activity, usesEnvironment: false, keywords: ["siem", "history", "events", "export"],
  },
  team: {
    id: "team", slug: "team", label: "Team & tokens", title: "Team & tokens",
    description: "Members, roles and invitations, plus CLI and CI tokens.",
    icon: Users, usesEnvironment: false, keywords: ["members", "invite", "pat", "service token", "ci", "role", "join"],
  },
  security: {
    id: "security", slug: "security", label: "Sign-in & SSO", title: "Sign-in & SSO",
    description: "Two-factor authentication, active sessions, and single sign-on for your organization.",
    icon: ShieldCheck, usesEnvironment: false, keywords: ["2fa", "totp", "saml", "scim", "sessions"],
  },
  billing: {
    id: "billing", slug: "billing", label: "Billing & plan", title: "Billing & plan",
    description: "Your plan, what you're using, and invoices.",
    icon: CreditCard, usesEnvironment: false, keywords: ["subscription", "upgrade", "quota", "invoice"],
  },
  account: {
    id: "account", slug: "account", label: "Account", title: "Account settings",
    description: "Manage your personal data across all workspaces.",
    icon: CircleUser, usesEnvironment: false, keywords: ["delete", "export", "settings", "privacy"],
  },
  project: {
    id: "project", slug: "project", label: "Project", title: "Project settings",
    description: "Rename or delete the selected project across all environments.",
    icon: FolderCog, usesEnvironment: false, keywords: ["rename", "delete", "settings"],
  },
  workspace: {
    id: "workspace", slug: "workspace", label: "Workspace", title: "Workspace",
    description: "The workspace's name and logo, and the IDs the CLI and API use.",
    icon: Building2, usesEnvironment: false, keywords: ["logo", "rename", "name", "organization", "settings", "slug", "id"],
  },
};

export interface NavGroup {
  id: string;
  label: string;
  icon: LucideIcon;
  items: ConsoleSection[];
}

/** Sidebar order. Each group is a heading over its pages; a group with one item has no heading. */
export const NAV: NavGroup[] = [
  { id: "overview", label: "Overview", icon: LayoutGrid, items: ["overview"] },
  { id: "access", label: "Access", icon: KeyRound, items: ["leases", "jit", "proxy"] },
  { id: "secrets", label: "Secrets", icon: Lock, items: ["vault", "drift"] },
  { id: "security", label: "Security", icon: ShieldCheck, items: ["canaries", "webhooks", "audit"] },
  { id: "settings", label: "Settings", icon: SlidersHorizontal, items: ["workspace", "project", "team", "security", "account", "billing"] },
];

export const sectionHref = (id: ConsoleSection) => {
  const slug = SECTIONS[id].slug;
  return slug ? `/dashboard/${slug}` : "/dashboard";
};

export const sectionFromPath = (pathname: string): ConsoleSection => {
  const slug = pathname.replace(/^\/dashboard\/?/, "").split("/")[0] ?? "";
  return (Object.values(SECTIONS).find((s) => s.slug === slug)?.id ?? "overview") as ConsoleSection;
};

/** Maps the pre-Phase-1 `/dashboard?tab=<id>` values onto the new routes. */
export const isLegacyTab = (tab: string | null): tab is ConsoleSection =>
  !!tab && Object.prototype.hasOwnProperty.call(SECTIONS, tab);
