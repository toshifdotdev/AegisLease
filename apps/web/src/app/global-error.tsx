"use client";

import "./globals.css";
import { ErrorScreen } from "@/components/error-screen";

/** Replaces the root layout when it fails, so it brings its own html and body. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en" data-theme="dark">
      <body className="min-h-screen bg-canvas font-sans text-ink">
        <ErrorScreen
          code="Error"
          title="AegisLease couldn't load"
          message="Something went wrong before the page could start. Reload to try again. Your secrets and leases are not affected."
          reference={error.digest}
          actions={[
            { label: "Reload", onClick: () => { reset(); window.location.reload(); }, primary: true },
            { label: "Home", href: "/" },
          ]}
        />
      </body>
    </html>
  );
}
