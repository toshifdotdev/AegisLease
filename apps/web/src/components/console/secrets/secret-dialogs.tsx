"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import type { EnvironmentName } from "@aegislease/shared";
import { apiFetch } from "@/lib/api";
import type { SecretMetadata } from "@/components/dashboard/types";
import { useConsole } from "../console-context";
import { FormModal } from "../form-modal";
import { ENV_LABEL } from "../leases/lease-model";
import { fieldClass } from "../ui";
import { FOLDER, latestVersionOf, parseTags, SECRET_KEY, TAG, useSecretsRefresh } from "./use-secrets";

/** Typing "stripe key" gives STRIPE_KEY. */
const toKey = (s: string) => s.toUpperCase().replace(/[\s.-]+/g, "_").replace(/[^A-Z0-9_]/g, "");
const areaClass = `${fieldClass} h-auto min-h-[84px] py-2 font-console-mono text-xs leading-relaxed`;

/** Adds a secret, or stores a new value for one as the next version. */
export function SecretDialog({ env, editing, existing, open, onClose, initialKey }: {
  env: EnvironmentName; editing: SecretMetadata | null; existing: SecretMetadata[]; open: boolean; onClose: () => void;
  /** Fills in the key when adding, for example a key that is missing here. */
  initialKey?: string;
}) {
  const { activeProject, notify } = useConsole();
  const refresh = useSecretsRefresh();
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [folder, setFolder] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKey(editing?.key ?? initialKey ?? "");
    setValue("");
    setFolder(editing?.folder ?? "");
    setTags(editing?.tags.join(", ") ?? "");
  }, [open, editing, initialKey]);

  const clash = !editing ? existing.find((s) => s.key === key) : undefined;
  const target = editing ?? clash;
  const tagList = parseTags(tags);
  const problem =
    key && !SECRET_KEY.test(key) ? "Keys start with a letter and use A–Z, 0–9 and _."
      : folder.trim() && !FOLDER.test(folder.trim()) ? "Folders use letters, numbers, /, - and _."
        : tagList.some((t) => !TAG.test(t)) ? "Tags use letters, numbers, :, - and _, up to 32 characters."
          : tagList.length > 10 ? "Up to 10 tags." : null;

  const submit = async () => {
    if (!activeProject || problem || !key || !value) return;
    setBusy(true);
    try {
      // The API replaces folder and tags on every save, so always send them. Adding over an
      // existing key with both left blank keeps that secret's own folder and tags.
      const keep = clash && !folder.trim() && !tagList.length;
      const sendFolder = keep ? clash.folder ?? "" : folder.trim();
      await apiFetch("/api/secrets", {
        method: "POST",
        body: JSON.stringify({
          projectId: activeProject.id, environment: env, key, value,
          ...(sendFolder && { folder: sendFolder }),
          tags: keep ? clash.tags : tagList,
        }),
      });
      await refresh();
      notify("ok", target ? `Saved ${key} as v${latestVersionOf(target) + 1}` : `Added ${key} to ${ENV_LABEL[env]}`);
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal open={open} onClose={onClose} onSubmit={() => void submit()} busy={busy} size="md"
      disabled={!key || !value || !!problem}
      title={editing ? `New value for ${editing.key}` : `Add a secret to ${ENV_LABEL[env]}`}
      submitLabel={target ? `Save as v${latestVersionOf(target) + 1}` : "Add secret"}
      description={editing
        ? "The new value becomes the current version. Earlier versions stay in the history, so you can switch back."
        : "The API encrypts the value with its own data key before storing it. Use ${OTHER_KEY} to build it from another secret in this environment."}>
      {!editing && (
        <label className="block">Key
          <input autoFocus={!initialKey} required value={key} onChange={(e) => setKey(toKey(e.target.value))} placeholder="STRIPE_SECRET_KEY" spellCheck={false} autoComplete="off"
            className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
          {clash && <span className="mt-1.5 block text-xs text-brand-amber">{key} already exists here. Saving adds v{latestVersionOf(clash) + 1}{clash.folder || clash.tags.length ? " and keeps its folder and tags unless you set new ones" : ""}.</span>}
        </label>
      )}
      <label className="block">Value
        <textarea autoFocus={!!editing || !!initialKey} required value={value} onChange={(e) => setValue(e.target.value)} rows={3} spellCheck={false} autoComplete="off" data-1p-ignore
          placeholder={editing ? "Paste the new value" : "sk_live_…"} className={`mt-1.5 ${areaClass}`} />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">Folder <span className="text-console-ink-3">(optional)</span>
          <input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="payments/stripe" spellCheck={false} className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
        </label>
        <label className="block">Tags <span className="text-console-ink-3">(comma-separated)</span>
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="pci, billing" spellCheck={false} className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
        </label>
      </div>
      {problem && <p role="alert" className="text-xs text-[var(--al-red)]">{problem}</p>}
    </FormModal>
  );
}

