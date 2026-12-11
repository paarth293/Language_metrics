import { NextResponse } from "next/server";
import { validateProfileUpdate } from "@/lib/validation";
import { exceedsMaxBodySize, rateLimitRedis } from "@/lib/rate-limit";
import { requireAuth } from "@/lib/auth";
import { invalidateMe } from "@/lib/auth-cache";
import { invalidateStudentCurrency } from "@/lib/student-currency";
import { db } from "@/lib/db";

/**
 * GET /api/students/profile
 * Returns the authenticated student's full profile.
 */
export async function GET(request: Request) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  try {
    const profile = await db.studentProfile.findUnique({
      where: { userId: auth.user.sub },
      include: {
        user: {
          select: { id: true, email: true, emailVerified: true, createdAt: true },
        },
        bookings: {
          select: { id: true, status: true },
        },
      },
    });

    if (!profile) {
      return NextResponse.json({ message: "Profile not found." }, { status: 404 });
    }

    const totalBookings = profile.bookings.length;
    const completedBookings = profile.bookings.filter((b) => b.status === "COMPLETED").length;

    return NextResponse.json(
      {
        profile: {
          userId: profile.userId,
          name: profile.name,
          email: profile.user.email,
          emailVerified: profile.user.emailVerified,
          avatarUrl: profile.avatarUrl,
          languageToLearn: profile.languageToLearn,
          proficiencyLevel: profile.proficiencyLevel,
          preferredCurrency: profile.preferredCurrency,
          status: profile.status,
          onboardingComplete: profile.onboardingComplete,
          totalBookings,
          completedBookings,
          memberSince: profile.user.createdAt.toISOString(),
        },
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("GET /api/students/profile error:", err);
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}

/**
 * PUT /api/students/profile
 * Update the student's profile (avatar, name, language, proficiency).
 */
export async function PUT(request: Request) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  if (exceedsMaxBodySize(request)) {
    return NextResponse.json({ message: "Request body too large." }, { status: 413 });
  }

  const isLimited = await rateLimitRedis(auth.user.sub, "profile-update", { windowMs: 60_000, max: 60 });
  if (isLimited) {
    return NextResponse.json({ message: "Too many requests. Please try again later." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
  }

  // Previously proficiencyLevel.toUpperCase() ran on unchecked input (a
  // non-string threw, an arbitrary string was stored). The validator
  // allow-lists levels and bounds name/language/avatar lengths.
  const validation = validateProfileUpdate(body);
  if (!validation.ok) {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", message: validation.errors[0], errors: validation.errors },
      { status: 400 }
    );
  }
  const updateData = validation.data;

  try {
    const profile = await db.studentProfile.update({
      where: { userId: auth.user.sub },
      // A currency saved here is a choice, so the browser's suggestion no longer applies.
      data: { ...updateData, ...(updateData.preferredCurrency !== undefined && { currencyIsChosen: true }) },
    });
    await invalidateMe(auth.user.sub);
    if (updateData.preferredCurrency !== undefined) {
      await invalidateStudentCurrency(auth.user.sub);
    }

    return NextResponse.json({ profile }, { status: 200 });
  } catch (err) {
    console.error("PUT /api/students/profile error:", err);
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
