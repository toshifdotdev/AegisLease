import type { Metadata } from "next";
import { ErrorScreen } from "@/components/error-screen";

export const metadata: Metadata = { title: "Page not found | AegisLease" };

export default function NotFound() {
  return (
    <ErrorScreen
      code="404"
      title="This page doesn't exist"
      message="The link may be old, or the address has a typo. Nothing about your workspace changed."
      actions={[
        { label: "Go to the console", href: "/dashboard", primary: true },
        { label: "Home", href: "/" },
      ]}
    />
  );
}
