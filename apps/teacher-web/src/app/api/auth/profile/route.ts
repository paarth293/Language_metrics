import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifyAccessToken } from "@/lib/tokens";
import { db } from "@/lib/db";
import { invalidateMe } from "@/lib/auth-cache";
import { requestLogger } from "@repo/logger";

const SUPPORTED_LANGUAGES = [
  "English", "Spanish", "French", "German", "Italian", "Portuguese",
  "Japanese", "Korean", "Mandarin Chinese", "Arabic", "Hindi", "Russian",
  "Dutch", "Swedish", "Turkish", "Polish", "Vietnamese", "Thai",
];

/**
 * GET /api/auth/profile — Fetch the user's full profile
 * PATCH /api/auth/profile — Update the user's profile
 */
export async function GET(request: NextRequest) {
  const accessToken = request.cookies.get("lm_teacher_access_token")?.value;
  if (!accessToken) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const payload = await verifyAccessToken(accessToken);
  if (!payload?.sub) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const user = await db.user.findUnique({
    where: { id: payload.sub },
    select: {
      id: true,
      email: true,
      role: true,
      emailVerified: true,
      studentProfile: {
        select: {
          name: true,
          avatarUrl: true,
          languageToLearn: true,
          proficiencyLevel: true,
          onboardingComplete: true,
          status: true,
        },
      },
      teacherProfile: {
        select: {
          name: true,
          avatarUrl: true,
          bio: true,
          gender: true,
          language: true,
          experienceLevel: true,
          onboardingComplete: true,
          status: true,
        },
      },
    },
  });

  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const profile = user.role === "STUDENT" ? user.studentProfile : user.teacherProfile;

  return NextResponse.json({
    id: user.id,
    email: user.email,
    role: user.role,
    emailVerified: user.emailVerified,
    name: profile?.name ?? "",
    avatarUrl: profile?.avatarUrl ?? null,
    onboardingComplete: profile?.onboardingComplete ?? false,
    ...(user.role === "STUDENT"
      ? {
          languageToLearn: user.studentProfile?.languageToLearn ?? "",
          proficiencyLevel: user.studentProfile?.proficiencyLevel ?? "BEGINNER",
          status: user.studentProfile?.status ?? "ACTIVE",
        }
      : {
          bio: user.teacherProfile?.bio ?? "",
          gender: user.teacherProfile?.gender ?? "",
          language: user.teacherProfile?.language ?? "",
          experienceLevel: user.teacherProfile?.experienceLevel ?? "FRESHER",
          status: user.teacherProfile?.status ?? "PENDING",
        }),
  });
}

const EXPERIENCE_LEVELS = ["FRESHER", "EXPERIENCED"] as const;
type ExperienceLevel = (typeof EXPERIENCE_LEVELS)[number];

const MAX_NAME = 100;
const MAX_BIO = 2000;
const MAX_GENDER = 50;

function isExperienceLevel(value: unknown): value is ExperienceLevel {
  return typeof value === "string" && (EXPERIENCE_LEVELS as readonly string[]).includes(value);
}

/**
 * PATCH /api/auth/profile
 *
 * Which profile is edited comes from the account's role in the database, never
 * from the request. The body's `role` is accepted only so existing clients keep
 * working, and only when it names the role the account already has; anything
 * else is refused rather than silently applied or silently ignored.
 */
export async function PATCH(request: NextRequest) {
  const accessToken = request.cookies.get("lm_teacher_access_token")?.value;
  if (!accessToken) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const payload = await verifyAccessToken(accessToken);
  if (!payload?.sub) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { name } = body;
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > MAX_NAME) {
    return NextResponse.json({ error: `Name must be 2 to ${MAX_NAME} characters.` }, { status: 400 });
  }

  try {
    const account = await db.user.findUnique({ where: { id: payload.sub }, select: { role: true } });
    if (!account) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (body.role !== undefined && body.role !== account.role) {
      return NextResponse.json({ error: "Your account role cannot be changed here." }, { status: 403 });
    }

    if (account.role === "STUDENT") {
      const { languageToLearn, proficiencyLevel } = body;

      if (typeof languageToLearn !== "string" || !SUPPORTED_LANGUAGES.includes(languageToLearn)) {
        return NextResponse.json({ error: "Please select a valid language to learn." }, { status: 400 });
      }

      if (typeof proficiencyLevel !== "string" || proficiencyLevel.length === 0 || proficiencyLevel.length > 50) {
        return NextResponse.json({ error: "Please select a valid proficiency level." }, { status: 400 });
      }

      await db.studentProfile.update({
        where: { userId: payload.sub },
        data: {
          name: name.trim(),
          languageToLearn,
          proficiencyLevel: proficiencyLevel.toUpperCase(),
        },
      });
    } else if (account.role === "TEACHER") {
      const { language, bio, gender, experienceLevel } = body;

      if (typeof language !== "string" || !SUPPORTED_LANGUAGES.includes(language)) {
        return NextResponse.json({ error: "Please select a valid teaching language." }, { status: 400 });
      }
      if (bio !== undefined && bio !== null && (typeof bio !== "string" || bio.length > MAX_BIO)) {
        return NextResponse.json({ error: `Bio must be at most ${MAX_BIO} characters.` }, { status: 400 });
      }
      if (gender !== undefined && gender !== null && (typeof gender !== "string" || gender.length > MAX_GENDER)) {
        return NextResponse.json({ error: "Please enter a valid gender." }, { status: 400 });
      }
      if (experienceLevel !== undefined && experienceLevel !== null && !isExperienceLevel(experienceLevel)) {
        return NextResponse.json({ error: "Please select a valid experience level." }, { status: 400 });
      }

      await db.teacherProfile.update({
        where: { userId: payload.sub },
        data: {
          name: name.trim(),
          language,
          bio: typeof bio === "string" ? bio.trim() : null,
          gender: typeof gender === "string" ? gender.trim() : null,
          experienceLevel: experienceLevel ?? undefined,
        },
      });
    } else {
      return NextResponse.json({ error: "This account's profile cannot be edited here." }, { status: 403 });
    }

    await invalidateMe(payload.sub);
    return NextResponse.json({ success: true });
  } catch (err) {
    requestLogger(request).error("[Profile] Failed to update profile", { error: err });
    return NextResponse.json({ error: "Failed to update profile. Please try again." }, { status: 500 });
  }
}
