"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { EnvironmentName } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import type { PersonalOverrideRecord, SecretMetadata } from "@/components/dashboard/types";
import { useConsole } from "../console-context";

const PAGE = 200;

/** Every secret in one environment. The API pages at 200, so this follows `hasMore`. */
export function useSecrets(env: EnvironmentName) {
  const { activeProject } = useConsole();
  return useQuery({
    queryKey: ["secrets", activeProject?.id, env],
    enabled: Boolean(activeProject),
    queryFn: async () => {
      const all: SecretMetadata[] = [];
      for (let offset = 0; ; offset += PAGE) {
        const page = await apiFetch<{ secrets: SecretMetadata[]; pagination?: { hasMore?: boolean } }>(
          `/api/projects/${activeProject!.id}/environments/${env}/secrets?limit=${PAGE}&offset=${offset}`,
        );
        all.push(...(page.secrets ?? []));
        if (!page.pagination?.hasMore || !page.secrets?.length) return all;
      }
    },
  });
}

/** The signed-in person's own overrides in one environment. */
export function useOverrides(env: EnvironmentName) {
  const { activeProject } = useConsole();
  return useQuery({
    queryKey: ["secret-overrides", activeProject?.id, env],
    enabled: Boolean(activeProject),
    queryFn: () => apiFetch<{ overrides: PersonalOverrideRecord[] }>(`/api/projects/${activeProject!.id}/environments/${env}/personal-overrides`)
      .then((r) => r.overrides ?? []),
  });
}

/** Refetches everything a secret change can affect: the list, the key pickers, drift and the Inbox. */
export function useSecretsRefresh() {
  const { activeProject } = useConsole();
  const queryClient = useQueryClient();
  return async () => {
    const id = activeProject?.id;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["secrets", id] }),
      queryClient.invalidateQueries({ queryKey: ["secret-overrides", id] }),
      queryClient.invalidateQueries({ queryKey: ["secret-keys", id] }),
      queryClient.invalidateQueries({ queryKey: ["secret-drift", id] }),
      queryClient.invalidateQueries({ queryKey: ["inbox", id] }),
    ]);
  };
}

/** Values need a developer role, or an admin role in production. Readers see names and history only. */
export function useSecretAccess(env: EnvironmentName) {
  const { activeOrg, canManage } = useConsole();
  const developer = activeOrg?.role === "DEVELOPER" || canManage;
  return { canUse: env === "prod" ? canManage : developer, isOwner: activeOrg?.role === "OWNER" };
}

export const currentVersionOf = (s: SecretMetadata) => s.versions.find((v) => v.version === s.currentVersion) ?? s.versions[0];
export const latestVersionOf = (s: SecretMetadata) => s.versions.reduce((m, v) => Math.max(m, v.version), s.currentVersion);

export const SECRET_KEY = /^[A-Z][A-Z0-9_]*$/;
export const FOLDER = /^[a-zA-Z0-9][a-zA-Z0-9/_-]*$/;
export const TAG = /^[a-zA-Z0-9:_-]{1,32}$/;
export const parseTags = (s: string) => s.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean);
