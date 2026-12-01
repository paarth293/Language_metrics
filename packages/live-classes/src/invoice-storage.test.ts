import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rm } from "node:fs/promises";
import path from "node:path";

const mocks = vi.hoisted(() => ({
  s3Send: vi.fn(),
  getSignedUrl: vi.fn(),
  supabaseUpload: vi.fn(),
  supabaseDownload: vi.fn(),
  supabaseCreateSignedUrl: vi.fn(),
}));

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    send = mocks.s3Send;
  },
  PutObjectCommand: class {
    constructor(public input: unknown) {}
  },
  GetObjectCommand: class {
    constructor(public input: unknown) {}
  },
}));

vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: mocks.getSignedUrl,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    storage: {
      from: () => ({
        upload: mocks.supabaseUpload,
        download: mocks.supabaseDownload,
        createSignedUrl: mocks.supabaseCreateSignedUrl,
      }),
    },
  }),
}));

import {
  downloadPrivateInvoicePdf,
  getSignedInvoiceDownloadUrl,
  uploadPrivateInvoicePdf,
} from "./invoice-storage";

const samplePdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF");
const testLocalDir = path.resolve(process.cwd(), ".data", "invoices", "2026-27");

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(testLocalDir, { recursive: true, force: true }).catch(() => {});
});

describe("private invoice storage", () => {
  it("refuses non-PDF payloads and path traversal", async () => {
    vi.stubEnv("INVOICE_STORAGE_PROVIDER", "local");
    vi.stubEnv("INVOICE_STORAGE_BUCKET", "private-invoices");

    await expect(
      uploadPrivateInvoicePdf("2026-27/bad.pdf", Buffer.from("<html>not pdf</html>")),
    ).rejects.toThrow("invalid PDF payload");

    await expect(
      uploadPrivateInvoicePdf("../escape.pdf", samplePdf),
    ).rejects.toThrow("Invalid invoice storage path");
  });

  it("refuses local storage provider in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("INVOICE_STORAGE_PROVIDER", "local");
    vi.stubEnv("INVOICE_STORAGE_BUCKET", "private-invoices");

    await expect(uploadPrivateInvoicePdf("2026-27/test.pdf", samplePdf)).rejects.toThrow(
      'cannot be "local" in production',
    );
  });

  it("writes and reads PDF bytes locally in development and returns null signed URL for local", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("INVOICE_STORAGE_PROVIDER", "local");
    vi.stubEnv("INVOICE_STORAGE_BUCKET", "private-invoices");

    const key = await uploadPrivateInvoicePdf("2026-27/LM-2026-27-000001.pdf", samplePdf);
    expect(key).toBe("2026-27/LM-2026-27-000001.pdf");

    const downloaded = await downloadPrivateInvoicePdf(key);
    expect(downloaded.equals(samplePdf)).toBe(true);

    const signed = await getSignedInvoiceDownloadUrl(key, 120);
    expect(signed).toBeNull();
  });

  it("uploads private S3 object with no public ACL and clamps signed URL TTL between 30s and 300s", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("INVOICE_STORAGE_PROVIDER", "s3");
    vi.stubEnv("INVOICE_STORAGE_BUCKET", "lm-private-invoices");
    vi.stubEnv("STORAGE_ACCESS_KEY", "test-ak");
    vi.stubEnv("STORAGE_SECRET_KEY", "test-sk");

    mocks.s3Send.mockResolvedValueOnce({});
    mocks.getSignedUrl.mockResolvedValue("https://s3.example.test/signed-url");

    await uploadPrivateInvoicePdf("2026-27/inv-1.pdf", samplePdf);
    const putCmd = mocks.s3Send.mock.calls[0]?.[0] as { input: Record<string, unknown> };
    expect(putCmd.input).toMatchObject({
      Bucket: "lm-private-invoices",
      Key: "2026-27/inv-1.pdf",
      ContentType: "application/pdf",
      CacheControl: "private, no-store",
    });
    expect(putCmd.input).not.toHaveProperty("ACL");

    await getSignedInvoiceDownloadUrl("2026-27/inv-1.pdf", 5);
    expect(mocks.getSignedUrl.mock.calls[0]?.[2]).toEqual({ expiresIn: 30 });

    await getSignedInvoiceDownloadUrl("2026-27/inv-1.pdf", 9999);
    expect(mocks.getSignedUrl.mock.calls[1]?.[2]).toEqual({ expiresIn: 300 });
  });

  it("creates signed Supabase URL using private bucket and bounded TTL", async () => {
    vi.stubEnv("INVOICE_STORAGE_PROVIDER", "supabase");
    vi.stubEnv("INVOICE_STORAGE_BUCKET", "invoices-private");
    vi.stubEnv("SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_KEY", "service-role-key");

    mocks.supabaseUpload.mockResolvedValueOnce({ error: null });
    mocks.supabaseCreateSignedUrl.mockResolvedValueOnce({
      data: { signedUrl: "https://proj.supabase.co/storage/v1/object/sign/invoices-private/a.pdf?token=abc" },
      error: null,
    });

    await uploadPrivateInvoicePdf("2026-27/inv-2.pdf", samplePdf);
    const url = await getSignedInvoiceDownloadUrl("2026-27/inv-2.pdf", 180);
    expect(mocks.supabaseCreateSignedUrl).toHaveBeenCalledWith("2026-27/inv-2.pdf", 180);
    expect(url).toContain("token=abc");
  });
});
