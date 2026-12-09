# Teacher availability and smart class booking: final report

Branch `booking`. Verified 2026-12-09.

## 1. Architecture

One pure availability engine (`packages/live-classes/src/availability.ts`) decides which slots exist. The student date picker, slot list, reservation, payment confirmation, reschedule, the mobile booking route and the teacher's conflict warning all call it, so they cannot disagree.

```
Teacher sets hours/exceptions ─► availability-data (one JSON round trip) ─► engine ─► dates / slots
Student: choose type ─► date ─► slot ─► RESERVE (hold 10 min) ─► PAY (confirm) ─► class booked
                                          │                          │
                          lock teacher calendar + engine re-check    coins held, booking + session,
                          + EXCLUDE constraint (HELD/CONFIRMED)      slot ledger CONFIRMED, events, notifications
```

* **Single source of truth.** Every instant comparison is on `Date` values; formatted strings are never compared.
* **Time zones.** Everything is stored in UTC with IANA zones (teacher zone on `TeacherProfile.timeZone`, student zone sent per request). Slots are bucketed by the student's calendar date. DST is handled by `zonedToUtc`/`wallClock`, tested around spring-forward and fall-back.
* **Shared UI.** `packages/ui/src/booking/BookingFlow.tsx` is used by both student-web and teacher-web's student portal.
* **Duplicated routes.** student-web and teacher-web both serve `/api/students/*`; the new route files are byte-identical.

## 2. Teacher side

New page `/teacher/availability` (nav item "Availability") with three tabs:

* **Calendar and date changes**: month calendar showing open, booked, pending (held while a student pays) and blocked days, a day panel, and add/remove of date changes (block whole day, block hours, extra hours, different hours for that day, with Holiday/Leave/Other and a note).
* **Weekly hours**: per-day switch, any number of ranges per day (max 8), copy to weekdays, quick starts, time zone selector, overlap/order validation.
* **Booking preferences**: class length, start-time spacing, break between classes, minimum notice, booking window, daily cap.

Any change that would leave a booked class outside the new hours returns 409 `SCHEDULE_CONFLICT` with the classes. The UI shows them in a dialog; only "Keep the classes and save" repeats the request with `acknowledgeConflicts`. **A schedule edit never cancels or moves a class.**

