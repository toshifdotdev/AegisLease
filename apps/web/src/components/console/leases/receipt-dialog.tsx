"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Modal } from "@heroui/react";
import { ChevronRight, Copy, Download, ShieldCheck, ShieldX } from "lucide-react";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import { useConsole } from "../console-context";
import { Tag } from "../ui";
import { formatLength } from "./lease-model";

/** GET /api/leases/:id/revocation-receipt */
export interface ReceiptDocument {
  receipt: {
    receiptId: string;
    issuedAt: string;
    environment: string;
    lease: { id: string; holder: string; agent: string | null; access: string; grantedRole: string | null; roleName: string; issuedAt: string; scheduledEnd: string };
    database: { targetId: string; name: string; databaseName: string | null; serverVersion: string | null; systemIdentifier: string | null };
    revocation: {
      outcome: "revoked" | "expired"; reason: string; requestedBy: string; requestedAt: string; confirmedAt: string; secondsToConfirm: number;
      loginDisabledFirst: boolean; sessionsEnded: number; sessionsRemaining: number; roleRemoved: boolean; roleAbsentAtCheck: boolean; objectsKeptAndReassigned: number;
    };
    scope: string;
  };
  signature: { alg: string; keyId: string; value: string };
  sha256: string;
  auditEntry: { sequence: number; entryHash: string } | null;
}

interface CheckResult { valid: boolean; reason?: string; onRecord: boolean | null }

/** "right after", "2 seconds after", "25 min after". Retries can make it long, which is worth seeing. */
const afterText = (s: number) =>
  s < 1 ? "right after" : s < 60 ? `${s} ${s === 1 ? "second" : "seconds"} after` : `${formatLength(s)} after`;

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Node.js check that needs nothing but the receipt file and the public key list. */
const verifySnippet = (leaseId: string) => `// node verify-receipt.mjs   (Node 18+)
import crypto from "node:crypto";
import fs from "node:fs";
const doc = JSON.parse(fs.readFileSync("revocation-receipt-${leaseId}.json", "utf8"));
const sort = (v) => Array.isArray(v) ? v.map(sort)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
const { keys } = await (await fetch("${API_BASE_URL}/api/revocation-receipts/keys")).json();
const key = keys.find((k) => k.keyId === doc.signature.keyId);
const ok = crypto.verify(null, Buffer.from(JSON.stringify(sort(doc.receipt))), key.pem, Buffer.from(doc.signature.value, "base64"));
console.log(ok ? "Valid receipt" : "NOT valid");`;