interface Parsed { keys: string[]; invalid: Array<{ line: number; text: string }> }
/** Reads key names only, the same way the API does, so mistakes show before upload. */
function parseKeys(raw: string): Parsed {
  const keys: string[] = [];
  const invalid: Parsed["invalid"] = [];
  raw.replace(/\r\n/g, "\n").split("\n").forEach((l, i) => {
    const line = l.trim();
    if (!line || line.startsWith("#")) return;
    const body = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eq = body.indexOf("=");
    const k = eq > 0 ? body.slice(0, eq).trim() : "";
    if (!SECRET_KEY.test(k)) invalid.push({ line: i + 1, text: eq > 0 ? k : body.slice(0, 40) });
    else if (!keys.includes(k)) keys.push(k);
  });
  return { keys, invalid };
}

export function ImportDialog({ env, existing, open, onClose }: { env: EnvironmentName; existing: SecretMetadata[]; open: boolean; onClose: () => void }) {
  const { activeProject, notify } = useConsole();
  const refresh = useSecretsRefresh();
  const [content, setContent] = useState("");
  const [overwrite, setOverwrite] = useState(true);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setContent(""); setOverwrite(true); } }, [open]);

  const parsed = useMemo(() => parseKeys(content), [content]);
  const have = new Set(existing.map((s) => s.key));
  const replacing = parsed.keys.filter((k) => have.has(k)).length;
  const adding = parsed.keys.length - replacing;

  const submit = async () => {
    if (!activeProject || !parsed.keys.length || parsed.invalid.length) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ createdCount: number; updatedCount: number; skippedCount: number }>("/api/secrets/bulk-import", {
        method: "POST",
        body: JSON.stringify({ projectId: activeProject.id, environment: env, dotenvContent: content, overwrite }),
      });
      await refresh();
      const parts = [`${r.createdCount} added`, r.updatedCount ? `${r.updatedCount} updated` : "", r.skippedCount ? `${r.skippedCount} kept as they were` : ""].filter(Boolean);
      notify("ok", `Imported into ${ENV_LABEL[env]}: ${parts.join(", ")}`);
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 256 * 1024) return notify("err", "That file is over 256 KB.");
    setContent(await f.text());
  };

  return (
    <FormModal open={open} onClose={onClose} onSubmit={() => void submit()} busy={busy} busyLabel="Importing…" size="lg"
      disabled={!parsed.keys.length || parsed.invalid.length > 0}
      title={`Import a .env file into ${ENV_LABEL[env]}`}
      submitLabel={parsed.keys.length ? `Import ${parsed.keys.length} ${parsed.keys.length === 1 ? "secret" : "secrets"}` : "Import"}
      description="Paste the file or choose it from disk. Comments, quotes and export prefixes are fine. Everything is saved in one step, or nothing is.">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="dotenv-content" className="text-console-ink-2">Contents</label>
          <button type="button" onClick={() => file.current?.click()} className="inline-flex items-center gap-1.5 text-xs text-console-ink-2 hover:text-console-ink">
            <FileUp className="h-3.5 w-3.5" aria-hidden />Choose file
          </button>
          <input ref={file} type="file" accept=".env,.txt,text/plain" className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
        <textarea id="dotenv-content" value={content} onChange={(e) => setContent(e.target.value)} rows={9} spellCheck={false} autoComplete="off" data-1p-ignore
          placeholder={"# payments service\nSTRIPE_SECRET_KEY=sk_live_…\nAPI_URL=https://${API_HOST}/v1"} className={`${areaClass} min-h-[180px]`} />
      </div>
      {parsed.invalid.length > 0 ? (
        <p role="alert" className="text-xs text-[var(--al-red)]">
          Line {parsed.invalid[0]!.line} isn&apos;t <span className="font-console-mono">KEY=value</span> with an UPPER_SNAKE_CASE key
          {parsed.invalid[0]!.text && <>: <span className="font-console-mono">{parsed.invalid[0]!.text}</span></>}
          {parsed.invalid.length > 1 && ` (and ${parsed.invalid.length - 1} more)`}.
        </p>
      ) : parsed.keys.length > 0 && (
        <p className="text-xs text-console-ink-3">
          {adding} new{replacing > 0 && <>, {replacing} already in {ENV_LABEL[env]}</>}.
        </p>
      )}
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--al-accent)]" />
        <span>
          <span className="block text-console-ink">Replace keys that already exist</span>
          <span className="block text-xs text-console-ink-3">Each replaced key gets a new version; the old value stays in its history. Turn this off to only add missing keys.</span>
        </span>
      </label>
    </FormModal>
  );
}

