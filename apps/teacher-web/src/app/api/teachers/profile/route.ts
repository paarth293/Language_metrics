import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { invalidateMe } from "@/lib/auth-cache";
import { TeacherService } from "@/features/teacher/services/teacher-service";
import { z } from "zod";

export const dynamic = "force-dynamic";

/**
 * Where a stored image or video link may point. Teachers paste these into a
 * text box and students' browsers then fetch them, so anything but https (a
 * javascript: or data: URL, plain http) is refused. Empty clears the field; a
 * root-relative /uploads/ path is what the local storage provider produces.
 */
function isSafeMediaUrl(value: string): boolean {
  if (value === "") return true;
  if (/^\/uploads\/[A-Za-z0-9._\/-]+$/.test(value)) return !value.includes("..");
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

const mediaUrl = z.string().max(2048).refine(isSafeMediaUrl, "Must be an https link");

const updateSchema = z.object({
  bio: z.string().max(2000).optional(),
  avatarUrl: mediaUrl.optional(),
  demoVideoUrl: mediaUrl.optional(),
});

/**
 * GET /api/teachers/profile
 * Returns the full teacher profile including documents.
 */
export async function GET(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  try {
    const profile = await TeacherService.getProfileWithSettings(auth.user.sub);
    if (!profile) {
      return NextResponse.json({ message: "Profile not found." }, { status: 404 });
    }
    return NextResponse.json({ profile }, { status: 200 });
  } catch (err) {
    console.error("GET /api/teachers/profile error:", err);
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}

/**
 * PUT /api/teachers/profile
 * Update the teacher's profile (bio, avatar, demo video).
 */
export async function PUT(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  try {
    const body: unknown = await request.json().catch(() => null);
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ message: "Invalid profile data." }, { status: 400 });
    }

    // Only these three fields are ever written, whatever else the body carries.
    const updateData = parsed.data;

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ message: "No fields to update." }, { status: 400 });
    }

    const profile = await TeacherService.updateProfile(auth.user.sub, updateData);
    await invalidateMe(auth.user.sub);
    return NextResponse.json({ profile }, { status: 200 });
  } catch (err) {
    console.error("PUT /api/teachers/profile error:", err);
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
