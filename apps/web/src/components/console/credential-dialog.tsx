"use client";

import { Button, Modal } from "@heroui/react";
import { Check, Copy } from "lucide-react";
import { useConsole } from "./console-context";

export interface ShownCredential {
  title: string;
  /** One line under the title, e.g. which login and database. */
  subtitle: string;
  rows: Array<{ label: string; value: string }>;
  /** Replaces the default "shown once, ends with the lease" sentence. */
  note?: string;
}

/** Body for a credential that is shown exactly once. Used inside an existing modal. */
export function ShownOnce({ credential, onDone }: { credential: ShownCredential; onDone: () => void }) {
  const { copyText } = useConsole();
  return (
    <>
      <Modal.Header className="flex flex-col items-start gap-1">
        <Modal.Heading className="flex items-center gap-2 text-[15px] font-semibold">
          <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--al-green)]/15 text-[var(--al-green)]"><Check className="h-3 w-3" strokeWidth={3} /></span>
          {credential.title}
        </Modal.Heading>
        <p className="mt-1 rounded-lg border border-[var(--al-amber)]/25 bg-[var(--al-amber)]/5 p-2.5 text-[13px] text-console-ink-2">{credential.subtitle}. {credential.note ?? "Copy it now: it is shown once and stops working when the lease ends."}</p>
      </Modal.Header>
      <Modal.Body className="space-y-3 py-4 text-[13px]">
        {credential.rows.map((row) => (
          <div key={row.label}>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-console-ink-2">{row.label}</span>
              <button type="button" onClick={() => copyText(row.value, row.label)} className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs hover:bg-white/5 text-[var(--al-accent)] hover:underline">
                <Copy className="h-3 w-3" aria-hidden />Copy
              </button>
            </div>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-console-line-strong bg-black/30 px-3 py-2.5 font-console-mono text-xs text-console-ink">{row.value}</pre>
          </div>
        ))}
      </Modal.Body>
      <Modal.Footer className="flex justify-end">
        <Button variant="primary" size="sm" onPress={onDone}>Done</Button>
      </Modal.Footer>
    </>
  );
}

/** A standalone dialog for a credential shown once, such as one collected from an approved request. */
export function CredentialDialog({ credential, onClose }: { credential: ShownCredential | null; onClose: () => void }) {
  return (
    <Modal isOpen={!!credential} onOpenChange={(o) => !o && onClose()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="md">
          <Modal.Dialog aria-label={credential?.title ?? "Credential"} className="font-console">
            {credential && <ShownOnce credential={credential} onDone={onClose} />}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

/** Turns a lease or claim payload into rows: a connection string plus psql, or KEY=value lines. */
export function credentialRows(payload: { credentials?: { connectionUrl: string }; secrets?: Record<string, string> }) {
  if (payload.credentials) {
    const url = payload.credentials.connectionUrl;
    return [{ label: "Connection", value: url }, { label: "psql", value: `psql "${url}"` }];
  }
  const lines = Object.entries(payload.secrets ?? {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join("\n");
  return [{ label: "Environment", value: lines || "# No secrets in this environment yet" }];
}