/** The signed proof that the database confirmed a lease is gone, with its own signature check. */
export function ReceiptDialog({ leaseId, onClose }: { leaseId: string | null; onClose: () => void }) {
  const { copyText } = useConsole();
  const [showHow, setShowHow] = useState(false);
  const doc = useQuery({
    queryKey: ["receipt", leaseId],
    enabled: Boolean(leaseId),
    staleTime: Infinity,
    queryFn: () => apiFetch<ReceiptDocument>(`/api/leases/${leaseId}/revocation-receipt`),
  });
  const check = useQuery({
    queryKey: ["receipt-check", leaseId, doc.data?.sha256],
    enabled: Boolean(doc.data),
    staleTime: Infinity,
    queryFn: () => apiFetch<CheckResult>("/api/revocation-receipts/verify", { method: "POST", body: JSON.stringify({ document: doc.data }) }),
  });

  const download = () => {
    if (!doc.data) return;
    const blob = new Blob([JSON.stringify(doc.data, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: `revocation-receipt-${leaseId}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const r = doc.data?.receipt;
  const verified = check.data?.valid && check.data.onRecord !== false;
  return (
    <Modal isOpen={Boolean(leaseId)} onOpenChange={(o) => !o && onClose()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="lg" scroll="inside">
          <Modal.Dialog aria-label="Revocation receipt" className="font-console">
            <Modal.Header className="flex flex-col items-start gap-1">
              <Modal.Heading className="flex items-center gap-2.5 text-[15px] font-semibold">
                <span className={`grid h-7 w-7 place-items-center rounded-lg ${check.data && !verified ? "bg-[var(--al-red)]/12 text-[var(--al-red)]" : "bg-[var(--al-green)]/12 text-[var(--al-green)]"}`}>
                  {check.data && !verified ? <ShieldX className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
                </span>
                Revocation receipt
                {check.isLoading || !check.data ? <Tag>Checking signature…</Tag>
                  : verified ? <Tag tone="ok" dot>Signature valid</Tag> : <Tag tone="danger" dot>Signature not valid</Tag>}
              </Modal.Heading>
              {r && (
                <p className="text-[13px] text-console-ink-3">
                  The database confirmed <span className="font-console-mono text-console-ink-2">{r.lease.roleName}</span> and its sessions are gone,{" "}
                  {afterText(r.revocation.secondsToConfirm)} it was {r.revocation.outcome === "expired" ? "due to expire" : "revoked"}.
                </p>
              )}
            </Modal.Header>
            <Modal.Body className="space-y-4 py-4 text-[13px]">
              {doc.isLoading ? (
                <div className="space-y-2" role="status" aria-label="Loading receipt">{[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded-lg bg-white/[0.03]" />)}</div>
              ) : doc.isError || !r || !doc.data ? (
                <p role="alert" className="rounded-lg border border-console-line px-3 py-6 text-center text-console-ink-2">{(doc.error as Error | null)?.message ?? "The receipt could not be loaded."}</p>
              ) : (
                <>
                  <div className="console-rise-in grid gap-px overflow-hidden rounded-xl border border-console-line bg-console-line sm:grid-cols-3">
                    {[
                      ["Login disabled first", r.revocation.loginDisabledFirst ? "Yes" : "Already gone"],
                      ["Sessions ended", String(r.revocation.sessionsEnded)],
                      ["Left afterwards", r.revocation.roleAbsentAtCheck && r.revocation.sessionsRemaining === 0 ? "Nothing" : "Check failed"],
                    ].map(([label, value]) => (
                      <div key={label} className="bg-console-panel px-3.5 py-3">
                        <div className="text-xs text-console-ink-3">{label}</div>
                        <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-console-ink">{value}</div>
                      </div>
                    ))}
                  </div>

                  <dl className="grid grid-cols-[9rem_minmax(0,1fr)] gap-x-4 gap-y-2">
                    {([
                      ["Held by", r.lease.agent ? `agent:${r.lease.agent}` : r.lease.holder],
                      ["Access", r.lease.grantedRole ? `Role ${r.lease.grantedRole}` : r.lease.access === "READ_WRITE" ? "Read & write" : "Read only"],
                      ["Database", [r.database.name, r.database.databaseName, r.database.serverVersion && `PostgreSQL ${r.database.serverVersion}`].filter(Boolean).join(" · ")],
                      ["Server ID", r.database.systemIdentifier ?? "Not readable by the connector role on this server"],
                      ["Asked by", `${r.revocation.requestedBy} · ${when(r.revocation.requestedAt)}`],
                      ["Confirmed", when(r.revocation.confirmedAt)],
                      ["Data kept", r.revocation.objectsKeptAndReassigned ? `${r.revocation.objectsKeptAndReassigned} objects the lease created, handed to the connector role` : "The lease owned nothing"],
                    ] as const).map(([k, v]) => (
                      <div key={k} className="contents">
                        <dt className="text-console-ink-3">{k}</dt>
                        <dd className="min-w-0 break-words text-console-ink">{v}</dd>
                      </div>
                    ))}
                  </dl>

                  <p className="rounded-lg bg-white/[0.025] px-3 py-2.5 text-xs leading-relaxed text-console-ink-3">{r.scope}</p>

                  <div className="space-y-1.5 text-xs">
                    {([
                      ["Receipt", r.receiptId],
                      ["Signed with", `Ed25519 key ${doc.data.signature.keyId}`],
                      ["Audit log", doc.data.auditEntry ? `entry #${doc.data.auditEntry.sequence} · ${doc.data.auditEntry.entryHash.slice(0, 16)}…` : "not found"],
                    ] as const).map(([k, v]) => (
                      <div key={k} className="flex items-center gap-3">
                        <span className="w-24 shrink-0 text-console-ink-3">{k}</span>
                        <span className="min-w-0 flex-1 truncate font-console-mono text-console-ink-2">{v}</span>
                        {k === "Receipt" && <button type="button" onClick={() => void copyText(r.receiptId, "Receipt ID")} aria-label="Copy receipt ID" className="text-console-ink-3 hover:text-console-ink"><Copy className="h-3.5 w-3.5" /></button>}
                      </div>
                    ))}
                    {check.data && !verified && (
                      <p role="alert" className="text-[var(--al-red)]">
                        {check.data.onRecord === false ? "This receipt doesn't match the one on record." : `The signature didn't check out (${check.data.reason?.toLowerCase().replace(/_/g, " ")}).`}
                      </p>
                    )}
                  </div>

                  <div>
                    <button type="button" onClick={() => setShowHow((v) => !v)} aria-expanded={showHow}
                      className="flex items-center gap-1.5 text-xs font-medium text-console-ink-2 hover:text-console-ink">
                      <ChevronRight className={`h-3.5 w-3.5 transition-transform duration-200 ${showHow ? "rotate-90" : ""}`} aria-hidden />Check it yourself
                    </button>
                    <div className={`grid transition-[grid-template-rows] duration-200 ease-console ${showHow ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                      <div className="overflow-hidden">
                        <p className="mt-2 text-xs text-console-ink-3">Anyone with the downloaded file can check it, without an account: the public keys are published at <span className="font-console-mono">/api/revocation-receipts/keys</span>.</p>
                        <pre className="mt-2 max-h-56 overflow-auto rounded-lg border border-console-line-strong bg-black/30 px-3 py-2.5 font-console-mono text-[11px] leading-relaxed text-console-ink-2">{verifySnippet(r.lease.id)}</pre>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onPress={onClose}>Close</Button>
              <Button variant="primary" size="sm" isDisabled={!doc.data} onPress={download}><Download className="h-3.5 w-3.5" aria-hidden />Download JSON</Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
