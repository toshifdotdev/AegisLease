"use client";

import { Recovery, type ErrorProps } from "@/components/error-pages/recovery";

export default function RouteError({ error, retry }: ErrorProps) {
  return (
    <Recovery kind="page" title="This page couldn’t load" error={error} retry={retry}>
      Try again to reload this page. If the problem persists, open the console or return home.
    </Recovery>
  );
}