/** A personal value for one key, used only by the signed-in person's own CLI runs. */
export function OverrideDialog({ env, sharedKeys, open, initialKey, onClose }: {
  env: EnvironmentName; sharedKeys: string[]; open: boolean; initialKey?: string; onClose: () => void;
}) {
  const { activeProject, notify } = useConsole();
  const refresh = useSecretsRefresh();
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setKey(initialKey ?? ""); setValue(""); } }, [open, initialKey]);
  const valid = SECRET_KEY.test(key) && !!value;

  const submit = async () => {
    if (!activeProject || !valid) return;
    setBusy(true);
    try {
      await apiFetch("/api/secrets/personal-overrides", { method: "POST", body: JSON.stringify({ projectId: activeProject.id, environment: env, key, value }) });
      await refresh();
      notify("ok", `Your ${key} override is saved`);
      onClose();
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal open={open} onClose={onClose} onSubmit={() => void submit()} busy={busy} disabled={!valid} size="md"
      title={`Your own value in ${ENV_LABEL[env]}`} submitLabel="Save override"
      description={<>Used only when you run <span className="font-console-mono text-console-ink-2">aegislease run</span> or <span className="font-console-mono text-console-ink-2">export</span> with your own token. Teammates, CI and service tokens keep the shared value.</>}>
      <label className="block">Key
        <input list="override-keys" autoFocus={!initialKey} required value={key} onChange={(e) => setKey(toKey(e.target.value))} placeholder="DATABASE_URL" spellCheck={false} autoComplete="off"
          className={`mt-1.5 ${fieldClass} font-console-mono text-xs`} />
        <datalist id="override-keys">{sharedKeys.map((k) => <option key={k} value={k} />)}</datalist>
        {key && SECRET_KEY.test(key) && !sharedKeys.includes(key) && <span className="mt-1.5 block text-xs text-console-ink-3">There&apos;s no shared {key} here, so this adds a key only you get.</span>}
      </label>
      <label className="block">Value
        <textarea autoFocus={!!initialKey} required value={value} onChange={(e) => setValue(e.target.value)} rows={3} spellCheck={false} autoComplete="off" data-1p-ignore
          placeholder="postgres://localhost:5432/payments" className={`mt-1.5 ${areaClass}`} />
      </label>
    </FormModal>
  );
}
