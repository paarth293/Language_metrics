/**
 * Is this URL one that our own upload endpoint could have handed out?
 *
 * Onboarding stores document URLs that the client sends back after uploading,
 * and the admin later opens them. Trusting any string lets a teacher point a
 * verification document at an arbitrary site (a tracking or phishing page the
 * reviewer then clicks) or at a path on our own host that is not an upload.
 * A prefix check on "/uploads/" was not enough either: it let "/uploads/../x"
 * through, and it rejected every real upload once files moved to Supabase
 * Storage, because those are absolute https URLs.
 *
 * `POST /api/auth/upload` always stores into the `temp` folder under a random
 * name made of letters, digits, dots, dashes and underscores, so that is the
 * only shape accepted, for whichever provider is configured.
 */

const FILE_NAME = "[A-Za-z0-9._-]+";
const MAX_URL_LENGTH = 2048;

export interface StorageEnv {
  [name: string]: string | undefined;
  STORAGE_PROVIDER?: string;
  STORAGE_BUCKET?: string;
  STORAGE_PUBLIC_URL?: string;
  SUPABASE_URL?: string;
}

function parseHttps(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function isUploadedFileUrl(value: unknown, env: StorageEnv = process.env): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_URL_LENGTH) return false;

  // Private storage: the reference the upload endpoint returns when
  // STORAGE_PRIVATE_BUCKET is set (@repo/live-classes private-files).
  if (value.startsWith("private:")) return new RegExp(`^private:temp/${FILE_NAME}$`).test(value) && !value.includes("..");

  // Local provider. Nothing but the path: no query, no fragment, no traversal.
  if (new RegExp(`^/uploads/temp/${FILE_NAME}$`).test(value)) return !value.includes("..");

  const url = parseHttps(value);
  if (!url || url.search !== "" || url.hash !== "" || url.username !== "" || url.password !== "") return false;
  if (url.pathname.includes("..")) return false;

  const bucket = env.STORAGE_BUCKET || "lm-uploads";

  // Supabase Storage public URL: <project>/storage/v1/object/public/<bucket>/temp/<file>
  if (env.SUPABASE_URL) {
    const project = parseHttps(env.SUPABASE_URL);
    if (
      project &&
      url.origin === project.origin &&
      new RegExp(`^/storage/v1/object/public/${bucket.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/temp/${FILE_NAME}$`).test(url.pathname)
    ) {
      return true;
    }
  }

  // Any provider fronted by a configured public prefix (S3, CDN).
  if (env.STORAGE_PUBLIC_URL) {
    const base = parseHttps(env.STORAGE_PUBLIC_URL.replace(/\/+$/, ""));
    if (base && url.origin === base.origin) {
      const prefix = base.pathname.replace(/\/+$/, "");
      return new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/temp/${FILE_NAME}$`).test(url.pathname);
    }
  }

  return false;
}
