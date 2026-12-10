import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { rateLimitRedis } from "@/lib/rate-limit";
import { verifyAccessToken } from "@/lib/tokens";
import { uploadFile } from "@/lib/storage";
import { requestLogger } from "@repo/logger";

export async function POST(request: NextRequest) {
  // If an access token is provided, verify it; otherwise allow temp registration upload
  const accessToken = request.cookies.get("lm_teacher_access_token")?.value;
  if (accessToken) {
    const payload = await verifyAccessToken(accessToken);
    if (!payload?.sub) {
      return NextResponse.json({ message: "Invalid or expired token." }, { status: 401 });
    }
  }

  // Rate limit: 10 uploads per minute per IP, and 50 per day
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";

  const isDailyLimited = await rateLimitRedis(ip, "upload-daily", { windowMs: 86400_000, max: 50 });
  if (isDailyLimited) {
    return NextResponse.json(
      { message: "Daily upload limit reached. Please try again tomorrow." },
      { status: 429 }
    );
  }

  if (await rateLimitRedis(ip, "upload", { windowMs: 60_000, max: 10 })) {
    return NextResponse.json(
      { message: "Too many upload attempts. Please wait and try again." },
      { status: 429 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { message: "Invalid form data." },
      { status: 400 }
    );
  }

  const file = formData.get("file") as File | null;
  if (!file) {
    return NextResponse.json(
      { message: "No file provided." },
      { status: 400 }
    );
  }

  // Generate safe filename
  const rawExt = file.name.split(".").pop() || "pdf";
  const ext = rawExt.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() || "pdf";
  const safeName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

  // Fallback content-type detection if browser doesn't send MIME type
  let contentType = file.type;
  if (!contentType || contentType === "application/octet-stream") {
    if (ext === "pdf") contentType = "application/pdf";
    else if (ext === "png") contentType = "image/png";
    else if (ext === "jpg" || ext === "jpeg") contentType = "image/jpeg";
    else if (ext === "webp") contentType = "image/webp";
    else contentType = "application/pdf";
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  const ALLOWED_TYPES = [
    "application/pdf",
    "application/x-pdf",
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
  ];

  try {
    const result = await uploadFile(buffer, safeName, contentType, {
      folder: "temp",
      visibility: "private",
      allowedTypes: ALLOWED_TYPES,
      maxSizeBytes: 10 * 1024 * 1024, // 10MB
    });

    return NextResponse.json({ url: result.url, filename: result.key }, { status: 201 });
  } catch (err) {
    requestLogger(request).error("[Upload] Failed to upload file", { error: err });
    const errMessage = err instanceof Error ? err.message : "";
    if (errMessage.includes("File type") || errMessage.includes("File exceeds") || errMessage.includes("Invalid file")) {
      return NextResponse.json({ message: errMessage }, { status: 400 });
    }
    return NextResponse.json(
      { message: "Failed to save file. Please try again." },
      { status: 500 }
    );
  }
}

