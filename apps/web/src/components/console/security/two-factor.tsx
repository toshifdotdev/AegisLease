"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Button, Modal } from "@heroui/react";
import { Check, Copy, TriangleAlert } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { fieldClass, Segmented } from "../ui";

const codeInput = `${fieldClass.replace("w-full", "w-40")} text-center font-console-mono text-base tracking-[0.3em]`;
const digits = (s: string) => s.replace(/\D/g, "").slice(0, 6);

/** Status, setup, recovery codes and turning off, for the signed-in person. */
export function TwoFactorCard() {
  const { profile } = useConsole();
  const [dialog, setDialog] = useState<"enable" | "codes" | "disable" | null>(null);
  const on = profile.twoFactorEnabled;
  const left = profile.recoveryCodesLeft ?? null;
  const low = on && left !== null && left <= 2;

  return (
    <div className="flex flex-wrap items-start gap-x-6 gap-y-3 px-4 py-4">
      <div className="min-w-0 flex-1 basis-72">
        <div className="flex items-center gap-2 text-console-ink">
          Two-factor sign-in
          {on ? <span className="rounded px-1.5 py-px text-[11px] text-[var(--al-green)] ring-1 ring-inset ring-[var(--al-green)]/30">On</span>
            : <span className="rounded px-1.5 py-px text-[11px] text-brand-amber ring-1 ring-inset ring-brand-amber/30">Off</span>}
        </div>
        <p className="mt-0.5 text-xs text-console-ink-3">
          {on
            ? <>Signing in with a password also asks for a code from your authenticator app. {left !== null && <span className={low ? "text-brand-amber" : ""}>{left} of 8 recovery codes left{low ? ", so make new ones soon" : ""}.</span>}</>
            : "Anyone with your password can sign in and reach production secrets. An authenticator app stops that."}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {on ? (
          <>
            <Button size="sm" variant="secondary" onPress={() => setDialog("codes")}>New recovery codes</Button>
            <Button size="sm" variant="ghost" className="text-[var(--al-red)]" onPress={() => setDialog("disable")}>Turn off</Button>
          </>
        ) : <Button size="sm" variant="primary" onPress={() => setDialog("enable")}>Turn on</Button>}
      </div>
      <EnableDialog open={dialog === "enable"} onClose={() => setDialog(null)} />
      <NewCodesDialog open={dialog === "codes"} onClose={() => setDialog(null)} />
      <DisableDialog open={dialog === "disable"} onClose={() => setDialog(null)} />
    </div>
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  const { copyText } = useConsole();
  const download = () => {
    const url = URL.createObjectURL(new Blob([`AegisLease recovery codes. Each works once.\n\n${codes.join("\n")}\n`], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "aegislease-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div>
      <ol aria-label="Recovery codes" className="grid grid-cols-2 gap-1.5 rounded-lg border border-console-line-strong bg-black/30 p-3 font-console-mono text-xs text-console-ink">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ol>
      <div className="mt-2 flex gap-4 text-xs">
        <button type="button" onClick={() => void copyText(codes.join("\n"), "Recovery codes")} className="flex items-center gap-1.5 text-[var(--al-accent)] hover:underline"><Copy className="h-3 w-3" aria-hidden />Copy</button>
        <button type="button" onClick={download} className="text-[var(--al-accent)] hover:underline">Download .txt</button>
      </div>
    </div>
  );
}

function EnableDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { notify, refreshProfile, copyText } = useConsole();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string; svg: string } | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSetup(null); setCode(""); setCodes(null); setError(null);
    let live = true;
    apiFetch<{ secret: string; otpauthUrl: string }>("/api/auth/2fa/enroll", { method: "POST", body: "{}" })
      .then(async (r) => {
        // Dark modules on white: the contrast authenticator cameras expect.
        const svg = await QRCode.toString(r.otpauthUrl, { type: "svg", margin: 2, errorCorrectionLevel: "M", color: { dark: "#0b0d11", light: "#ffffff" } });
        if (live) setSetup({ ...r, svg });
      })
      .catch((err: Error) => { if (live) setError(err.message); });
    return () => { live = false; };
  }, [open]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<{ recoveryCodes: string[] }>("/api/auth/2fa/confirm", { method: "POST", body: JSON.stringify({ code }) });
      setCodes(r.recoveryCodes);
      await refreshProfile();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const done = () => { if (codes) notify("ok", "Two-factor sign-in is on"); onClose(); };

  return (
    <Modal isOpen={open} onOpenChange={(o) => !o && done()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="md">
          <Modal.Dialog aria-label={codes ? "Save your recovery codes" : "Turn on two-factor sign-in"} className="font-console">
            {codes ? (
              <>
                <Modal.Header className="flex flex-col items-start gap-1">
                  <Modal.Heading className="flex items-center gap-2 text-[15px] font-semibold">
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--al-green)]/15 text-[var(--al-green)]"><Check className="h-3 w-3" strokeWidth={3} /></span>
                    Save your recovery codes
                  </Modal.Heading>
                  <p className="text-[13px] text-console-ink-3">If you lose your phone, each code signs you in once instead of an authenticator code. They are shown only now; keep them somewhere other than this device.</p>
                </Modal.Header>
                <Modal.Body className="py-4 text-[13px]"><RecoveryCodes codes={codes} /></Modal.Body>
                <Modal.Footer className="flex justify-end"><Button variant="primary" size="sm" onPress={done}>I've saved them</Button></Modal.Footer>
              </>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); void confirm(); }}>
                <Modal.Header className="flex flex-col items-start gap-1">
                  <Modal.Heading className="text-[15px] font-semibold">Turn on two-factor sign-in</Modal.Heading>
                  <p className="text-[13px] text-console-ink-3">Scan this with an authenticator app such as 1Password, Google Authenticator or Authy, then enter the 6-digit code it shows.</p>
                </Modal.Header>
                <Modal.Body className="space-y-4 py-4 text-[13px]">
                  <div className="flex flex-wrap items-center gap-5">
                    <div aria-label="QR code for your authenticator app" role="img"
                      className="grid h-40 w-40 shrink-0 place-items-center overflow-hidden rounded-lg bg-white [&_svg]:h-full [&_svg]:w-full"
                      dangerouslySetInnerHTML={setup ? { __html: setup.svg } : undefined}>
                      {setup ? undefined : <span className="text-xs text-neutral-500">{error ? "" : "Loading…"}</span>}
                    </div>
                    <div className="min-w-0 flex-1 basis-48 space-y-1.5">
                      <div className="text-console-ink-2">Can't scan? Enter this key</div>
                      <div className="flex items-start gap-2">
                        <code className="min-w-0 break-all font-console-mono text-xs text-console-ink">{setup?.secret.replace(/(.{4})/g, "$1 ").trim() ?? "…"}</code>
                        {setup && <button type="button" onClick={() => void copyText(setup.secret, "Setup key")} aria-label="Copy setup key" className="shrink-0 text-console-ink-3 hover:text-console-ink"><Copy className="h-3.5 w-3.5" /></button>}
                      </div>
                      <p className="text-xs text-console-ink-3">Time-based, 6 digits, 30 seconds.</p>
                    </div>
                  </div>
                  <label className="block">Code from the app
                    <input autoFocus inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(digits(e.target.value))} placeholder="000000" className={`mt-1.5 block ${codeInput}`} />
                  </label>
                  {error && <p role="alert" className="text-xs text-[var(--al-red)]">{error}</p>}
                </Modal.Body>
                <Modal.Footer className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onPress={onClose}>Cancel</Button>
                  <Button type="submit" variant="primary" size="sm" isDisabled={busy || code.length !== 6 || !setup}>{busy ? "Checking…" : "Turn on"}</Button>
                </Modal.Footer>
              </form>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

function NewCodesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { notify, refreshProfile } = useConsole();
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setCode(""); setCodes(null); } }, [open]);

  const submit = async () => {
    setBusy(true);
    try {
      const r = await apiFetch<{ recoveryCodes: string[] }>("/api/auth/2fa/recovery-codes", { method: "POST", body: JSON.stringify({ code }) });
      setCodes(r.recoveryCodes);
      await refreshProfile();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (codes) {
    return (
      <Modal isOpen={open} onOpenChange={(o) => !o && onClose()}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="md">
            <Modal.Dialog aria-label="Your new recovery codes" className="font-console">
              <Modal.Header className="flex flex-col items-start gap-1">
                <Modal.Heading className="text-[15px] font-semibold">Your new recovery codes</Modal.Heading>
                <p className="text-[13px] text-console-ink-3">The old ones no longer work. These are shown only now.</p>
              </Modal.Header>
              <Modal.Body className="py-4 text-[13px]"><RecoveryCodes codes={codes} /></Modal.Body>
              <Modal.Footer className="flex justify-end"><Button variant="primary" size="sm" onPress={onClose}>I've saved them</Button></Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    );
  }
  return (
    <FormModal open={open} onClose={onClose} onSubmit={() => void submit()} busy={busy} busyLabel="Checking…" disabled={code.length !== 6}
      title="Make new recovery codes?" submitLabel="Make new codes"
      description="You get 8 new codes, and every old one stops working. Enter the code your authenticator app shows now.">
      <label className="block">Code from the app
        <input autoFocus inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(digits(e.target.value))} placeholder="000000" className={`mt-1.5 block ${codeInput}`} />
      </label>
    </FormModal>
  );
}

function DisableDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { notify, refreshProfile } = useConsole();
  const [how, setHow] = useState<"code" | "password">("code");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setHow("code"); setValue(""); } }, [open]);
  const valid = how === "password" ? value.length > 0 : value.trim().length >= 6;

  const submit = async () => {
    setBusy(true);
    try {
      await apiFetch("/api/auth/2fa/disable", { method: "POST", body: JSON.stringify(how === "password" ? { password: value } : { code: value.trim() }) });
      await refreshProfile();
      notify("ok", "Two-factor sign-in is off");
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal open={open} onClose={onClose} onSubmit={() => void submit()} busy={busy} busyLabel="Turning off…" danger disabled={!valid}
      title="Turn off two-factor sign-in?" submitLabel="Turn off"
      description="After this, your password alone signs you in. Your recovery codes stop working.">
      <Segmented label="Confirm with" value={how} onChange={(v) => { setHow(v); setValue(""); }} options={[
        { id: "code", label: "Authenticator or recovery code" }, { id: "password", label: "Password" },
      ]} />
      {how === "code" ? (
        <label className="block">Code
          <input autoFocus autoComplete="one-time-code" value={value} onChange={(e) => setValue(e.target.value)} placeholder="000000 or aegl_rc_…" spellCheck={false} className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
        </label>
      ) : (
        <label className="block">Password
          <input autoFocus type="password" autoComplete="current-password" value={value} onChange={(e) => setValue(e.target.value)} className={`mt-1.5 ${fieldClass}`} />
        </label>
      )}
      <p className="flex gap-2 text-xs text-console-ink-3"><TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-brand-amber" aria-hidden />If you signed up with Google, GitHub or SSO, use a code: those accounts have no password unless you set one.</p>
    </FormModal>
  );
}
