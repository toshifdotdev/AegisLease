"use client";

import { Recovery, type ErrorProps } from "@/components/error-pages/recovery";

export default function GlobalError({ error }: ErrorProps) {
  // The root layout itself failed. Start a fresh document without relying on the router.
  return (
    <html lang="en" data-theme="dark">
      <head>
        <title>AegisLease couldn’t start</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>
      <body style={{ margin: 0, background: "#000", color: "#f4f4f6" }}>
        <Recovery
          kind="app"
          title="AegisLease couldn’t start"
          error={error}
          retry={() => window.location.reload()}
        >
          Try again to restart the app. If it still won’t open, wait a few minutes and reload.
        </Recovery>
      </body>
    </html>
  );
}
