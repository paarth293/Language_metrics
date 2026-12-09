import { NextResponse } from "next/server";
import { db, isTransientDbError } from "@repo/database";
import { requireApiAdmin } from "@/lib/api-auth";
import { auditLog, recordSecurityEvent } from "@/lib/audit";
import { teacherActionSchema, parseBody } from "@/lib/validators";
import { invalidateAllUserSessions } from "@/lib/session";
import { cancelOpenBookingsForTeacher, cleanupFailureMessage } from "@/lib/teacher-deactivation";
import { requestLogger } from "@repo/logger";

const ACTIONS: Record<string, string> = {
  suspend: "SUSPEND_TEACHER",
  reactivate: "REACTIVATE_TEACHER",
  ban: "BAN_TEACHER",
};

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin(request, "teachers:manage");
  if (!auth.ok) return auth.response;

  const { id } = await params;
  const body = await request.json().catch(() => null);

  const parsed = parseBody(teacherActionSchema, body);
  if (!parsed.success) {
    return NextResponse.json({ message: parsed.error }, { status: 400 });
  }

  const action = parsed.data.action;

  try {
    const teacher = await db.teacherProfile.findUnique({ where: { userId: id } });
    if (!teacher) {
      return NextResponse.json({ message: "Teacher not found." }, { status: 404 });
    }

    const newStatus = action === "suspend" || action === "ban" ? "REJECTED" : "PENDING";
    await db.teacherProfile.update({ where: { userId: id }, data: { status: newStatus } });

    // A teacher who is no longer APPROVED cannot teach the classes already
    // booked with them: cancel those and return the students' coins.
    const bookings =
      action === "suspend" || action === "ban" ? await cancelOpenBookingsForTeacher(id) : null;

    if (action === "suspend" || action === "ban") {
      await invalidateAllUserSessions(id).catch(() => {});
    }

    const h = request.headers;
    const ctx = {
      adminId: auth.admin.id,
      ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null,
      userAgent: h.get("user-agent") ?? null,
    };

    await auditLog(ctx, new Map(Object.entries(ACTIONS)).get(action)!, id, {
      teacherId: id,
      ...(bookings && {
        bookingsCancelled: bookings.cancelled,
        coinsRefunded: bookings.refundedCoins,
        bookingsFailed: bookings.failed,
      }),
    });
    await recordSecurityEvent(
      action === "ban" ? "ACCOUNT_BANNED" : action === "suspend" ? "ACCOUNT_SUSPENDED" : "ACCOUNT_REACTIVATED",
      action === "ban" ? "CRITICAL" : "WARN",
      { teacherId: id, teacherName: teacher.name },
      auth.admin.id,
      ctx.ip
    );

    if (bookings && bookings.failed.length > 0) {
      return NextResponse.json(
        { ok: false, action, bookings, message: cleanupFailureMessage(bookings.failed.length) },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, action, ...(bookings && { bookings }) });
  } catch (err) {
    requestLogger(request).error("POST /api/teachers/[id]/status error", { id, action, error: err });
    const status = isTransientDbError(err) ? 503 : 500;
    return NextResponse.json({ message: status === 503 ? "Service temporarily unavailable." : "Internal server error." }, { status });
  }
}
