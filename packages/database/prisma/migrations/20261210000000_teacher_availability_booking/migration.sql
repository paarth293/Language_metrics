-- Teacher availability and slot booking.
--
-- Purely additive: five new tables, four new enums, one extension, one trigger
-- on ClassSession. No existing column is altered and no existing row touched,
-- so it can be applied to production without a data change.
--
--   TeacherSchedulePreference  per-teacher slot generation settings
--   AvailabilityException      one-off BLOCK / EXTRA / ONLY changes to a date
--   SlotReservation           temporary holds and the confirmed-class mirror
--   BookingScheduleEvent      append-only scheduling history
--
-- Double-booking protection lives HERE, not only in application code: the
-- exclusion constraint on SlotReservation makes Postgres refuse two active
-- (HELD or CONFIRMED) reservations for one teacher whose time ranges overlap.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CreateEnum
CREATE TYPE "AvailabilityExceptionKind" AS ENUM ('BLOCK', 'EXTRA', 'ONLY');
CREATE TYPE "SlotReservationStatus" AS ENUM ('HELD', 'CONFIRMED', 'RELEASED', 'EXPIRED');
CREATE TYPE "ScheduleEventKind" AS ENUM ('RESERVED', 'CONFIRMED', 'RELEASED', 'EXPIRED', 'CANCELLED', 'RESCHEDULED');

-- CreateTable
CREATE TABLE "TeacherSchedulePreference" (
    "teacherId" UUID NOT NULL,
    "classMinutes" INTEGER NOT NULL DEFAULT 60,
    "slotIntervalMinutes" INTEGER NOT NULL DEFAULT 60,
    "bufferMinutes" INTEGER NOT NULL DEFAULT 0,
    "minNoticeMinutes" INTEGER NOT NULL DEFAULT 120,
    "maxAdvanceDays" INTEGER NOT NULL DEFAULT 60,
    "maxBookingsPerDay" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeacherSchedulePreference_pkey" PRIMARY KEY ("teacherId"),
    CONSTRAINT "TeacherSchedulePreference_classMinutes_check" CHECK ("classMinutes" BETWEEN 15 AND 180),
    CONSTRAINT "TeacherSchedulePreference_slotInterval_check" CHECK ("slotIntervalMinutes" BETWEEN 5 AND 240),
    CONSTRAINT "TeacherSchedulePreference_buffer_check" CHECK ("bufferMinutes" BETWEEN 0 AND 120),
    CONSTRAINT "TeacherSchedulePreference_minNotice_check" CHECK ("minNoticeMinutes" BETWEEN 0 AND 20160),
    CONSTRAINT "TeacherSchedulePreference_maxAdvance_check" CHECK ("maxAdvanceDays" BETWEEN 1 AND 365),
    CONSTRAINT "TeacherSchedulePreference_maxPerDay_check" CHECK ("maxBookingsPerDay" IS NULL OR "maxBookingsPerDay" BETWEEN 1 AND 24)
);

CREATE TABLE "AvailabilityException" (
    "id" UUID NOT NULL,
    "teacherId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "kind" "AvailabilityExceptionKind" NOT NULL,
    "startMinute" INTEGER,
    "endMinute" INTEGER,
    "reason" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AvailabilityException_pkey" PRIMARY KEY ("id"),
    -- Minutes are both set (and in order) or both absent. Only a BLOCK may be
    -- absent: EXTRA and ONLY always name an interval.
    CONSTRAINT "AvailabilityException_minutes_check" CHECK (
      ("startMinute" IS NULL AND "endMinute" IS NULL AND "kind" = 'BLOCK')
      OR ("startMinute" IS NOT NULL AND "endMinute" IS NOT NULL
          AND "startMinute" >= 0 AND "endMinute" <= 1440 AND "startMinute" < "endMinute")
    )
);

