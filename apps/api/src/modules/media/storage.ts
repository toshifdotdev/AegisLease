import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { HttpError } from "../../utils/http-error";

/**
 * Workspace logos and profile pictures live in an S3 bucket (AWS S3, or any
 * S3-compatible store such as Cloudflare R2 or MinIO via AEGIS_S3_ENDPOINT).
 * Objects stay private: the API reads them back for signed-in members, so
 * the bucket never needs a public policy and nothing is served from it
 * directly.
 *
 * Credentials come from AEGIS_S3_ACCESS_KEY_ID / AEGIS_S3_SECRET_ACCESS_KEY
 * when set, otherwise from the AWS SDK's default chain (environment, shared
 * config, ECS/EKS task roles, instance profiles).
 *
 * Configuration is read on each call so tests and operators can change it
 * without restarting the process.
 */
export interface MediaStorageConfig {
  bucket: string;
  region: string;
  endpoint?: string;
  forcePathStyle: boolean;
  prefix: string;
  credentials?: { accessKeyId: string; secretAccessKey: string };
}

export function readMediaStorageConfig(env: NodeJS.ProcessEnv = process.env): MediaStorageConfig | null {
  const bucket = env.AEGIS_S3_BUCKET?.trim();
  if (!bucket) return null;
  const accessKeyId = env.AEGIS_S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.AEGIS_S3_SECRET_ACCESS_KEY?.trim();
  const prefix = (env.AEGIS_S3_PREFIX?.trim() ?? "").replace(/^\/+/, "");
  return {
    bucket,
    region: env.AEGIS_S3_REGION?.trim() || env.AWS_REGION?.trim() || "us-east-1",
    endpoint: env.AEGIS_S3_ENDPOINT?.trim() || undefined,
    forcePathStyle: env.AEGIS_S3_FORCE_PATH_STYLE === "1" || env.AEGIS_S3_FORCE_PATH_STYLE === "true",
    prefix: !prefix || prefix.endsWith("/") ? prefix : `${prefix}/`,
    credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
  };
}

let cached: { signature: string; client: S3Client } | null = null;

function clientFor(cfg: MediaStorageConfig): S3Client {
  const signature = JSON.stringify([cfg.region, cfg.endpoint, cfg.forcePathStyle, cfg.credentials?.accessKeyId, cfg.credentials?.secretAccessKey]);
  if (cached?.signature === signature) return cached.client;
  cached?.client.destroy();
  const client = new S3Client({
    region: cfg.region,
    endpoint: cfg.endpoint,
    forcePathStyle: cfg.forcePathStyle,
    credentials: cfg.credentials,
    // Only send checksums when S3 requires them: several S3-compatible stores
    // reject the newer default CRC headers.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 3,
  });
  cached = { signature, client };
  return client;
}

export function requireMediaStorage(): MediaStorageConfig {
  const cfg = readMediaStorageConfig();
  if (!cfg) {
    throw new HttpError(
      503,
      "Image uploads need file storage. Set AEGIS_S3_BUCKET (and credentials) on the API.",
      "MEDIA_STORAGE_NOT_CONFIGURED"
    );
  }
  return cfg;
}

function storageFailure(action: string, err: unknown): HttpError {
  const detail = err instanceof Error ? err.name : "unknown error";
  return new HttpError(502, `The image could not be ${action} (${detail}). Try again in a moment.`, "MEDIA_STORAGE_FAILED");
}

/** Objects are write-once: every upload gets a new key, so old URLs stay cacheable. */
export const mediaKey = (cfg: MediaStorageConfig, kind: "workspace-logos" | "user-avatars", ownerId: string, id: string) =>
  `${cfg.prefix}${kind}/${ownerId}/${id}.webp`;

/** Changes with every upload, so clients can cache an image URL forever. */
export const mediaVersion = (key: string | null, updatedAt: Date | null) =>
  key && updatedAt ? String(updatedAt.getTime()) : null;

export async function putMediaObject(cfg: MediaStorageConfig, key: string, body: Buffer, contentType: string): Promise<void> {
  try {
    await clientFor(cfg).send(new PutObjectCommand({
      Bucket: cfg.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      ContentLength: body.length,
      CacheControl: "private, max-age=31536000, immutable",
    }));
  } catch (err) {
    throw storageFailure("saved", err);
  }
}

export async function getMediaObject(cfg: MediaStorageConfig, key: string): Promise<Buffer> {
  try {
    const out = await clientFor(cfg).send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key }));
    if (!out.Body) throw new Error("EmptyBody");
    return Buffer.from(await out.Body.transformToByteArray());
  } catch (err) {
    if (err instanceof Error && (err.name === "NoSuchKey" || err.name === "NotFound")) {
      throw new HttpError(404, "The image is missing from storage.", "NOT_FOUND");
    }
    throw storageFailure("loaded", err);
  }
}

/** Best effort: an orphaned object is harmless, so a failure is only reported to the caller. */
export async function deleteMediaObject(cfg: MediaStorageConfig, key: string): Promise<boolean> {
  try {
    await clientFor(cfg).send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key }));
    return true;
  } catch {
    return false;
  }
}
