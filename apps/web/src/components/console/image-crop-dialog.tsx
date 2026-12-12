"use client";

import { useCallback, useEffect, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { Button } from "@heroui/react";
import { RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { FormModal } from "./form-modal";

const OUTPUT = 512;
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml";
export const MAX_PICK_BYTES = 10 * 1024 * 1024;

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("That file couldn't be read as an image."));
    img.src = src;
  });

const canvasOf = (w: number, h: number) => {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("This browser can't edit images.");
  ctx.imageSmoothingQuality = "high";
  return [c, ctx] as const;
};

const toPng = (c: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("The image could not be saved."))), "image/png"));

/**
 * Prepares a picked file for the cropper. Raster images are used as they are;
 * SVGs are drawn onto a 1024 px canvas first, since many have no intrinsic
 * size and the server only accepts raster images anyway.
 */
async function sourceFor(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const w = img.naturalWidth || 1024;
    const h = img.naturalHeight || 1024;
    const long = Math.max(w, h);
    // The cropper never enlarges an image, so tiny icons are scaled up to fill
    // it; very large photos are scaled down so rotating stays light.
    const target = file.type === "image/svg+xml" ? 1024 : long < OUTPUT ? OUTPUT : long > 4096 ? 4096 : null;
    if (target === null) return url;
    const scale = target / long;
    const [c, ctx] = canvasOf(w * scale, h * scale);
    ctx.imageSmoothingEnabled = long * 4 > target; // keep pixel art crisp when scaling it up a lot
    ctx.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    return URL.createObjectURL(await toPng(c));
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

/** Draws the chosen square (after rotation) at 512 × 512. Areas outside the image stay transparent. */
async function renderCrop(src: string, area: Area, rotation: number): Promise<Blob> {
  const img = await loadImage(src);
  const rad = (rotation * Math.PI) / 180;
  const bw = Math.abs(Math.cos(rad)) * img.width + Math.abs(Math.sin(rad)) * img.height;
  const bh = Math.abs(Math.sin(rad)) * img.width + Math.abs(Math.cos(rad)) * img.height;
  const [rotated, rctx] = canvasOf(bw, bh);
  rctx.translate(rotated.width / 2, rotated.height / 2);
  rctx.rotate(rad);
  rctx.drawImage(img, -img.width / 2, -img.height / 2);
  const [out, octx] = canvasOf(OUTPUT, OUTPUT);
  octx.drawImage(rotated, area.x, area.y, area.width, area.height, 0, 0, OUTPUT, OUTPUT);
  return toPng(out);
}

/**
 * Crop, zoom and rotate a picked image before it's uploaded. Logos may zoom
 * out past the edges (a wide wordmark then sits on a transparent square);
 * profile pictures fill the circle.
 */
export function ImageCropDialog({ file, shape, title, description, busy, onClose, onSave }: {
  file: File | null; shape: "rounded" | "round"; title: string; description: string; busy: boolean;
  onClose: () => void; onSave: (png: Blob) => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [area, setArea] = useState<Area | null>(null);
  const [rendering, setRendering] = useState(false);
  const minZoom = shape === "rounded" ? 0.4 : 1;

  useEffect(() => {
    if (!file) return;
    let url: string | null = null;
    let live = true;
    setSrc(null); setError(null); setCrop({ x: 0, y: 0 }); setZoom(1); setRotation(0); setArea(null);
    sourceFor(file).then((u) => { url = u; if (live) setSrc(u); else URL.revokeObjectURL(u); }, (e: Error) => live && setError(e.message));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [file]);

  const onCropComplete = useCallback((_: Area, pixels: Area) => setArea(pixels), []);

  const save = async () => {
    if (!src || !area) return;
    setRendering(true);
    try {
      onSave(await renderCrop(src, area, rotation));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRendering(false);
    }
  };

  const zoomBy = (d: number) => setZoom((z) => Math.min(3, Math.max(minZoom, Math.round((z + d) * 100) / 100)));

  return (
    <FormModal open={file !== null} onClose={onClose} onSubmit={() => void save()} busy={busy || rendering} busyLabel="Saving…"
      disabled={!area || Boolean(error)} title={title} description={description} submitLabel="Save" size="md">
      <div className="relative h-72 overflow-hidden rounded-xl border border-console-line bg-[repeating-conic-gradient(#15171c_0%_25%,#101115_0%_50%)] bg-[length:16px_16px]">
        {error ? (
          <p role="alert" className="grid h-full place-items-center px-6 text-center text-console-ink-2">{error}</p>
        ) : src ? (
          <Cropper
            image={src}
            crop={crop}
            zoom={zoom}
            rotation={rotation}
            aspect={1}
            minZoom={minZoom}
            maxZoom={3}
            cropShape={shape === "round" ? "round" : "rect"}
            restrictPosition={shape === "round"}
            showGrid={false}
            objectFit="contain"
            onCropChange={setCrop}
            onZoomChange={setZoom}
            onRotationChange={setRotation}
            onCropComplete={onCropComplete}
            classes={{ cropAreaClassName: shape === "rounded" ? "!rounded-[22%] !border-white/70 !shadow-[0_0_0_9999px_rgba(6,7,9,0.72)]" : "!border-white/70 !shadow-[0_0_0_9999px_rgba(6,7,9,0.72)]" }}
          />
        ) : (
          <div className="grid h-full place-items-center" role="status" aria-label="Loading image">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/15 border-t-[var(--al-accent)]" aria-hidden />
          </div>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button isIconOnly size="sm" variant="ghost" aria-label="Zoom out" onPress={() => zoomBy(-0.1)} className="h-8 w-8 min-w-8"><ZoomOut className="h-4 w-4" /></Button>
        <input type="range" aria-label="Zoom" min={minZoom} max={3} step={0.01} value={zoom} onChange={(e) => setZoom(Number(e.target.value))}
          className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-white/10 accent-[var(--al-accent)]" />
        <Button isIconOnly size="sm" variant="ghost" aria-label="Zoom in" onPress={() => zoomBy(0.1)} className="h-8 w-8 min-w-8"><ZoomIn className="h-4 w-4" /></Button>
        <span className="mx-1 h-4 w-px bg-console-line-strong" aria-hidden />
        <Button isIconOnly size="sm" variant="ghost" aria-label="Rotate left" onPress={() => setRotation((r) => (r + 270) % 360)} className="h-8 w-8 min-w-8"><RotateCcw className="h-4 w-4" /></Button>
        <Button isIconOnly size="sm" variant="ghost" aria-label="Rotate right" onPress={() => setRotation((r) => (r + 90) % 360)} className="h-8 w-8 min-w-8"><RotateCw className="h-4 w-4" /></Button>
      </div>
      <p className="text-xs text-console-ink-3">Drag to move{shape === "rounded" ? ", zoom out to fit a wide logo" : ""}. Saved at 512 × 512.</p>
    </FormModal>
  );
}
