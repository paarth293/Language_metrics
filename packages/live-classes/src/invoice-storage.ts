/**
 * Private storage for generated invoice PDFs.
 *
 * Intentionally separate from apps/student-web and teacher-web's public
 * upload helpers (`storage.ts`). Never sets public-read ACLs and never
 * generates public URLs. Access is exclusively through short-lived signed URLs
 * or authenticated server-side downloads.
 */
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createClient } from "@supabase/supabase-js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export type InvoiceStorageProvider = "s3" | "supabase" | "local";

const STORAGE_TIMEOUT_MS = 10_000;
const DEFAULT_SIGNED_URL_TTL_SECONDS = 120;
const LOCAL_ROOT = path.resolve(process.cwd(), ".data", "invoices");

function resolveProvider(): InvoiceStorageProvider {
  const raw = (process.env.INVOICE_STORAGE_PROVIDER || process.env.STORAGE_PROVIDER || "local").trim().toLowerCase();
  if (raw === "s3" || raw === "supabase" || raw === "local") return raw;
  throw new Error(`Unsupported INVOICE_STORAGE_PROVIDER: ${raw}`);
}

function resolveBucket(): string {
  const bucket = process.env.INVOICE_STORAGE_BUCKET?.trim();
  if (!bucket) throw new Error("INVOICE_STORAGE_BUCKET is required for invoice storage");
  return bucket;
}

function ensureNotLocalInProd(provider: InvoiceStorageProvider): void {
  if (process.env.NODE_ENV === "production" && provider === "local") {
    throw new Error('INVOICE_STORAGE_PROVIDER cannot be "local" in production');
  }
}

function safeStorageKey(storagePath: string): string {
  const normalized = storagePath.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("..") || !normalized.endsWith(".pdf")) {
    throw new Error("Invalid invoice storage path");
  }
  return normalized;
}

/** S3 client from STORAGE_* credentials; shared with private-files.ts. */
export function createS3Client(): S3Client {
  const accessKeyId = process.env.STORAGE_ACCESS_KEY?.trim();
  const secretAccessKey = process.env.STORAGE_SECRET_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) {
    throw new Error("STORAGE_ACCESS_KEY and STORAGE_SECRET_KEY are required for S3 storage");
  }
  const region = process.env.STORAGE_REGION?.trim() || "ap-south-1";
  const endpoint = process.env.STORAGE_ENDPOINT?.trim() || undefined;
  return new S3Client({
    region,
    endpoint,
    forcePathStyle: Boolean(endpoint),
    credentials: { accessKeyId, secretAccessKey },
    maxAttempts: 1,
    requestHandler: { requestTimeout: STORAGE_TIMEOUT_MS },
  });
}

/** Supabase service-role client; shared with private-files.ts. */
export function createSupabaseAdminClient() {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_KEY?.trim();
  if (!url || !serviceKey) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_KEY are required for Supabase storage");
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const timeout = AbortSignal.timeout(STORAGE_TIMEOUT_MS);
        const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        return fetch(input, { ...init, signal });
      },
    },
  });
}

/** Validates PDF header bytes and uploads to the private invoice bucket. */
export async function uploadPrivateInvoicePdf(storagePath: string, pdfBytes: Buffer): Promise<string> {
  if (pdfBytes.length < 5 || pdfBytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new Error("Refusing to upload invalid PDF payload");
  }
  const key = safeStorageKey(storagePath);
  const provider = resolveProvider();
  ensureNotLocalInProd(provider);

  if (provider === "s3") {
    const bucket = resolveBucket();
    const s3 = createS3Client();
    await s3.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: pdfBytes,
      ContentType: "application/pdf",
      CacheControl: "private, no-store",
      // Explicitly omit ACL so the object stays private in the bucket.
    }));
    return key;
  }

  if (provider === "supabase") {
    const bucket = resolveBucket();
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase.storage.from(bucket).upload(key, pdfBytes, {
      contentType: "application/pdf",
      upsert: true,
      cacheControl: "0",
    });
    if (error) {
      throw new Error(`Supabase invoice upload failed: ${error.message}`);
    }
    return key;
  }

  const target = path.resolve(LOCAL_ROOT, key);
  if (!target.startsWith(LOCAL_ROOT + path.sep)) {
    throw new Error("Invalid local invoice storage path");
  }
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- target is confined under LOCAL_ROOT.
  await mkdir(path.dirname(target), { recursive: true });
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- target is confined under LOCAL_ROOT.
  await writeFile(target, pdfBytes);
  return key;
}

/** Downloads an invoice PDF buffer from the private bucket (used for streaming or email retries). */
export async function downloadPrivateInvoicePdf(storagePath: string): Promise<Buffer> {
  const key = safeStorageKey(storagePath);
  const provider = resolveProvider();
  ensureNotLocalInProd(provider);

  if (provider === "s3") {
    const bucket = resolveBucket();
    const s3 = createS3Client();
    const output = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!output.Body) throw new Error("Empty S3 response body for invoice PDF");
    const bytes = await output.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  if (provider === "supabase") {
    const bucket = resolveBucket();
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase.storage.from(bucket).download(key);
    if (error || !data) {
      throw new Error(`Supabase invoice download failed: ${error?.message ?? "missing file"}`);
    }
    return Buffer.from(await data.arrayBuffer());
  }

  const target = path.resolve(LOCAL_ROOT, key);
  if (!target.startsWith(LOCAL_ROOT + path.sep)) {
    throw new Error("Invalid local invoice storage path");
  }
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- target is confined under LOCAL_ROOT.
  return readFile(target);
}

/**
 * Generates a short-lived signed URL for S3/Supabase private storage, or `null`
 * in local dev mode (where the authenticated API route streams the buffer).
 */
export async function getSignedInvoiceDownloadUrl(
  storagePath: string,
  expiresInSeconds: number = DEFAULT_SIGNED_URL_TTL_SECONDS,
): Promise<string | null> {
  const ttl = Math.min(Math.max(Math.trunc(expiresInSeconds), 30), 300);
  const key = safeStorageKey(storagePath);
  const provider = resolveProvider();
  ensureNotLocalInProd(provider);

  if (provider === "s3") {
    const bucket = resolveBucket();
    const s3 = createS3Client();
    return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: ttl });
  }

  if (provider === "supabase") {
    const bucket = resolveBucket();
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(key, ttl);
    if (error || !data?.signedUrl) {
      throw new Error(`Supabase signed URL generation failed: ${error?.message ?? "no URL returned"}`);
    }
    return data.signedUrl;
  }

  return null;
}
