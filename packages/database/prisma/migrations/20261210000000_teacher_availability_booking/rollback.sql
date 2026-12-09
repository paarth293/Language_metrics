-- Rolls back 20261210000000_teacher_availability_booking. Safe only while no
-- production traffic depends on the new tables; it drops their data.
DROP TRIGGER IF EXISTS "ClassSession_release_slot_reservation" ON "ClassSession";
DROP FUNCTION IF EXISTS "release_slot_reservation_on_cancel"();
DROP TABLE IF EXISTS "BookingScheduleEvent";
DROP TABLE IF EXISTS "SlotReservation";
DROP TABLE IF EXISTS "AvailabilityException";
DROP TABLE IF EXISTS "TeacherSchedulePreference";
DROP TYPE IF EXISTS "ScheduleEventKind";
DROP TYPE IF EXISTS "SlotReservationStatus";
DROP TYPE IF EXISTS "AvailabilityExceptionKind";
-- btree_gist is left installed: other objects may come to depend on it.
