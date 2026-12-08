"use server";

import { db } from "@repo/database";
import { headers } from "next/headers";
import { requirePermission } from "@/lib/guards";
import { auditLog } from "@/lib/audit";
import { revokeAllRefreshSessions } from "@/lib/redis-session";
import { parseId, parseStudentStatus } from "@/lib/admin-action-input";
import { revalidatePath } from "next/cache";

export async function updateStudentStatus(studentId: string, status: "ACTIVE" | "SUSPENDED" | "BLOCKED") {
  const admin = await requirePermission("students:manage");
  const id = parseId(studentId, "studentId");
  const nextStatus = parseStudentStatus(status);

  const before = await db.studentProfile.findUnique({
    where: { userId: id },
    select: { status: true },
  });
  if (!before) throw new Error("Student not found.");

  await db.studentProfile.update({
    where: { userId: id },
    data: { status: nextStatus }
  });

  const h = await headers();
  await auditLog(
    {
      adminId: admin.id,
      ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null,
      userAgent: h.get("user-agent") ?? null,
    },
    `STUDENT_STATUS_${nextStatus}`,
    id,
    { studentId: id, from: before.status, to: nextStatus, source: "server-action" }
  );

  // Student status is only checked at login and token refresh, so without
  // this a suspended student keeps refreshing indefinitely. Best effort: the
  // status change has committed. An already-issued access token remains
  // valid for its remaining lifetime (<= 15 min).
  if (nextStatus !== "ACTIVE") {
    try {
      await revokeAllRefreshSessions(id);
    } catch (err) {
      console.error("Student status changed, but session revocation failed:", err);
    }
  }

  revalidatePath(`/students/${id}`);
  revalidatePath(`/students`);
}