CREATE TABLE "SlotReservation" (
    "id" UUID NOT NULL,
    "teacherId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "bookingType" "BookingType" NOT NULL,
    "rateId" UUID,
    "durationMinutes" INTEGER NOT NULL,
    "quotedCoins" INTEGER NOT NULL,
    "status" "SlotReservationStatus" NOT NULL DEFAULT 'HELD',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "studentTimeZone" TEXT,
    "bookingId" UUID,
    "sessionId" UUID,
    "confirmedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "releaseReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SlotReservation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SlotReservation_range_check" CHECK ("endAt" > "startAt"),
    -- The guarantee: one teacher, one stretch of time, one active owner.
    CONSTRAINT "SlotReservation_no_overlap" EXCLUDE USING gist (
      "teacherId" WITH =,
      tsrange("startAt", "endAt") WITH &&
    ) WHERE ("status" IN ('HELD', 'CONFIRMED'))
);

CREATE TABLE "BookingScheduleEvent" (
    "id" UUID NOT NULL,
    "kind" "ScheduleEventKind" NOT NULL,
    "teacherId" UUID NOT NULL,
    "studentId" UUID,
    "reservationId" UUID,
    "bookingId" UUID,
    "sessionId" UUID,
    "fromStart" TIMESTAMP(3),
    "toStart" TIMESTAMP(3),
    "actor" TEXT NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingScheduleEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AvailabilityException_teacherId_date_idx" ON "AvailabilityException"("teacherId", "date");
CREATE UNIQUE INDEX "SlotReservation_sessionId_key" ON "SlotReservation"("sessionId");
CREATE UNIQUE INDEX "SlotReservation_studentId_idempotencyKey_key" ON "SlotReservation"("studentId", "idempotencyKey");
CREATE INDEX "SlotReservation_teacherId_status_startAt_idx" ON "SlotReservation"("teacherId", "status", "startAt");
CREATE INDEX "SlotReservation_status_expiresAt_idx" ON "SlotReservation"("status", "expiresAt");
CREATE INDEX "SlotReservation_studentId_status_idx" ON "SlotReservation"("studentId", "status");
CREATE INDEX "BookingScheduleEvent_teacherId_createdAt_idx" ON "BookingScheduleEvent"("teacherId", "createdAt" DESC);
CREATE INDEX "BookingScheduleEvent_sessionId_idx" ON "BookingScheduleEvent"("sessionId");
CREATE INDEX "BookingScheduleEvent_reservationId_idx" ON "BookingScheduleEvent"("reservationId");

-- AddForeignKey
ALTER TABLE "TeacherSchedulePreference" ADD CONSTRAINT "TeacherSchedulePreference_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "TeacherProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AvailabilityException" ADD CONSTRAINT "AvailabilityException_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "TeacherProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SlotReservation" ADD CONSTRAINT "SlotReservation_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "TeacherProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SlotReservation" ADD CONSTRAINT "SlotReservation_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- A cancelled class gives its slot back no matter which code path cancelled it
-- (student, teacher, admin, refund): the release happens in the same
-- transaction as the status change, so the slot cannot stay blocked.
CREATE OR REPLACE FUNCTION "release_slot_reservation_on_cancel"() RETURNS trigger AS $$
BEGIN
  IF NEW."status" = 'CANCELLED' AND OLD."status" IS DISTINCT FROM 'CANCELLED' THEN
    WITH released AS (
      UPDATE "SlotReservation"
         SET "status" = 'RELEASED', "releasedAt" = NOW(), "releaseReason" = 'CLASS_CANCELLED', "updatedAt" = NOW()
       WHERE "sessionId" = NEW."id" AND "status" = 'CONFIRMED'
      RETURNING "id", "teacherId", "studentId", "bookingId", "startAt"
    )
    INSERT INTO "BookingScheduleEvent" ("id", "kind", "teacherId", "studentId", "reservationId", "bookingId", "sessionId", "fromStart", "actor", "detail")
    SELECT gen_random_uuid(), 'CANCELLED', r."teacherId", r."studentId", r."id", r."bookingId", NEW."id", r."startAt", 'SYSTEM', 'CLASS_CANCELLED'
      FROM released r;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ClassSession_release_slot_reservation"
  AFTER UPDATE OF "status" ON "ClassSession"
  FOR EACH ROW EXECUTE FUNCTION "release_slot_reservation_on_cancel"();
