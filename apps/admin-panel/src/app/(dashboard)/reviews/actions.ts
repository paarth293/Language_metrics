"use server";

/**
 * Review moderation: an admin with reviews:manage can remove a review (abuse,
 * personal data, spam), never edit its rating or text. Every removal needs a
 * reason and is written to the audit log with a full copy of what was
 * removed, so "admins cannot silently alter ratings" holds.
 */
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { db } from "@repo/database";
import { isUuid } from "@repo/live-classes";
import { requirePermission } from "@/lib/guards";
import { auditLog } from "@/lib/audit";

const REMOVAL_REASON_MIN = 5;
const REMOVAL_REASON_MAX = 500;

export async function removeReviewAction(formData: FormData): Promise<void> {
  const admin = await requirePermission("reviews:manage");
  const reviewId = String(formData.get("reviewId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();

  if (!isUuid(reviewId)) throw new Error("Unknown review.");
  if (reason.length < REMOVAL_REASON_MIN || reason.length > REMOVAL_REASON_MAX) {
    throw new Error(`Give a reason of ${REMOVAL_REASON_MIN} to ${REMOVAL_REASON_MAX} characters.`);
  }

  const review = await db.review.findUnique({
    where: { id: reviewId },
    select: { id: true, bookingId: true, teacherId: true, studentId: true, rating: true, comment: true, createdAt: true },
  });
  if (review) {
    await db.review.delete({ where: { id: reviewId } });
    const h = await headers();
    await auditLog(
      {
        adminId: admin.id,
        ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null,
        userAgent: h.get("user-agent"),
      },
      "REMOVE_REVIEW",
      reviewId,
      { reason, review: { ...review, createdAt: review.createdAt.toISOString() } }
    );
  }
  revalidatePath("/reviews");
}
