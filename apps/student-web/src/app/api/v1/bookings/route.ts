import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { invalidateCache } from "@/lib/api-cache";
import { requireMobileAuth } from "@/lib/auth-mobile";
import {
  CreateBookingRequestSchema,
  BookingDetailSchema,
  PLATFORM_COMMISSION_PCT,
  type BookingDetail,
} from "@repo/api-contracts";
import { exceedsMaxBodySize, rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";
import { InsufficientCoinsError, getCoinBalance } from "@repo/database";
import {
  BookingError,
  SLOT_GONE_MESSAGE,
  addDaysToDateKey,
  assertTeacherFree,
  classPrice,
  expireLapsedHolds,
  fitsOpenTime,
  holdCoinsForSession,
  isOverlapViolation,
  loadAvailability,
  localDateKey,
  lockTeacherCalendar,
  mirrorConfirmedSlot,
  rateInInrPaise,
  recordScheduleEvent,
  toEngineInput,
} from "@repo/live-classes";

/**
 * POST /api/v1/bookings
 *
 * Mobile endpoint to book a 1-on-1 session with a teacher using coin balance.
 * The teacher's calendar lock serialises bookings per teacher, and the coin
 * hold commits in the same transaction as the booking.
 */
export async function POST(request: NextRequest) {
  const auth = await requireMobileAuth(request);
  if (!auth.ok) return auth.response;

  if (exceedsMaxBodySize(request)) {
    return NextResponse.json({ message: "Request body too large." }, { status: 413 });
  }

  const studentId = auth.user.id;

  const isLimited = await rateLimitRedis(studentId, "mobile-book-class", {
    windowMs: 60_000,
    max: 10,
  });
  if (isLimited) {
    return NextResponse.json(
      { message: "Too many booking attempts. Please wait a minute." },
      { status: 429 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
  }

  const parseResult = CreateBookingRequestSchema.safeParse(rawBody);
  if (!parseResult.success) {
    return NextResponse.json(
      { message: "Validation error", errors: parseResult.error.issues },
      { status: 400 }
    );
  }

  const { teacherId, slotStart, durationMinutes } = parseResult.data;

  try {
    const start = new Date(slotStart);
    if (isNaN(start.getTime()) || start < new Date()) {
      return NextResponse.json(
        { message: "Booking start time must be in the future." },
        { status: 400 }
      );
    }
    const end = new Date(start.getTime() + durationMinutes * 60 * 1000);

    const booking = await db.$transaction(
      async (tx) => {
        // 1. Check teacher validity
        const teacher = await tx.teacherProfile.findUnique({
          where: { userId: teacherId },
          include: { rates: true },
        });

        if (!teacher || teacher.status !== "APPROVED") {
          throw new Error("TEACHER_NOT_AVAILABLE");
        }

        // 2. Determine coin price (default 500 coins per hour)
        const hourlyRateRow =
          teacher.rates?.find((r) => r.type === "HOURLY") ?? teacher.rates?.[0];
        // Rates are minor units (paise) of the teacher's currency; 1 coin = ₹1.
        const totalCost =
          hourlyRateRow && Number(hourlyRateRow.amount) > 0
            ? classPrice(
                {
                  type: "HOURLY",
                  amount: await rateInInrPaise({
                    amount: Math.round(Number(hourlyRateRow.amount)),
                    currency: hourlyRateRow.currency,
                  }),
                },
                durationMinutes
              )
            : Math.round((500 * durationMinutes) / 60);

        // 3. Balance check. Read from the materialised CoinAccount rather
        //    than summing the user's entire CoinTransaction history — that
        //    scan grew without bound and, because metered billing writes
        //    several rows per class, would have grown much faster.
        //
        //    The authoritative check is the conditional UPDATE inside
        //    holdCoinsForSession() below; this one exists to fail fast with a
        //    useful message before a booking row is created.
        const balance = await getCoinBalance(studentId, tx);
        if (balance.balance < totalCost) {
          throw new InsufficientCoinsError(totalCost, balance.balance);
        }

        // 4. The teacher must be free. Checked under the calendar lock so two
        //    concurrent requests cannot both see an empty slot.
        await lockTeacherCalendar(tx, teacherId);
        await expireLapsedHolds(tx, teacherId, new Date());

        // The teacher decides when they teach. This endpoint lets the app pick
        // its own start and length, so the time is judged by the same engine
        // as the web booking: open hours, no block, notice, window, buffer.
        const dayKey = localDateKey(start, "UTC");
        const fresh = await loadAvailability(tx, teacherId, {
          fromDate: addDaysToDateKey(dayKey, -1),
          toDate: addDaysToDateKey(dayKey, 1),
          now: new Date(),
        });
        if (!fitsOpenTime(toEngineInput(fresh, new Date()), start, durationMinutes)) {
          throw new BookingError("SLOT_TAKEN", SLOT_GONE_MESSAGE, 409);
        }
        await assertTeacherFree(tx, teacherId, start, end);

        // 5. Calculate platform commission
        const commissionPct = PLATFORM_COMMISSION_PCT;
        const commissionAmount = Math.round((totalCost * commissionPct) / 100);
        const teacherEarnings = totalCost - commissionAmount;

        // 6. Create booking
        const newBooking = await tx.booking.create({
          data: {
            studentId,
            teacherId,
            type: "HOURLY",
            status: "CONFIRMED",
            amountPaid: totalCost,
            commissionPct,
            commissionAmount,
            teacherEarnings,
          },
          include: {
            teacher: { select: { name: true, avatarUrl: true } },
            student: { select: { name: true } },
          },
        });

        // 7. Create scheduled session
        const session = await tx.classSession.create({
          data: {
            bookingId: newBooking.id,
            scheduledStart: start,
            scheduledEnd: end,
            status: "SCHEDULED",
          },
        });

        // Record the class in the slot ledger, which the database uses to
        // refuse overlapping bookings outright.
        const reservationId = await mirrorConfirmedSlot(
          tx,
          {
            teacherId,
            studentId,
            start,
            end,
            bookingType: "HOURLY",
            rateId: null,
            durationMinutes,
            coins: totalCost,
            bookingId: newBooking.id,
            sessionId: session.id,
          },
          new Date()
        );
        await recordScheduleEvent(tx, {
          kind: "CONFIRMED",
          teacherId,
          studentId,
          reservationId,
          bookingId: newBooking.id,
          sessionId: session.id,
          toStart: start,
          actor: "STUDENT",
          detail: "MOBILE",
        });

        // 8. Reserve the coins. Coins are not spent here — they are charged
        //    only for minutes actually taught. Held inside this transaction so
        //    a booking never exists without its billing row.
        await holdCoinsForSession(
          {
            classSessionId: session.id,
            studentId,
            teacherId,
            heldCoins: totalCost,
            durationMinutes,
          },
          tx
        );

        return { newBooking, session, totalCost };
      },
      { timeout: 15000 }
    );

    const responsePayload: BookingDetail = {
      id: booking.newBooking.id,
      sessionId: booking.session.id ?? null,
      teacherId: booking.newBooking.teacherId,
      teacherName: booking.newBooking.teacher.name,
      teacherAvatarUrl: booking.newBooking.teacher.avatarUrl ?? null,
      studentId: booking.newBooking.studentId,
      studentName: booking.newBooking.student.name,
      slotStart: booking.session.scheduledStart.toISOString(),
      slotEnd: booking.session.scheduledEnd.toISOString(),
      status: "CONFIRMED",
      coinCost: booking.totalCost,
      meetingUrl: null,
      createdAt: booking.newBooking.createdAt.toISOString(),
    };

    const validated = BookingDetailSchema.parse(responsePayload);
    // The slot is taken: web students' cached date and slot lists must not offer it.
    void invalidateCache(`availability:${teacherId}`);
    return NextResponse.json(validated, { status: 201 });
  } catch (error) {
    if (error instanceof InsufficientCoinsError) {
      return NextResponse.json(
        { message: error.message, required: error.required, available: error.available },
        { status: 400 }
      );
    }
    if (error instanceof BookingError) {
      return NextResponse.json({ message: error.message }, { status: error.httpStatus });
    }
    if (isOverlapViolation(error)) {
      return NextResponse.json({ message: SLOT_GONE_MESSAGE }, { status: 409 });
    }
    if (error instanceof Error && error.message === "TEACHER_NOT_AVAILABLE") {
      return NextResponse.json({ message: "Teacher not found or not available." }, { status: 404 });
    }
    requestLogger(request).error("[Mobile API] Booking error", { error });
    return NextResponse.json({ message: "Failed to create booking." }, { status: 500 });
  }
}
