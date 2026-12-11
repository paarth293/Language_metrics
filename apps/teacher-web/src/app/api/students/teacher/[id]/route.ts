import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { DEMO_CLASS_COINS, DEMO_CLASS_MINUTES, classPrice, filterCurrency, hasUsedDemo, rateInInrPaise, resolveTeacherTimeZone } from "@repo/live-classes";
import { isUuid } from "@repo/live-classes/ids";
import { convertMinorUnitsSafe } from "@repo/currency";
import { sanitizeOrFallback } from "@/lib/sanitize";
import { getStudentCurrency } from "@/lib/student-currency";

export const dynamic = "force-dynamic";

/**
 * GET /api/students/teacher/[id]
 * Returns a specific teacher's public profile for students.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  try {
    const { id } = await context.params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: "Teacher not found" }, { status: 404 });
    }

    // Fetch the teacher's public profile. Columns are named rather than
    // `include`d so this page does not depend on unrelated TeacherProfile
    // columns existing in the database (see discover/route.ts).
    const [teacher, studentCurrency] = await Promise.all([
      db.teacherProfile.findUnique({
        where: { userId: id },
        select: {
          userId: true,
          status: true,
          name: true,
          avatarUrl: true,
          bio: true,
          experienceLevel: true,
          language: true,
          languages: true,
          demoVideoUrl: true,
          timeZone: true,
          rates: true,
          availability: true,
          reviews: true,
        },
      }),
      getStudentCurrency(auth.user.sub).then(filterCurrency),
    ]);

    if (!teacher) {
      return NextResponse.json({ error: "Teacher not found" }, { status: 404 });
    }

    if (teacher.status !== "APPROVED") {
      return NextResponse.json({ error: "Teacher not available" }, { status: 404 });
    }

    // Fetch reviewer names separately
    const reviewerIds = [...new Set(teacher.reviews.map((r) => r.studentId))];
    const reviewers = await db.studentProfile.findMany({
      where: { userId: { in: reviewerIds } },
      select: { userId: true, name: true },
    });
    const reviewerMap = new Map(reviewers.map((r) => [r.userId, r.name]));

    // Calculate average rating
    const avgRating =
      teacher.reviews.length > 0
        ? teacher.reviews.reduce((sum, r) => sum + r.rating, 0) /
          teacher.reviews.length
        : 0;

    const demoUsed = await hasUsedDemo(auth.user.sub, teacher.userId);

    return NextResponse.json({
      teacher: {
        id: teacher.userId,
        name: sanitizeOrFallback(teacher.name, "Teacher"),
        avatarUrl: teacher.avatarUrl,
        bio: sanitizeOrFallback(teacher.bio, ""),
        experienceLevel: teacher.experienceLevel,
        language: teacher.language,
        languages: teacher.languages,
        demoVideoUrl: teacher.demoVideoUrl,
        timeZone: resolveTeacherTimeZone(teacher.timeZone),
      },
      // `amount`/`currency` are the teacher's own, in minor units (₹212 is
      // 21200) — the booking flow prices in these, so they are never shown
      // raw. `displayAmount`/`displayCurrency` are the same rate converted to
      // the viewing student's currency; that is what the page formats.
      rates: await Promise.all(
        teacher.rates.map(async (r) => {
          const display = await convertMinorUnitsSafe(r.amount, r.currency, studentCurrency);
          // What booking will hold: coins (1 coin = ₹1) for an hour, or the
          // fixed course price. Null if the exchange rate is unavailable.
          const inrPaise = await rateInInrPaise(r).catch(() => null);
          const coins = inrPaise === null ? null : classPrice({ type: r.type, amount: inrPaise }, 60);
          return {
            id: r.id,
            type: r.type,
            amount: r.amount,
            coins,
            inrPaise,
            currency: r.currency,
            displayAmount: display.amount,
            displayCurrency: display.currency,
          };
        })
      ),
      reviews: teacher.reviews.map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: sanitizeOrFallback(r.comment, ""),
        studentName: sanitizeOrFallback(reviewerMap.get(r.studentId), "Student"),
        createdAt: r.createdAt,
      })),
      availability: teacher.availability.map((s) => ({
        id: s.id,
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
      })),
      stats: {
        totalReviews: teacher.reviews.length,
        averageRating: Math.round(avgRating * 10) / 10,
      },
      studentCurrency,
      demo: { coins: DEMO_CLASS_COINS, minutes: DEMO_CLASS_MINUTES, available: !demoUsed },
    });
  } catch (error) {
    console.error("Error fetching teacher profile:", error);
    return NextResponse.json(
      { error: "Failed to load teacher profile" },
      { status: 500 }
    );
  }
}
