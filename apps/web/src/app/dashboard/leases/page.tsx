"use client";

import { Suspense } from "react";
import { LeasesPage } from "@/components/console/leases/leases-page";

export default function Page() {
  return <Suspense><LeasesPage /></Suspense>;
}
