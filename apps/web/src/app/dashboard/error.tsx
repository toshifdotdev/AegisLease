"use client";

import { Recovery, type ErrorProps } from "@/components/error-pages/recovery";

export default function ConsoleError({ error, retry }: ErrorProps) {
  return (
    <Recovery kind="console" title="This view couldn’t load" error={error} retry={retry}>
      Try again, or use the console menu to open another part of your workspace.
    </Recovery>
  );
}
