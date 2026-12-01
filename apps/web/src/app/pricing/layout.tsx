import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pricing & Plans — AegisLease Ephemeral Secret & Database Broker",
  description:
    "Flat, predictable workspace pricing for encrypted secrets, dynamic PostgreSQL credentials, AI spend-capped API proxies, and enterprise SAML 2.0 / SCIM 2.0.",
};

export default function PricingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
