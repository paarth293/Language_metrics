import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { DEMO_CLASS_COINS, DEMO_CLASS_MINUTES, classPrice, filterCurrency, hasUsedDemo, rateInInrPaise, resolveTeacherTimeZone } from "@repo/live-classes";
import { isUuid } from "@repo/live-classes/ids";
import { sanitizeOrFallback } from "@/lib/sanitize";
import { convertMinorUnitsSafe } from "@repo/currency";

/**
 * GET /api/students/teacher/[id]
 * Returns a specific teacher's public profile for students.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  try {
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: "Teacher not found" }, { status: 404 });
    }

    const [teacher, student] = await Promise.all([
      db.teacherProfile.findUnique({
        where: { userId: id },
        include: {
          rates: true,
          availability: true,
          reviews: true,
        },
      }),
      db.studentProfile.findUnique({
        where: { userId: auth.user.sub },
        select: { preferredCurrency: true },
      }),
    ]);
    const studentCurrency = filterCurrency(student?.preferredCurrency);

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
        // SECURITY FIX: name/bio come straight from the teacher's own
        // editable profile fields and were returned to every student who
        // opens this page completely unsanitized — the exact same
        // stored-XSS shape the audit flagged for `discover/route.ts` (and
        // this session already fixed there), just unreached here the first
        // pass because the file bridge couldn't stage it. A teacher whose
        // bio contains `<script>` or an `onerror=` payload would run it in
        // every student's browser who views their profile.
        name: sanitizeOrFallback(teacher.name, "Teacher"),
        avatarUrl: teacher.avatarUrl,
        bio: sanitizeOrFallback(teacher.bio, ""),
        experienceLevel: teacher.experienceLevel,
        language: teacher.language,
        languages: teacher.languages,
        demoVideoUrl: teacher.demoVideoUrl,
        timeZone: resolveTeacherTimeZone(teacher.timeZone),
      },
      // `amount`/`currency` are the teacher's own — unchanged, since the
      // booking flow charges in these (see api/students/teacher/[id]/book).
      // `displayAmount`/`displayCurrency` are purely informational: the same
      // rate converted into the viewing student's own currency, for a
      // "≈ $X" line next to the actual coin cost. Never used for charging.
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
        // Same fix: review comments and the reviewing student's display
        // name are both free-text supplied by other students and rendered
        // on this teacher's public page — unsanitized, any student leaving
        // a review could plant a payload that runs for every future
        // visitor.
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
