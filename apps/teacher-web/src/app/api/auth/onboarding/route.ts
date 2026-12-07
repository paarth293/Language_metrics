import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifyAccessToken } from "@/lib/tokens";
import { db } from "@/lib/db";
import { invalidateMe } from "@/lib/auth-cache";
import { TEACHING_LANGUAGES } from "@/lib/languages";
import { MIN_AGE, dateOfBirthSchema, parseDateOfBirth } from "@/features/auth/validators/auth";
import { isUploadedFileUrl } from "@/lib/uploaded-file-url";
import { requestLogger } from "@repo/logger";

const SUPPORTED_LANGUAGE_CODES = TEACHING_LANGUAGES.map((l) => l.code);

const MAX_NAME = 100;
const MAX_BIO = 2000;
const MAX_GENDER = 50;

/** Raised inside the transaction so the response can tell the two refusals apart. */
class OnboardingRefused extends Error {
  constructor(readonly status: 404 | 409, message: string) {
    super(message);
  }
}

/**
 * POST /api/auth/onboarding
 * Saves the user's profile details collected during onboarding and
 * marks onboardingComplete = true.
 */
export async function POST(request: NextRequest) {
  const accessToken = request.cookies.get("lm_teacher_access_token")?.value;
  if (!accessToken) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const payload = await verifyAccessToken(accessToken);
  if (!payload?.sub) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error("not an object");
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  // The role comes from the verified token, never from the request body, so a
  // student cannot submit teacher onboarding (or the reverse) by claiming it.
  const role = payload.role;
  const { name } = body;

  // Google sign-ups never saw the registration form, so DOB is collected here.
  const minAge = role === "TEACHER" ? MIN_AGE.TEACHER : MIN_AGE.STUDENT;
  const dobResult = dateOfBirthSchema(minAge).safeParse(body.dateOfBirth);
  if (!dobResult.success) {
    return NextResponse.json({ error: dobResult.error.issues[0]?.message ?? "Please enter your date of birth." }, { status: 400 });
  }
  const dateOfBirth = parseDateOfBirth(dobResult.data);

  if (!name || typeof name !== "string" || name.trim().length < 2 || name.trim().length > MAX_NAME) {
    return NextResponse.json({ error: `Name must be 2 to ${MAX_NAME} characters.` }, { status: 400 });
  }

  try {
    if (role === "STUDENT") {
      const { languageToLearn, proficiencyLevel } = body;

      if (!languageToLearn || !SUPPORTED_LANGUAGE_CODES.includes(languageToLearn)) {
        return NextResponse.json({ error: "Please select a valid language to learn." }, { status: 400 });
      }

      if (!proficiencyLevel || typeof proficiencyLevel !== "string" || proficiencyLevel.length > 50) {
        return NextResponse.json({ error: "Please select a valid proficiency level." }, { status: 400 });
      }

      await db.studentProfile.update({
        where: { userId: payload.sub },
        data: {
          name: name.trim(),
          languageToLearn,
          proficiencyLevel: proficiencyLevel.toUpperCase(),
          dateOfBirth,
          onboardingComplete: true,
        },
      });
    } else if (role === "TEACHER") {
      const { language, languages, bio, gender, experienceLevel, qualificationDocUrl, idProofDocUrl, experienceDocUrl } = body;

      if (!language || !SUPPORTED_LANGUAGE_CODES.includes(language)) {
        return NextResponse.json({ error: "Please select a valid primary teaching language." }, { status: 400 });
      }

      // Validate languages array
      if (!Array.isArray(languages) || languages.length === 0 || languages.length > SUPPORTED_LANGUAGE_CODES.length) {
        return NextResponse.json({ error: "Please select at least one language." }, { status: 400 });
      }
      const invalidLangs = languages.filter((l: unknown) => typeof l !== "string" || !SUPPORTED_LANGUAGE_CODES.includes(l));
      if (invalidLangs.length > 0) {
        return NextResponse.json({ error: `Invalid language codes: ${invalidLangs.join(", ")}` }, { status: 400 });
      }

      const validExp = ["FRESHER", "EXPERIENCED"];
      if (!experienceLevel || !validExp.includes(experienceLevel)) {
        return NextResponse.json({ error: "Please select experience level." }, { status: 400 });
      }

      if (bio !== undefined && bio !== null && (typeof bio !== "string" || bio.length > MAX_BIO)) {
        return NextResponse.json({ error: `Bio must be at most ${MAX_BIO} characters.` }, { status: 400 });
      }
      if (gender !== undefined && gender !== null && (typeof gender !== "string" || gender.length > MAX_GENDER)) {
        return NextResponse.json({ error: "Please enter a valid gender." }, { status: 400 });
      }

      // The URLs come back from the client, so each must be one our own upload
      // endpoint could have produced, not any string the client chooses.
      if (!isUploadedFileUrl(qualificationDocUrl)) {
        return NextResponse.json({ error: "Please upload your qualification certificate." }, { status: 400 });
      }
      if (!isUploadedFileUrl(idProofDocUrl)) {
        return NextResponse.json({ error: "Please upload your ID proof." }, { status: 400 });
      }

      // If experienced, experience doc is required
      if (experienceLevel === "EXPERIENCED" && !isUploadedFileUrl(experienceDocUrl)) {
        return NextResponse.json({ error: "Please upload your experience document." }, { status: 400 });
      }
      if (experienceDocUrl !== undefined && experienceDocUrl !== null && experienceDocUrl !== "" && !isUploadedFileUrl(experienceDocUrl)) {
        return NextResponse.json({ error: "Please upload a valid experience document." }, { status: 400 });
      }

      // Build document records
      const documentsToCreate = [
        { type: "EDUCATION" as const, url: qualificationDocUrl, status: "PENDING" as const },
        { type: "ID_PROOF" as const, url: idProofDocUrl, status: "PENDING" as const },
        ...(isUploadedFileUrl(experienceDocUrl) ? [{ type: "EXPERIENCE_LETTER" as const, url: experienceDocUrl, status: "PENDING" as const }] : []),
      ];

      // Onboarding is a one-time step and each submission adds review
      // documents. The claim below matches only a profile that has not finished,
      // so of two simultaneous submissions the database lets exactly one
      // through; the other waits on the row, re-checks, and matches nothing.
      await db.$transaction(async (tx) => {
        const claimed = await tx.teacherProfile.updateMany({
          where: { userId: payload.sub, onboardingComplete: false },
          data: {
            name: name.trim(),
            language,
            languages,
            bio: typeof bio === "string" ? bio.trim() : null,
            gender: typeof gender === "string" ? gender.trim() : null,
            dateOfBirth,
            experienceLevel: experienceLevel as "FRESHER" | "EXPERIENCED",
            onboardingComplete: true,
          },
        });
        if (claimed.count === 0) {
          const exists = await tx.teacherProfile.findUnique({ where: { userId: payload.sub }, select: { userId: true } });
          throw exists
            ? new OnboardingRefused(409, "Onboarding is already complete.")
            : new OnboardingRefused(404, "Teacher profile not found.");
        }
        await tx.teacherDocument.createMany({
          data: documentsToCreate.map((doc) => ({ ...doc, teacherId: payload.sub })),
        });
      });
    } else {
      return NextResponse.json({ error: "Invalid role." }, { status: 400 });
    }

    await invalidateMe(payload.sub);
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof OnboardingRefused) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    requestLogger(request).error("[Onboarding] Failed to save profile", { error: err });
    return NextResponse.json({ error: "Failed to save profile. Please try again." }, { status: 500 });
  }
}
