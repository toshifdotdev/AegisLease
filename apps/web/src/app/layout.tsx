import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { DesignProvider } from "@/components/design-provider";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "AegisLease — Zero-Trust Secret Vault & Ephemeral Credential Lease Broker",
  description:
    "Stop sharing static .env files and master database passwords. Encrypt secrets with AES-256-GCM envelope encryption, lease dynamic auto-expiring PostgreSQL roles, and inject credentials strictly into RAM.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      data-design="obsidian"
      className={`${inter.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-canvas font-sans text-ink selection:bg-accent selection:text-accentFg">
        <DesignProvider>{children}</DesignProvider>
      </body>
    </html>
  );
}
