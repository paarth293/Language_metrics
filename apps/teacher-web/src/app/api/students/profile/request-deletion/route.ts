import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { revokeAllRefreshSessions } from "@/lib/redis-session";
import { rateLimitRedis } from "@/lib/rate-limit";
import { ERASURE_GRACE_DAYS } from "@repo/live-classes";

// Same handler as student-web (teacher-web serves the shared student profile
// screen at /student/profile); keep the two copies identical.
// POST - Request account deletion. The account is blocked now and erased
// ERASURE_GRACE_DAYS later by the nightly erase-accounts job
// (packages/live-classes/src/account-erasure.ts).
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  const userId = auth.user.sub;

  // FIX: this route reads no body, so it needs no body-size guard, but it
  // was completely unlimited — nothing stopped a compromised session (or a
  // buggy client retry loop) from hammering it. It's a low-frequency,
  // deliberate action for a real user, so a light limit is enough to stop
  // abuse without ever getting in a real user's way.
  const isLimited = await rateLimitRedis(userId, "request-deletion", { windowMs: 60_000, max: 3 });
  if (isLimited) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  try {
    // Check if there are active bookings
    const activeBookings = await prisma.booking.count({
      where: {
        studentId: userId,
        status: { in: ["PENDING", "CONFIRMED"] },
      },
    });

    if (activeBookings > 0) {
      return NextResponse.json(
        {
          error:
            "You have active bookings. Please cancel or complete them before requesting deletion.",
        },
        { status: 400 }
      );
    }

    // Block the account now and start the grace period. SUSPENDED alone was
    // indistinguishable from an admin suspension and was never acted on.
    await prisma.studentProfile.update({
      where: { userId },
      data: { status: "SUSPENDED", deletionRequestedAt: new Date() },
    });

    // Revoke all refresh tokens
    try {
      await revokeAllRefreshSessions(userId);
    } catch {
      // Redis might not be available, that's fine
    }

    return NextResponse.json({
      success: true,
      message:
        `Account deletion request submitted. Your personal data will be erased in ${ERASURE_GRACE_DAYS} days. Payment and invoice records are kept as the law requires.`,
    });
  } catch (error) {
    console.error("Failed to request deletion:", error);
    return NextResponse.json(
      { error: "Failed to request account deletion" },
      { status: 500 }
    );
  }
}
