"use client";

import { useRef, useState } from "react";
import { Button } from "@heroui/react";
import { ImageUp, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useConsole } from "./console-context";
import { FormModal } from "./form-modal";
import { IMAGE_ACCEPT, ImageCropDialog, MAX_PICK_BYTES } from "./image-crop-dialog";

/**
 * One settings row for an uploaded image (workspace logo, profile picture):
 * preview, Upload or Replace (which opens the crop editor), and Remove.
 */
export function ImageField({ preview, label, hint, unavailable, canEdit, hasImage, shape, path, noun, onChanged }: {
  preview: React.ReactNode; label: string; hint: string;
  /** Shown instead of the hint when uploads aren't possible on this server. */
  unavailable?: string;
  canEdit: boolean; hasImage: boolean; shape: "rounded" | "round";
  /** API path that takes PUT (image body) and DELETE. */
  path: string;
  /** "logo" or "profile picture", for messages. */
  noun: string;
  onChanged: () => Promise<void>;
}) {
  const { notify } = useConsole();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const Noun = noun.charAt(0).toUpperCase() + noun.slice(1);

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!IMAGE_ACCEPT.split(",").includes(f.type)) { notify("err", "Pick a PNG, JPG, WebP or SVG image."); return; }
    if (f.size > MAX_PICK_BYTES) { notify("err", "Pick an image under 10 MB."); return; }
    setFile(f);
  };

  const save = async (png: Blob) => {
    setBusy("save");
    try {
      await apiFetch(path, { method: "PUT", headers: { "Content-Type": "image/png" }, body: png });
      await onChanged();
      setFile(null);
      notify("ok", `${Noun} updated`);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("remove");
    try {
      await apiFetch(path, { method: "DELETE" });
      await onChanged();
      setRemoveOpen(false);
      notify("ok", `${Noun} removed`);
    } catch (err) {
      notify("err", (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4">
      {preview}
      <div className="min-w-0 flex-1 basis-64">
        <div className="text-console-ink">{label}</div>
        <p className="mt-0.5 text-xs text-console-ink-3">{unavailable ?? hint}</p>
      </div>
      {canEdit && !unavailable && (
        <div className="flex items-center gap-2">
          <input ref={fileRef} type="file" accept={IMAGE_ACCEPT} className="sr-only" tabIndex={-1} aria-label={`${Noun} file`}
            onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
          <Button size="sm" variant="secondary" isDisabled={busy !== null} onPress={() => fileRef.current?.click()}>
            <ImageUp className="h-3.5 w-3.5" aria-hidden />{hasImage ? "Replace" : "Upload"}
          </Button>
          {hasImage && (
            <Button size="sm" variant="ghost" isDisabled={busy !== null} onPress={() => setRemoveOpen(true)} aria-label={`Remove ${noun}`}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden />Remove
            </Button>
          )}
        </div>
      )}
      <ImageCropDialog file={file} shape={shape} busy={busy === "save"} onClose={() => busy === null && setFile(null)} onSave={(png) => void save(png)}
        title={hasImage ? `Replace the ${noun}` : `Upload a ${noun}`}
        description="Position the image, then save. The server re-checks and re-encodes every upload." />
      <FormModal open={removeOpen} onClose={() => setRemoveOpen(false)} onSubmit={() => void remove()} busy={busy === "remove"} busyLabel="Removing…" danger
        title={`Remove the ${noun}?`} submitLabel="Remove" description="Initials are shown instead." />
    </div>
  );
}
