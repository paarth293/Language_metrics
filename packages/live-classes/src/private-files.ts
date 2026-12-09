/**
 * Private storage for user files that must never be publicly reachable:
 * teacher verification documents (government ID, certificates) and chat
 * attachments.
 *
 * These used to be uploaded with a public-read ACL (S3) or served from a
 * public URL (Supabase), so anyone holding a link could open a teacher's ID.
 * Now, when STORAGE_PRIVATE_BUCKET is set, they go to that bucket with no
 * ACL, and the database stores a reference ("private:<key>") rather than a
 * URL. A reference is turned into a short-lived signed URL only at read time,
 * by a route that has already checked who is asking.
 *
 * Rows written before this change hold public URLs; `resolveStoredFileUrl`
 * passes those through unchanged, so old data keeps working until the files
 * are moved (docs/runbook.md, "Private file storage").
 *
 * Without STORAGE_PRIVATE_BUCKET (local development, or a deployment that has
 * not created the bucket yet) uploads fall back to the existing public path,
 * so turning this on is a configuration change, not a code deploy.
 */
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createS3Client, createSupabaseAdminClient } from "./invoice-storage";

export const PRIVATE_FILE_PREFIX = "private:";

/** Default lifetime of a signed URL: long enough to open the file, short enough to be useless if shared. */
export const PRIVATE_FILE_URL_TTL_SECONDS = 600;

/** folder/…/name, made only of safe characters, no traversal. */
const KEY = /^[a-z0-9-]+(?:\/[A-Za-z0-9._-]+)+$/;

type Env = Record<string, string | undefined>;

function provider(env: Env): string {
  return (env.STORAGE_PROVIDER ?? "local").trim().toLowerCase();
}

function privateBucket(env: Env): string {
  return env.STORAGE_PRIVATE_BUCKET?.trim() ?? "";
}

/** Private uploads are on when a cloud provider and a private bucket are both configured. */
export function privateFilesEnabled(env: Env = process.env): boolean {
  const p = provider(env);
  return (p === "s3" || p === "supabase") && privateBucket(env) !== "";
}

export function isPrivateFileRef(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(PRIVATE_FILE_PREFIX) && isSafeKey(value.slice(PRIVATE_FILE_PREFIX.length));
}

function isSafeKey(key: string): boolean {
  return key.length <= 512 && KEY.test(key) && !key.split("/").some((part) => part === "." || part === "..");
}

/** Upload bytes (already type- and size-checked by the caller) privately; returns the reference to store. */
export async function uploadPrivateFile(key: string, bytes: Buffer, contentType: string): Promise<string> {
  if (!isSafeKey(key)) throw new Error("Invalid private file key");
  if (!privateFilesEnabled()) throw new Error("Private file storage is not configured (STORAGE_PRIVATE_BUCKET)");
  const bucket = privateBucket(process.env);

  if (provider(process.env) === "s3") {
    await createS3Client().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: bytes,
        ContentType: contentType,
        CacheControl: "private, no-store",
        // No ACL: the object inherits the bucket's private default.
      })
    );
  } else {
    const { error } = await createSupabaseAdminClient()
      .storage.from(bucket)
      .upload(key, bytes, { contentType, upsert: false, cacheControl: "0" });
    if (error) throw new Error(`Supabase private upload failed: ${error.message}`);
  }

  return `${PRIVATE_FILE_PREFIX}${key}`;
}

/** A short-lived URL for a private reference. Throws for anything that is not one. */
export async function signPrivateFileRef(ref: string, ttlSeconds = PRIVATE_FILE_URL_TTL_SECONDS): Promise<string> {
  if (!isPrivateFileRef(ref)) throw new Error("Not a private file reference");
  if (!privateFilesEnabled()) throw new Error("Private file storage is not configured (STORAGE_PRIVATE_BUCKET)");
  const key = ref.slice(PRIVATE_FILE_PREFIX.length);
  const bucket = privateBucket(process.env);
  const ttl = Math.min(Math.max(Math.trunc(ttlSeconds), 30), 3600);

  if (provider(process.env) === "s3") {
    return getSignedUrl(createS3Client(), new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: ttl });
  }
  const { data, error } = await createSupabaseAdminClient().storage.from(bucket).createSignedUrl(key, ttl);
  if (error || !data?.signedUrl) throw new Error(`Supabase signed URL failed: ${error?.message ?? "no URL returned"}`);
  return data.signedUrl;
}

/**
 * What a reader should be given for a stored file value: a signed URL for a
 * private reference, the value itself for a legacy public URL, or null when
 * there is nothing (or the signature could not be made: the page still
 * renders, the file link is just missing, and the failure is reported).
 */
export async function resolveStoredFileUrl(
  stored: string | null | undefined,
  ttlSeconds = PRIVATE_FILE_URL_TTL_SECONDS,
  onError: (error: unknown) => void = () => {}
): Promise<string | null> {
  if (!stored) return null;
  if (!stored.startsWith(PRIVATE_FILE_PREFIX)) return stored;
  try {
    return await signPrivateFileRef(stored, ttlSeconds);
  } catch (error) {
    onError(error);
    return null;
  }
}

/** Resolve one field on every row, in parallel; rows are returned as new objects. */
export async function resolveStoredFileUrls<T, K extends keyof T>(
  rows: T[],
  field: K,
  onError?: (error: unknown) => void
): Promise<T[]> {
  return Promise.all(
    rows.map(async (row) => ({
      ...row,
      [field]: await resolveStoredFileUrl(row[field] as unknown as string | null, undefined, onError),
    }))
  );
}
