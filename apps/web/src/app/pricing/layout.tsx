import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pricing & Plans | AegisLease Ephemeral Secret & Database Broker",
  description:
    "Flat, predictable workspace pricing for encrypted secrets, dynamic PostgreSQL credentials, quota-limited AI API proxies, enterprise SAML 2.0 / SCIM 2.0, and self-hosted VPC deployments.",
};

export default function PricingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