Also: Schedule page shows blocked days, custom-hours days and pending holds for the week and links to Availability (the old drawer was removed); the profile page no longer edits hours (it used to overwrite the time zone with the browser's); Sessions page now shows duration and payment status.

## 3. Student side

`Book a class` replaced the `datetime-local` input with: **1** class type (Demo / Hourly / Course, prices unchanged) → **2** calendar with only available dates (student's zone) → **3** slot cards ("No available slots for this date. Please select another date." when empty) → summary (teacher, type, date, start, end, duration, coins, payment) → **Continue to payment** → hold countdown → **Pay N coins** → success screen. Handles slot-taken, hold expiry, insufficient coins (top-up link) and retries with an idempotency key.

Student reschedule dialog now lists only times the engine says are free (±60 min, 15-min steps) and is enabled in teacher-web as well. `GET /api/students/classes/[id]` returns class details with payment state.

## 4. Schema and migration

`packages/database/prisma/migrations/20261210000000_teacher_availability_booking` (additive; `rollback.sql` alongside):

| Table | Purpose |
|---|---|
| `TeacherSchedulePreference` | class length, interval, buffer, notice, window, daily cap |
| `AvailabilityException` | BLOCK / EXTRA / ONLY for a date, optional interval, reason, note |
| `SlotReservation` | HELD / CONFIRMED / RELEASED / EXPIRED, `expiresAt`, `idempotencyKey`, `sessionId` |
| `BookingScheduleEvent` | history: reserved, confirmed, expired, released, cancelled, rescheduled |

* `btree_gist` extension; CHECK constraints; **exclusion constraint** `EXCLUDE USING gist ("teacherId" WITH =, tsrange("startAt","endAt") WITH &&) WHERE status IN ('HELD','CONFIRMED')`.
* Trigger `release_slot_reservation_on_cancel`: any path that sets a `ClassSession` to CANCELLED (student, teacher, admin, refund) releases the slot and writes the event in the same transaction.
* Indexes: `(teacherId, status, startAt)`, `(status, expiresAt)`, `(studentId, status)`, unique `(studentId, idempotencyKey)`, unique `sessionId`, `AvailabilityException(teacherId, date)`.

**The migration is hand-written and has NOT been applied to production.** It was applied to a local scratch database only. It does not backfill existing sessions into the slot ledger (see Remaining issues).

## 5. APIs

Student: `GET teacher/[id]/availability/dates`, `GET teacher/[id]/availability/slots`, `POST teacher/[id]/reservations` (Idempotency-Key), `GET|DELETE reservations/[id]`, `POST reservations/[id]/confirm`, `GET classes/[id]`, `GET classes/[id]/reschedule-options`, `POST classes/[id]/reschedule`; the one-step `book` route now goes through the same engine.
Teacher: `GET|PUT /api/teachers/availability`, `PUT availability/preferences`, `POST availability/exceptions`, `DELETE availability/exceptions/[id]`; `GET /api/teachers/schedule` range response now includes `exceptions`, `holds`, `timeZone`; list response carries `paymentStatus`.
Mobile `POST /api/v1/bookings` now validates against the engine, locks, mirrors into the ledger and clears the slot cache.

## 6. Concurrency

Reserve and confirm run under `pg_advisory_xact_lock` on the teacher's calendar, re-check the engine on fresh data, and are backstopped by the exclusion constraint. Lapsed holds are expired lazily under the lock and by the reconcile cron. Confirm is idempotent. Proven by tests on real Postgres and over HTTP: 8 simultaneous reservations → 1 wins; 6 simultaneous one-step bookings → 1 wins; 4 simultaneous confirms → 1 booking, 1 charge; 6 students racing over HTTP → exactly 1 hold.

## 7. Payment

Coin prices, holds, charge-for-minutes-taught, teacher commission and refunds are the existing rules, unchanged. Price is recomputed server-side at confirm and never read from the request. Insufficient coins leaves the hold in place so a top-up can finish the same reservation.

## 8. Performance

The loader fetches weekly hours, exceptions, busy time and preferences in one JSON `$queryRaw` row (the pool is a single connection at roughly 230 ms a round trip, so round trips are the cost). Date and slot lists are cached 10 to 60 s per teacher and cleared on every write that changes availability (reserve, release, confirm, book, cancel, reschedule, mobile booking, any teacher edit). A cached answer is a convenience only; reservation re-checks the database.

## 9. Security

Teacher id always comes from the session; students are filtered by `studentId` (another student's reservation or class is a 404). Role checks on every route (401 unauthenticated, 403 wrong role). UUID checks, request-size limits, Redis rate limits on writes, strict validation of times, zones, dates and kinds, idempotency-key format. Tests verify authz over HTTP.

## 10. Test results (2026-12-09)

| Suite | Result |
|---|---|
| packages/live-classes (incl. real-Postgres suites) | 28 files, 315 tests pass |
| packages/ui | 10 files, 67 pass |
| packages/database (migration guards) | 6 files, 58 pass |
| apps/student-web | 64 files, 373 pass |
| apps/teacher-web | 98 files, 857 pass |
| **End to end** (real server + real Postgres, 11 steps) | 11 pass |
| Typecheck: live-classes, ui, student-portal, student-web, teacher-web | clean |
| ESLint: student-web, teacher-web | clean |

The end-to-end scenario: teacher sets Monday 9–12 and Tuesday 14–18 → student sees only those dates and slots → holds 9:00 → second student cannot see or reserve it → payment confirms once (4 simultaneous confirms) → teacher's schedule and sessions show it with student, time, duration and payment → student's class details show payment → blocking that day warns, keeps the class, closes the day, removal reopens it → cancelling releases the slot and refunds → race of 6 → 1 winner → unpaid hold expires and is offered again → auth/ownership/validation checks.
Run it with `apps/teacher-web/vitest.e2e.config.mts` (see the test header; it refuses any database not named `ledger_*`).

## 11. Production builds

`next build` succeeds for **teacher-web** and **student-web** (run with a scratch database and a throwaway key; production credentials were never used).

## 12. Backend audit

Checked and found correct: all new routes exist in both apps and are identical; every route authenticates and scopes by the session user; all cancel paths (student in both apps, teacher) clear the cache, and the trigger releases the slot for any cancel path including admin; indexes cover every new query. **One gap found and fixed:** mobile `/api/v1/bookings` did not clear the slot cache after taking a slot.

## 13. Remaining issues and risks

1. **Migration not applied to production.** Apply it deliberately, then deploy.
2. **No backfill.** Sessions booked before the migration have no ledger row, so they are protected by the calendar lock and the engine's busy check but not by the exclusion constraint. A one-off backfill would close this.
3. **Mobile app.** `/api/v1/bookings` now rejects times outside the teacher's availability, but the mobile UI still lets users propose any time; it needs the same date/slot picker (the dates/slots APIs are ready).
4. **Admin-side cancels** release the slot immediately (trigger) but the cached slot list can lag up to its TTL (10 s for slots).
5. The mobile and web booking paths both exist; the one-step `book` route remains for compatibility and uses the same engine.
6. Screenshots of the new teacher page were not taken (the scratch DB has no seeded demo data); the screens are covered by component tests.
