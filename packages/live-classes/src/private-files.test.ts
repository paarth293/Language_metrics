import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { s3Send, getSignedUrl, supaUpload, supaSign } = vi.hoisted(() => ({
  s3Send: vi.fn(),
  getSignedUrl: vi.fn(),
  supaUpload: vi.fn(),
  supaSign: vi.fn(),
}));

vi.mock("./invoice-storage", () => ({
  createS3Client: () => ({ send: s3Send }),
  createSupabaseAdminClient: () => ({
    storage: { from: (bucket: string) => ({ upload: (...a: unknown[]) => supaUpload(bucket, ...a), createSignedUrl: (...a: unknown[]) => supaSign(bucket, ...a) }) },
  }),
}));
vi.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl }));

import {
  isPrivateFileRef,
  privateFilesEnabled,
  resolveStoredFileUrl,
  resolveStoredFileUrls,
  signPrivateFileRef,
  uploadPrivateFile,
} from "./private-files";

const PDF = Buffer.from("%PDF-1.4 test");

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("STORAGE_PROVIDER", "s3");
  vi.stubEnv("STORAGE_PRIVATE_BUCKET", "lm-private");
});
afterEach(() => vi.unstubAllEnvs());

describe("privateFilesEnabled", () => {
  it("needs a cloud provider and a private bucket", () => {
    expect(privateFilesEnabled({ STORAGE_PROVIDER: "s3", STORAGE_PRIVATE_BUCKET: "b" })).toBe(true);
    expect(privateFilesEnabled({ STORAGE_PROVIDER: "supabase", STORAGE_PRIVATE_BUCKET: "b" })).toBe(true);
    expect(privateFilesEnabled({ STORAGE_PROVIDER: "s3" })).toBe(false);
    expect(privateFilesEnabled({ STORAGE_PROVIDER: "s3", STORAGE_PRIVATE_BUCKET: "  " })).toBe(false);
    expect(privateFilesEnabled({ STORAGE_PROVIDER: "local", STORAGE_PRIVATE_BUCKET: "b" })).toBe(false);
    expect(privateFilesEnabled({})).toBe(false);
  });
});

describe("isPrivateFileRef", () => {
  it.each(["private:temp/1700000000_abc.pdf", "private:chat/a/b-c_d.png"])("accepts %s", (ref) => {
    expect(isPrivateFileRef(ref)).toBe(true);
  });

  it.each([
    "temp/x.pdf",
    "https://example.com/x.pdf",
    "private:",
    "private:x.pdf",
    "private:temp/../secret.pdf",
    "private:temp/./x.pdf",
    "private:/temp/x.pdf",
    "private:temp/x y.pdf",
    "private:Temp/x.pdf",
    `private:temp/${"a".repeat(600)}`,
    null,
    42,
  ])("rejects %s", (value) => {
    expect(isPrivateFileRef(value)).toBe(false);
  });
});

describe("uploadPrivateFile", () => {
  it("uploads to the private S3 bucket with no ACL and returns a reference", async () => {
    const ref = await uploadPrivateFile("temp/1_a.pdf", PDF, "application/pdf");

    expect(ref).toBe("private:temp/1_a.pdf");
    const command = s3Send.mock.calls[0]![0];
    expect(command.input).toMatchObject({ Bucket: "lm-private", Key: "temp/1_a.pdf", ContentType: "application/pdf" });
    expect(command.input.ACL).toBeUndefined();
  });

  it("uploads to the private Supabase bucket", async () => {
    vi.stubEnv("STORAGE_PROVIDER", "supabase");
    supaUpload.mockResolvedValue({ error: null });

    expect(await uploadPrivateFile("chat/1_a.png", PDF, "image/png")).toBe("private:chat/1_a.png");
    expect(supaUpload).toHaveBeenCalledWith("lm-private", "chat/1_a.png", PDF, expect.objectContaining({ upsert: false }));
  });

  it("surfaces a Supabase upload error", async () => {
    vi.stubEnv("STORAGE_PROVIDER", "supabase");
    supaUpload.mockResolvedValue({ error: { message: "bucket missing" } });

    await expect(uploadPrivateFile("chat/1_a.png", PDF, "image/png")).rejects.toThrow("bucket missing");
  });

  it("refuses an unsafe key and an unconfigured bucket", async () => {
    await expect(uploadPrivateFile("temp/../x.pdf", PDF, "application/pdf")).rejects.toThrow("Invalid private file key");
    vi.stubEnv("STORAGE_PRIVATE_BUCKET", "");
    await expect(uploadPrivateFile("temp/x.pdf", PDF, "application/pdf")).rejects.toThrow("not configured");
    expect(s3Send).not.toHaveBeenCalled();
  });
});

