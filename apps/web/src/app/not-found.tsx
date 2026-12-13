import type { Metadata } from "next";
import { Recovery } from "@/components/error-pages/recovery";

export const metadata: Metadata = { title: "Page not found | AegisLease" };

export default function NotFound() {
  return (
    <Recovery kind="missing" title="Page not found">
      Check the address for a typo, or open the console to find your workspace.
    </Recovery>
  );
}
