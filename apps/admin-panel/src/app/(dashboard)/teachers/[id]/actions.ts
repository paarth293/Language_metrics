"use server";

import { db } from "@repo/database";
import { createLedgerPayout, PayoutError } from "@repo/live-classes";
import { headers } from "next/headers";
import { requirePermission } from "@/lib/guards";
import { auditLog } from "@/lib/audit";
import { revokeAllRefreshSessions } from "@/lib/redis-session";
import {
  parseDocumentStatus,
  parseId,
  parsePayoutInput,
  parseTeacherStatus,
} from "@/lib/admin-action-input";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cancelOpenBookingsForTeacher, cleanupFailureMessage } from "@/lib/teacher-deactivation";

async function auditContext(adminId: string) {
  const h = await headers();
  return {
    adminId,
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null,
    userAgent: h.get("user-agent") ?? null,
  };
}

export async function updateTeacherStatus(teacherId: string, status: "PENDING" | "INTERVIEW_SCHEDULED" | "APPROVED" | "REJECTED") {
  const admin = await requirePermission("teachers:manage");
  // The union above is erased at runtime: validate what actually arrived.
  const id = parseId(teacherId, "teacherId");
  const nextStatus = parseTeacherStatus(status);

  const before = await db.teacherProfile.findUnique({
    where: { userId: id },
    select: { status: true },
  });
  if (!before) throw new Error("Teacher not found.");

  await db.teacherProfile.update({
    where: { userId: id },
    data: { status: nextStatus },
  });

  await auditLog(await auditContext(admin.id), `TEACHER_STATUS_${nextStatus}`, id, {
    teacherId: id,
    from: before.status,
    to: nextStatus,
    source: "server-action",
  });

  // Rejecting a teacher must also end their sessions; otherwise a rejected
  // teacher keeps minting access tokens until the refresh token expires.
  // Best effort: the status change has committed and must not be reported
  // as failed because Redis hiccuped. An already-issued access token stays
  // valid for its remaining lifetime (<= 15 min).
  if (nextStatus === "REJECTED") {
    try {
      await revokeAllRefreshSessions(id);
    } catch (err) {
      console.error("Teacher rejected, but session revocation failed:", err);
    }
  }

  // A teacher who is no longer approved cannot teach their booked classes:
  // cancel them and return the coins to each student.
  if (nextStatus !== "APPROVED") {
    const cleanup = await cancelOpenBookingsForTeacher(id);
    if (cleanup.failed.length > 0) throw new Error(cleanupFailureMessage(cleanup.failed.length));
  }

  revalidatePath(`/teachers/${id}`);
  revalidatePath(`/teachers`);

  const filterParams: Record<string, string> = {
    APPROVED: 'approved',
    REJECTED: 'suspended',
    INTERVIEW_SCHEDULED: 'pending',
    PENDING: 'pending',
  };

  redirect(`/teachers?filter=${new Map(Object.entries(filterParams)).get(nextStatus)}`);
}

export async function markDocumentStatus(documentId: string, teacherId: string, status: "PENDING" | "APPROVED" | "REJECTED") {
  const admin = await requirePermission("teachers:manage");
  const docId = parseId(documentId, "documentId");
  const tId = parseId(teacherId, "teacherId");
  const nextStatus = parseDocumentStatus(status);

  // Scope the update to the teacher in the URL so a document id belonging to
  // someone else can't be changed through this teacher's page.
  const result = await db.teacherDocument.updateMany({
    where: { id: docId, teacherId: tId },
    data: { status: nextStatus },
  });
  if (result.count === 0) throw new Error("Document not found.");

  await auditLog(await auditContext(admin.id), `TEACHER_DOCUMENT_${nextStatus}`, tId, {
    teacherId: tId,
    documentId: docId,
    to: nextStatus,
    source: "server-action",
  });

  revalidatePath(`/teachers/${tId}`);
}

export async function createPayout(teacherId: string, amount: number, note: string) {
  const admin = await requirePermission("coins:adjust");
  // Before: any number (negative, fractional, NaN) for any id was written as
  // a PAID payout. Now: positive whole amount, bounded note, existing teacher.
  const input = parsePayoutInput(teacherId, amount, note);

  // The payout and its ledger debit are written together, and a payout can
  // never exceed what the teacher has available: earnings still in their hold
  // period, or already paid out, cannot be paid again. The teacher is locked
  // while the balance is checked, so two admins cannot both spend it.
  let payout: { payoutId: string };
  try {
    payout = await createLedgerPayout({ teacherId: input.teacherId, amount: input.amount, note: input.note });
  } catch (err) {
    if (err instanceof PayoutError) throw new Error(err.message);
    throw err;
  }

  await auditLog(await auditContext(admin.id), "CREATE_PAYOUT", payout.payoutId, {
    teacherId: input.teacherId,
    payoutId: payout.payoutId,
    amount: input.amount,
    note: input.note,
    source: "server-action",
  });

  revalidatePath(`/teachers/${input.teacherId}`);
}
