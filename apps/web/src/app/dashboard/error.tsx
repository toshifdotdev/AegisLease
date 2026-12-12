"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@heroui/react";
import { CircleAlert } from "lucide-react";

/** A section that crashes keeps the sidebar and top bar, so the rest of the console still works. */
export default function ConsoleError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div role="alert" className="console-card mx-auto mt-10 max-w-lg px-6 py-8 text-center">
      <CircleAlert className="mx-auto h-5 w-5 text-[var(--al-red)]" aria-hidden />
      <h1 className="mt-3 text-[15px] font-semibold text-console-ink">This page couldn&apos;t load</h1>
      <p className="mt-1.5 text-console-ink-2">
        Something went wrong while showing it. Nothing was changed. Other pages still work from the sidebar.
      </p>
      <div className="mt-5 flex justify-center gap-2">
        <Button size="sm" variant="primary" onPress={reset}>Try again</Button>
        <Link href="/dashboard" className="inline-flex h-8 items-center rounded-lg border border-console-line px-3 text-[13px] text-console-ink-2 hover:text-console-ink">Overview</Link>
      </div>
      {error.digest && <p className="mt-5 font-console-mono text-xs text-console-ink-3">Reference {error.digest}</p>}
    </div>
  );
}
