"use client";

import { useEffect } from "react";
import { ErrorScreen } from "@/components/error-screen";

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // The message can carry internals, so only the digest is shown; the console keeps the detail.
  useEffect(() => { console.error(error); }, [error]);
  return (
    <ErrorScreen
      code="Error"
      title="This page couldn't load"
      message="Something went wrong while showing this page. Trying again usually works. If it keeps happening, send us the reference below."
      reference={error.digest}
      actions={[
        { label: "Try again", onClick: reset, primary: true },
        { label: "Home", href: "/" },
      ]}
    />
  );
}
