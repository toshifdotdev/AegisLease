import type { OrgRole } from "@aegislease/shared";

export const ROLE_LABEL: Record<OrgRole, string> = { OWNER: "Owner", ADMIN: "Admin", DEVELOPER: "Developer", READER: "Reader" };

/** What each role can do, matching the checks the API makes. */
export const ROLE_HINT: Record<OrgRole, string> = {
  OWNER: "Everything, including billing, the workspace key and other owners",
  ADMIN: "Production secrets, members, settings, and approving access",
  DEVELOPER: "Secrets and leases outside production, and their own CI tokens",
  READER: "Names, history and the audit log; can request access",
};

const WEIGHT: Record<OrgRole, number> = { OWNER: 4, ADMIN: 3, DEVELOPER: 2, READER: 1 };

/** The API lets you manage members ranked below you; only owners grant or change owner. */
export const canManageMember = (me: OrgRole | undefined, them: OrgRole) => !!me && WEIGHT[me] >= WEIGHT.ADMIN && WEIGHT[them] < WEIGHT[me];
export const assignableRoles = (me: OrgRole | undefined): OrgRole[] =>
  me === "OWNER" ? ["OWNER", "ADMIN", "DEVELOPER", "READER"] : me === "ADMIN" ? ["ADMIN", "DEVELOPER", "READER"] : [];

export const daysLeft = (iso: string, now: number) => Math.ceil((Date.parse(iso) - now) / 86_400_000);
export const EXPIRY_CHOICES = [30, 90, 180, 365] as const;
