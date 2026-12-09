import { describe, expect, it } from "vitest";
import { isUploadedFileUrl, type StorageEnv } from "./uploaded-file-url";

const supabase: StorageEnv = {
  STORAGE_PROVIDER: "supabase",
  STORAGE_BUCKET: "lm-uploads",
  SUPABASE_URL: "https://abcdefgh.supabase.co",
};
const file = "1796648076930_9c0c5f0e-2f4a-4c53-9b7a-0d6b1a2c3d4e.pdf";
const supabaseUrl = `https://abcdefgh.supabase.co/storage/v1/object/public/lm-uploads/temp/${file}`;

describe("isUploadedFileUrl", () => {
  it("accepts a private-storage reference to a registration upload", () => {
    expect(isUploadedFileUrl(`private:temp/${file}`, {})).toBe(true);
  });

  it.each([
    "private:chat-attachments/x.pdf",
    "private:temp/../x.pdf",
    "private:temp/a/b.pdf",
    "private:temp/",
    `private:temp/${file}?x=1`,
  ])("rejects a private reference outside the registration folder or malformed: %s", (value) => {
    expect(isUploadedFileUrl(value, {})).toBe(false);
  });

  it("accepts a local upload", () => {
    expect(isUploadedFileUrl(`/uploads/temp/${file}`, {})).toBe(true);
  });

  it("accepts the public URL of our Supabase bucket, which the old /uploads/ prefix check rejected", () => {
    expect(isUploadedFileUrl(supabaseUrl, supabase)).toBe(true);
  });

  it("accepts a URL under the configured public prefix", () => {
    const env: StorageEnv = { STORAGE_PUBLIC_URL: "https://cdn.example.com/media/" };
    expect(isUploadedFileUrl(`https://cdn.example.com/media/temp/${file}`, env)).toBe(true);
    expect(isUploadedFileUrl(`https://cdn.example.com/other/temp/${file}`, env)).toBe(false);
  });

  it.each([
    ["an arbitrary external site", `https://evil.example.com/storage/v1/object/public/lm-uploads/temp/${file}`],
    ["another Supabase project", `https://zzzzzzzz.supabase.co/storage/v1/object/public/lm-uploads/temp/${file}`],
    ["another bucket in our project", `https://abcdefgh.supabase.co/storage/v1/object/public/invoices-private/temp/${file}`],
    ["a different folder", `https://abcdefgh.supabase.co/storage/v1/object/public/lm-uploads/avatars/${file}`],
    ["a path that is not an object URL", "https://abcdefgh.supabase.co/rest/v1/User"],
    ["a query string", `${supabaseUrl}?token=abc`],
    ["a fragment", `${supabaseUrl}#x`],
    ["embedded credentials", `https://user:pw@abcdefgh.supabase.co/storage/v1/object/public/lm-uploads/temp/${file}`],
    ["plain http", supabaseUrl.replace("https:", "http:")],
    ["a javascript: URL", "javascript:alert(1)"],
    ["a protocol-relative URL", `//evil.example.com/uploads/temp/${file}`],
    ["traversal out of uploads", "/uploads/temp/../../etc/passwd"],
    ["traversal inside the name", "/uploads/temp/..%2f..%2fx"],
    ["a nested path", `/uploads/temp/sub/${file}`],
    ["a local path outside uploads", `/api/auth/me`],
    ["the bare prefix the old check accepted", "/uploads/"],
    ["another folder under uploads", `/uploads/avatars/${file}`],
    ["the empty string", ""],
  ])("rejects %s", (_name, value) => {
    expect(isUploadedFileUrl(value, supabase)).toBe(false);
  });

  it.each([undefined, null, 42, {}, [], true])("rejects the non-string %s", (value) => {
    expect(isUploadedFileUrl(value, supabase)).toBe(false);
  });

  it("rejects an absurdly long URL", () => {
    expect(isUploadedFileUrl(`/uploads/temp/${"a".repeat(3000)}`, {})).toBe(false);
  });

  it("does not accept a Supabase URL when no Supabase project is configured", () => {
    expect(isUploadedFileUrl(supabaseUrl, {})).toBe(false);
  });
});
