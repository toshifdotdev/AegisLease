import type { LeaseRecord } from "@/components/dashboard/types";
import { FormModal } from "../form-modal";
import { Holder } from "../ui";
import { ENV_LABEL } from "./lease-model";

export function RevokeGrantPreview({ lease, busy, onClose, onConfirm }: {
  lease: LeaseRecord; busy: boolean; onClose: () => void; onConfirm: () => void;
}) {
  const postgres = lease.type === "POSTGRES_DYNAMIC";
  const proxy = lease.type === "SCOPED_PROXY";
  const grant = postgres ? "PostgreSQL lease" : proxy ? "proxy token" : "environment bundle lease";
  const consequence = postgres ? "AegisLease asks PostgreSQL to remove the login and end its sessions. Cleanup can remain pending until the database confirms."
    : proxy ? "Future requests using this token will be refused. Requests already forwarded can finish."
    : "This lease ends. Copies of secret values can still be used until those values are rotated.";
  return (
    <FormModal open title={`Revoke this ${grant}?`} description={consequence}
      submitLabel="Confirm revoke" busyLabel="Revoking…" danger busy={busy} onClose={onClose} onSubmit={onConfirm}>
      <div className="rounded-lg border border-console-line px-3 py-2.5">
        <p className="mb-2 text-xs text-console-ink-3">1 affected grant</p>
        <Holder issuedTo={lease.issuedTo} sub={`${ENV_LABEL[lease.environment.name]}${lease.databaseTarget?.name ? ` · ${lease.databaseTarget.name}` : ""}`} />
        <p className="mt-2 break-all font-console-mono text-xs text-console-ink-3">{lease.pgRoleName ?? lease.id}</p>
      </div>
    </FormModal>
  );
}
