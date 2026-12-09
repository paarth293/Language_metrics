"use server";

import { db } from "@repo/database";
import { requirePermission } from "@/lib/guards";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { auditLog } from "@/lib/audit";
import { invalidateAllUserSessions } from "@/lib/session";
import { cancelOpenBookingsForTeacher, cleanupFailureMessage } from "@/lib/teacher-deactivation";

export async function updateTeacherStatus(teacherId: string, status: "PENDING" | "INTERVIEW_SCHEDULED" | "APPROVED" | "REJECTED") {
  const admin = await requirePermission("teachers:manage");
  const before = await db.teacherProfile.findUnique({ where: { userId: teacherId }, select: { status: true } });
  if (!before) throw new Error("Teacher not found.");

  await db.teacherProfile.update({
    where: { userId: teacherId },
    data: { status }
  });

  // Same rule as POST /api/teachers/[id]/status: a teacher who is no longer
  // APPROVED cannot teach what is booked, so those bookings are cancelled
  // and refunded, and a rejected teacher is signed out.
  const bookings = status === "APPROVED" ? null : await cancelOpenBookingsForTeacher(teacherId);
  if (status === "REJECTED") await invalidateAllUserSessions(teacherId).catch(() => {});

  const h = await headers();
  await auditLog(
    {
      adminId: admin.id,
      ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null,
      userAgent: h.get("user-agent"),
    },
    "UPDATE_TEACHER_STATUS",
    teacherId,
    {
      teacherId,
      from: before.status,
      to: status,
      ...(bookings && {
        bookingsCancelled: bookings.cancelled,
        coinsRefunded: bookings.refundedCoins,
        bookingsFailed: bookings.failed,
      }),
    }
  );

  // Loud on purpose: students' money is involved, so the admin must see it
  // and retry (only bookings still open are retried).
  if (bookings && bookings.failed.length > 0) throw new Error(cleanupFailureMessage(bookings.failed.length));

  revalidatePath(`/teachers/${teacherId}`);
  revalidatePath(`/teachers`);

  const filterParams: Record<string, string> = {
    APPROVED: 'approved',
    REJECTED: 'suspended',
    INTERVIEW_SCHEDULED: 'pending',
    PENDING: 'pending',
  };

  redirect(`/teachers?filter=${new Map(Object.entries(filterParams)).get(status)}`);
}

export async function markDocumentStatus(documentId: string, teacherId: string, status: "PENDING" | "APPROVED" | "REJECTED") {
  await requirePermission("teachers:manage");
  await db.teacherDocument.update({
    where: { id: documentId },
    data: { status }
  });
  revalidatePath(`/teachers/${teacherId}`);
}

export async function createPayout(teacherId: string, amount: number, note: string) {
  await requirePermission("coins:adjust");

  await db.payout.create({
    data: {
      teacherId,
      amount,
      status: "PAID",
      periodStart: new Date(),
      periodEnd: new Date(),
      transactionRef: note
    }
  });

  revalidatePath(`/teachers/${teacherId}`);
}