describe("signPrivateFileRef", () => {
  it("signs the S3 object in the private bucket, with the TTL clamped to 30 s – 1 h", async () => {
    getSignedUrl.mockResolvedValue("https://signed.example/x");

    expect(await signPrivateFileRef("private:temp/1_a.pdf", 99999)).toBe("https://signed.example/x");
    const [, command, options] = getSignedUrl.mock.calls[0]!;
    expect(command.input).toEqual({ Bucket: "lm-private", Key: "temp/1_a.pdf" });
    expect(options).toEqual({ expiresIn: 3600 });

    await signPrivateFileRef("private:temp/1_a.pdf", 1);
    expect(getSignedUrl.mock.calls[1]![2]).toEqual({ expiresIn: 30 });
  });

  it("signs with Supabase", async () => {
    vi.stubEnv("STORAGE_PROVIDER", "supabase");
    supaSign.mockResolvedValue({ data: { signedUrl: "https://supa.example/s" }, error: null });

    expect(await signPrivateFileRef("private:temp/1_a.pdf")).toBe("https://supa.example/s");
    expect(supaSign).toHaveBeenCalledWith("lm-private", "temp/1_a.pdf", 600);
  });

  it("refuses something that is not a private reference", async () => {
    await expect(signPrivateFileRef("https://evil.example/x")).rejects.toThrow("Not a private file reference");
  });
});

describe("resolveStoredFileUrl", () => {
  it("passes a legacy public URL through unchanged and maps empty to null", async () => {
    expect(await resolveStoredFileUrl("https://cdn.example/temp/x.pdf")).toBe("https://cdn.example/temp/x.pdf");
    expect(await resolveStoredFileUrl("/uploads/temp/x.pdf")).toBe("/uploads/temp/x.pdf");
    expect(await resolveStoredFileUrl(null)).toBeNull();
    expect(await resolveStoredFileUrl("")).toBeNull();
    expect(getSignedUrl).not.toHaveBeenCalled();
  });

  it("signs a private reference", async () => {
    getSignedUrl.mockResolvedValue("https://signed.example/x");
    expect(await resolveStoredFileUrl("private:temp/1_a.pdf")).toBe("https://signed.example/x");
  });

  it("never leaks the raw reference: a signing failure yields null and is reported", async () => {
    getSignedUrl.mockRejectedValue(new Error("no creds"));
    const onError = vi.fn();

    expect(await resolveStoredFileUrl("private:temp/1_a.pdf", undefined, onError)).toBeNull();
    expect(onError).toHaveBeenCalledWith(expect.any(Error));
  });

  it("resolves a field across rows without touching the others", async () => {
    getSignedUrl.mockResolvedValue("https://signed.example/x");
    const rows = [
      { id: "1", attachmentUrl: "private:chat/1_a.png" },
      { id: "2", attachmentUrl: null },
      { id: "3", attachmentUrl: "https://old.example/y.png" },
    ];

    expect(await resolveStoredFileUrls(rows, "attachmentUrl")).toEqual([
      { id: "1", attachmentUrl: "https://signed.example/x" },
      { id: "2", attachmentUrl: null },
      { id: "3", attachmentUrl: "https://old.example/y.png" },
    ]);
    expect(rows[0]!.attachmentUrl).toBe("private:chat/1_a.png");
  });
});
