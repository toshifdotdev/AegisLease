"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ConsoleProvider } from "@/components/console/console-context";
import { ConsoleFallback, ConsoleShell } from "@/components/console/console-shell";
import { isLegacyTab, sectionHref } from "@/components/console/sections";

/**
 * Before Phase 1 every section lived at /dashboard?tab=<id>. Emails, billing
 * return URLs and bookmarks still use that form, so forward it to the new
 * route and keep the other query parameters (upgrade, interval, checkout).
 */
function useLegacyTabRedirect() {
  const router = useRouter();
  const pathname = usePathname();
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    if (pathname !== "/dashboard") { setChecked(true); return; }
    const params = new URLSearchParams(window.location.search);
    const tab = params.get("tab");
    const upgrade = params.get("upgrade");
    const target = upgrade && !tab ? "billing" : isLegacyTab(tab) && tab !== "overview" ? tab : null;
    if (!target) { setChecked(true); return; }
    params.delete("tab");
    const rest = params.toString();
    router.replace(`${sectionHref(target)}${rest ? `?${rest}` : ""}${window.location.hash}`);
  }, [pathname, router]);
  return checked;
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: 1 } },
  }));
  const ready = useLegacyTabRedirect();
  if (!ready) return <ConsoleFallback retry={() => undefined} />;
  return (
    <QueryClientProvider client={queryClient}>
      <ConsoleProvider fallback={(s) => <ConsoleFallback {...s} />}>
        <ConsoleShell>{children}</ConsoleShell>
      </ConsoleProvider>
    </QueryClientProvider>
  );
}
