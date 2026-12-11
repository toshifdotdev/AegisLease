import crypto from "node:crypto";
import { prisma } from "../../config/prisma";
import { HttpError } from "../../utils/http-error";
import { log } from "../../utils/logger";
import type { AuthenticatedPrincipal } from "../auth/auth.middleware";
import { MAX_UPLOAD_BYTES, sanitizeImage } from "./images";
import {
  deleteMediaObject,
  getMediaObject,
  mediaKey,
  mediaVersion,
  putMediaObject,
  readMediaStorageConfig,
  requireMediaStorage,
} from "./storage";

export const avatarVersionOf = (user: { avatarKey: string | null; avatarUpdatedAt: Date | null }) =>
  mediaVersion(user.avatarKey, user.avatarUpdatedAt);

function requireSignedInPerson(principal: AuthenticatedPrincipal) {
  if (principal.authType !== "JWT") {
    throw new HttpError(403, "Only a signed-in person can change their profile picture.", "FORBIDDEN");
  }
}

async function replaceAvatar(userId: string, bytes: Buffer, contentType: string, source: string) {
  const cfg = requireMediaStorage();
  const previous = await prisma.user.findUnique({ where: { id: userId }, select: { avatarKey: true } });
  const key = mediaKey(cfg, "user-avatars", userId, crypto.randomUUID());
  await putMediaObject(cfg, key, bytes, contentType);
  const updated = await prisma.user.update({
    where: { id: userId },
    data: { avatarKey: key, avatarUpdatedAt: new Date(), avatarSource: source },
    select: { avatarKey: true, avatarUpdatedAt: true },
  });
  if (previous?.avatarKey && !(await deleteMediaObject(cfg, previous.avatarKey))) {
    log("warn", "previous profile picture could not be deleted", { userId, key: previous.avatarKey });
  }
  return { avatarVersion: avatarVersionOf(updated) };
}

export async function uploadMyAvatar(principal: AuthenticatedPrincipal, body: unknown, contentType: string | undefined) {
  requireSignedInPerson(principal);
  requireMediaStorage();
  const image = await sanitizeImage(body, contentType);
  return replaceAvatar(principal.userId, image.bytes, image.contentType, "upload");
}

/** Removing also stops future sign-ins from copying the provider's picture back. */
export async function removeMyAvatar(principal: AuthenticatedPrincipal) {
  requireSignedInPerson(principal);
  const user = await prisma.user.findUnique({ where: { id: principal.userId }, select: { avatarKey: true } });
  await prisma.user.update({
    where: { id: principal.userId },
    data: { avatarKey: null, avatarUpdatedAt: null, avatarSource: "removed" },
  });
  const cfg = readMediaStorageConfig();
  if (user?.avatarKey && cfg && !(await deleteMediaObject(cfg, user.avatarKey))) {
    log("warn", "removed profile picture could not be deleted from storage", { userId: principal.userId, key: user.avatarKey });
  }
  return { avatarVersion: null };
}

/**
 * Your own picture, or that of someone in a workspace you belong to. Anyone
 * else gets the same 404 as a person without a picture, so the endpoint can't
 * be used to discover accounts.
 */
export async function readUserAvatar(principal: AuthenticatedPrincipal, userId: string) {
  const notFound = new HttpError(404, "No profile picture.", "NOT_FOUND");
  if (userId !== principal.userId) {
    const shared = await prisma.orgMember.findFirst({
      where: {
        userId,
        ...(principal.scopedOrgId ? { organizationId: principal.scopedOrgId } : {}),
        organization: { members: { some: { userId: principal.userId } } },
      },
      select: { id: true },
    });
    if (!shared) throw notFound;
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { avatarKey: true, avatarUpdatedAt: true } });
  if (!user?.avatarKey) throw notFound;
  const bytes = await getMediaObject(requireMediaStorage(), user.avatarKey);
  return { bytes, contentType: "image/webp", version: avatarVersionOf(user) };
}

// ── Pictures from Google and GitHub sign-in ─────────────────────────────────

/**
 * Only these hosts are fetched, over HTTPS, without following redirects. The
 * URL comes from the provider's own userinfo response, but pinning the hosts
 * means a surprising value can never make the API call anything else (SSRF).
 */
const PROVIDER_PICTURE_HOSTS: Record<"google" | "github", (host: string) => boolean> = {
  google: (h) => /^lh[3-6]\.googleusercontent\.com$/.test(h),
  github: (h) => h === "avatars.githubusercontent.com",
};

function providerPictureUrl(provider: "google" | "github", raw: string): URL | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port || !PROVIDER_PICTURE_HOSTS[provider](url.hostname)) return null;
  // Ask for a 256 px version instead of the default thumbnail.
  if (provider === "google") url.pathname = url.pathname.replace(/=s\d+(-c)?$/, "") + "=s256-c";
  else url.searchParams.set("s", "256");
  return url;
}

async function readCapped(res: Response, cap: number): Promise<Buffer> {
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > cap) throw new Error("picture too large");
  if (!res.body) throw new Error("empty picture");
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel();
      throw new Error("picture too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * Copies the provider's profile picture into our own storage after a social
 * sign-in, so the console never loads images from Google or GitHub (which
 * would tell them every time someone opens it). Runs in the background and
 * never fails the sign-in. Skipped when storage isn't configured, when the
 * person uploaded or removed their own picture, or when the URL hasn't changed.
 */
export async function syncProviderAvatar(
  userId: string,
  provider: "google" | "github" | "microsoft",
  source: { pictureUrl?: string | null; accessToken?: string }
): Promise<void> {
  if (!readMediaStorageConfig()) return;
  // Microsoft has no public picture URL: the photo comes from Graph with the
  // sign-in's own token (User.Read scope), at a fixed address.
  const url = provider === "microsoft"
    ? (source.accessToken ? new URL("https://graph.microsoft.com/v1.0/me/photos/240x240/$value") : null)
    : source.pictureUrl ? providerPictureUrl(provider, source.pictureUrl) : null;
  if (!url) return;

  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { avatarKey: true, avatarSource: true } });
    if (!user || user.avatarSource === "upload" || user.avatarSource === "removed") return;
    if (provider !== "microsoft" && user.avatarKey && user.avatarSource === url.toString()) return;

    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
      headers: {
        Accept: "image/webp,image/png,image/jpeg",
        ...(provider === "microsoft" ? { Authorization: `Bearer ${source.accessToken}` } : {}),
      },
    });
    if (res.status === 404) return; // no photo set
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = await readCapped(res, MAX_UPLOAD_BYTES);
    // Graph has no stable URL per photo, so its bytes identify it instead.
    const sourceId = provider === "microsoft" ? `microsoft:${crypto.createHash("sha256").update(bytes).digest("hex")}` : url.toString();
    if (user.avatarKey && user.avatarSource === sourceId) return;
    const image = await sanitizeImage(bytes, res.headers.get("content-type") ?? undefined);
    await replaceAvatar(userId, image.bytes, image.contentType, sourceId);
  } catch (err) {
    log("warn", "provider profile picture could not be copied", { userId, provider, error: err instanceof Error ? err.message : String(err) });
  }
}
