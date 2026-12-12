"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { AccessRequestsPage } from "@/components/console/access/access-requests-page";
import { LinkedAccessRequest } from "@/components/console/access/linked-access-request";

export default function Page() {
  return <Suspense><RequestPage /></Suspense>;
}

function RequestPage() {
  const requestId = useSearchParams().get("request");
  return requestId ? <LinkedAccessRequest requestId={requestId} /> : <AccessRequestsPage />;
}
