# 02 — Cross-Portal Connectivity Audit (Phase 2)

> **Re-baseline (restart requested after admin-portal changes), 2026-12-08.** Re-checked against HEAD `44b6141` (final `d5bc6ec`): backend code is unchanged since the first pass (147/147 route files identical, schema, migrations, packages and Server Actions unchanged); the admin changes are UI/performance only. Status after Phase 13: **F-2.1 partly fixed** (the Server Action path the admin UI uses is now validated, audited and revokes sessions on reject; the teacher-web `api/admin/teachers/[id]` copy and the policy question remain), **F-2.2 improved** (audit + refresh revocation; ≤15-min access-token window remains), **F-2.4 fixed** (validation + audit; earnings link still missing), **F-2.5 fixed**. F-2.3, F-2.6, F-2.7 open. See doc 13.

Branch: `final-backend-audit` · Date: 2026-12-08
Method: static code inspection plus a per-model read/write matrix built by grepping `db.<model>.<op>` per app. **No runtime or DB-backed verification was possible** (no safe test DB; see 01 §5). Every item is therefore **static finding, not reproduced** unless stated.

Evidence legend: **[V]** read in source this session. **[H]** inferred or heuristic.

## 0. How portals are actually connected

Portals never call each other. The only coupling is **rows in the shared Postgres DB** and shared package code (`@repo/live-classes`, `@repo/database`). A "cross-portal workflow" is therefore a write by one app that another app later reads. The matrix below shows who writes what [V, grep counts are indicative: helper functions and `tx.` calls in packages are counted under "pkg"].

| Model | Admin writes | Student-web writes | Teacher-web writes | Shared pkg writes | Comment |
|---|---|---|---|---|---|
| User | create, update | update | create ×17, update ×13 | – | Both student **and** teacher registration live in **teacher-web** |
| StudentProfile | update (status) | update | update ×4, updateMany | – | |
| TeacherProfile | update ×3 (status) | none | update ×5, updateMany ×2 | – | |
| TeacherDocument | update (status) | none | createMany ×2 | – | |
| **Interview** | none | none | none | – | **Never written anywhere** |
| Booking | none | create | none | 4 (`live-classes`) | Student creates, teacher reads (11 reads) |
| ClassSession | update | update ×2, create | none | 17 | |
| Payment / PaymentOrder / Invoice | none | none | none | 7 / 2 / 5 | Only `@repo/live-classes` writes money tables |
| CoinTransaction / CoinAccount | none (via `coin-adjustments.ts` → ledger) | none | none | ledger | |
| Payout | create, update ×2 | none | none | – | Teacher only reads |
| ChatMessage | none | create | create ×2 | – | |
| Notification | create ×2 | create, updateMany ×3 | create, updateMany ×4 | 1 | |
| Complaint | update | create | create | – | |
| Review | none | none | none | – | **No app writes reviews** (read-only everywhere) |
| **NotificationTemplate**, **CmsContent** | none | none | none | – | Read-only or unused |
| Coupon | none | none | none | – | Admin page reads only; nothing consumes coupons in the apps |
| Language / Course | create, update | none | none | – | Admin-managed catalog only |

## 1. Teacher ↔ Student

The only real teacher↔student relationship is a **Booking** (and its `ClassSession`s), plus **chat** gated on a booking.

| Workflow | Result | Evidence |
|---|---|---|
| Teacher discovery (student sees only approved teachers) | **PASS (static)**. Consistent in all four read paths. | `status: "APPROVED"` in `student-web/lib/discover-query.ts:79`, `v1/teachers/route.ts:41`, `teacher-web/api/students/discover/route.ts:69`, and a re-check in `live-classes/booking.ts:282` for the booking itself. |
| Student books a class → teacher sees it | **PASS (static)**. Booking and session are created in one `$transaction`, with a per-teacher calendar lock and free-slot assertion. | `live-classes/booking.ts:324-345`; teacher-web reads Booking 11× (schedule, dashboard, students). |
| Booking ownership (a student cannot book on behalf of another) | Student id comes from the verified token (`auth.user.sub`) [V in classes route]; per-endpoint review in Phase 4/5. | |
| Chat: only booked pairs can talk | **PASS for student→teacher send** (`booking.findFirst({studentId, teacherId})` guard). Teacher→student guard not yet read [H]. | `student-web/api/students/chat/[teacherId]/route.ts:45` |
| Teacher updates availability → student sees slots | Teacher writes `AvailabilitySlot` (delete+createMany) and `TeacherRate` (upsert) from teacher-web. Student discovery reads them. Race between delete and createMany during a student's slot read not checked [H]. | matrix |
| Live class join (both sides) | Token routes exist on both apps. `live-classes/access.ts` checks booking/session status and the join window, but **never checks the teacher's or student's account status** (see F-2.1). | `access.ts:167-173` |
| Reviews | **Gap**: `Review` rows are read by admin and teacher-web, but **no app creates one**. Teacher ratings can only come from seed or manual SQL. | matrix |
| Assignments, assessments, enrollments, lessons, progress, AI | **NOT APPLICABLE — not implemented** | 01 §3a |

## 2. Admin ↔ Teacher

| Workflow | Result | Notes |
|---|---|---|
| Teacher registration → profile | Implemented in teacher-web (`api/auth/register/teacher`, onboarding, documents `createMany`). Runtime not tested. | |
| Teacher approval / rejection | **Three divergent implementations** (F-2.1). | |
| Interview scheduling | **Not implemented.** `VerificationStatus.INTERVIEW_SCHEDULED` and the `Interview` table exist and an admin button can set the status, but nothing creates an `Interview` row or `meetingLink`. | matrix |
| Suspension / deactivation of a teacher | **No SUSPENDED state exists for teachers.** The admin UI labels `REJECTED` as "suspended" (`teachers/[id]/actions.ts` filter map). Rejecting an approved teacher flips `status` but does not stop them from logging in or from honouring existing bookings (F-2.1). | |
| Payouts | Admin creates `Payout` rows by hand (`createPayout` server action). Nothing links a payout to the bookings or earnings it covers (F-2.4). | |
| Admin announcements → teachers | **Not implemented** (F-2.3). | |
| Admin action audit trail | Partial. `auditLog()` is called in the admin API route; the Server Actions read do not call it (F-2.1). | |

## 3. Admin ↔ Student

| Workflow | Result | Notes |
|---|---|---|
| Student registration | Handled by teacher-web (`api/auth/register/student`); student-web has **no register route** [V route list]. | Cross-app dependency: the student portal cannot onboard a user on its own. |
| Suspend / block a student | `updateStudentStatus` writes `StudentProfile.status`. Enforced at **login, refresh, silent-refresh and mobile login/refresh** in student-web and at refresh/silent-refresh in teacher-web [V]. **Not re-checked per request**: `requireAuth` only verifies the JWT, so a signed-in student keeps API access until the access token expires (**≤15 min**, `ACCESS_TOKEN_TTL_SECONDS`). Bookings, wallet debits and live tokens in that window are allowed. Refresh sessions are not revoked by the action. | F-2.2 |
| Student self-deletion | `request-deletion` sets status `SUSPENDED` (soft). No data purge path. Retention policy undefined. | |
| Admin coin adjustments | Go through the ledger with idempotency key and write a notification (`coin-adjustments.ts:157`). **PASS (static).** | |
| Admin announcements → students | **Not implemented** (F-2.3). | |

## 4. Three-way workflows

| Workflow | Result |
|---|---|
| Admin approves teacher → can operate → students can discover | **Approve path works** (status flip is the only gate and discovery and booking both filter on it). **Reverse path (reject/suspend) does not stop an already-approved teacher's existing sessions or logins** (F-2.1). |
| Teacher/student class → admin monitors | Admin has Classes, Live Ops (rooms, kick, end, costs), Recordings, Reviews, Payments, Invoices pages reading the same tables. **PASS (static)** for read visibility. Several admin lists are unbounded (see 03 §5). |
| Admin suspends account → affected workflows safe | **FAIL (static)**: see F-2.1 and F-2.2. |
| Admin announcement → audiences | **NOT IMPLEMENTED.** |
| Student AI assessment → student/teacher/admin | **NOT APPLICABLE.** |

## 5. Findings (all static, unreproduced)

### F-2.1 HIGH — Teacher suspension/rejection is not enforced, and admin approval has three inconsistent implementations
- **Paths** [V]:
  1. `admin-panel/(dashboard)/teachers/[id]/actions.ts → updateTeacherStatus` (**the one the UI uses**): any status → any status, `requirePermission("teachers:manage")` only. **No audit log, no runtime validation of the `status` argument, no session revocation, no transition rule.**
  2. `admin-panel/api/teachers/[id]/route.ts` (PATCH): validated with Zod, PENDING→APPROVED/REJECTED only, audit logged, revokes sessions on REJECTED. **Not called by the admin UI** (only referenced in comments/validators).
  3. `teacher-web/api/admin/teachers/[id]/route.ts`: `requireAuth("ADMIN")`, any of APPROVED/REJECTED/PENDING, **no audit log**.
- **Enforcement gap** [V]: nothing in teacher-web's `requireAuth` (token only), refresh, or silent-refresh checks `teacherProfile.status` (the refresh routes check only `studentProfile.status`). `live-classes/access.ts` checks booking and session state only. So a REJECTED teacher can keep logging in, using the 7-day refresh cookie, joining and teaching booked classes, and receiving payouts.
- **Impact**: the admin's control over teacher access is cosmetic after approval; admin actions are untraceable on the path actually used.
- **Proposed fix (Phase 13)**: one shared `setTeacherStatus()` service in `@repo/database` or `live-classes` with a transition table, mandatory audit entry and session revocation. Admin Server Action and both APIs call it. Check teacher status in teacher token refresh and at `access.ts`. Needs the user's decision on whether REJECTED should cancel or refund future bookings.

### F-2.2 MEDIUM — Student suspension has a ≤15-minute window and no refresh revocation
`updateStudentStatus` (Server Action) neither audits nor revokes refresh sessions, and `requireAuth` does no DB check. Refresh is blocked, so the exposure is bounded by the access-token TTL. Fix: reuse the shared status service and revoke sessions. For money-moving endpoints (booking, wallet, payments) add a cheap status check.

### F-2.3 MEDIUM — "Announcements / notifications" feature is a stub
`admin-panel/(dashboard)/notifications/page.tsx` lists `NotificationTemplate` rows; the "New Notification" button has no handler; no code writes `NotificationTemplate` or sends to an audience; `lastSentAt` is never updated. The only admin-originated notification is the coin-adjustment one. If product expects announcements, this is a missing feature. Otherwise remove the dead UI. Needs the user's decision.

### F-2.4 MEDIUM — Payout creation is unvalidated and unlinked to earnings
`createPayout(teacherId, amount, note)`: no integer or positive check, no maximum against unpaid `Booking.teacherEarnings`, no audit log, status hard-coded `PAID`, and `Payout` has no relation to the bookings it settles, so a teacher can be paid twice for the same earnings with nothing to detect it. Permission-gated (`coins:adjust`), so the actor is trusted, but accidental errors are unrecoverable. Fix: validate input, record audit, and add a payout↔booking link (schema change needs migration approval).

### F-2.5 LOW — Latent bug: `invalidateAllUserSessions` also destroys the acting admin's own session
`admin-panel/lib/session.ts:60-63` revokes the target user's refresh sessions, then calls `destroySession()`, which clears the **current request's** cookies, i.e. the admin's. It only runs in the unused API path (F-2.1 #2), so it is dormant; it would log the admin out the moment that route (or a fixed Server Action reusing it) is used.

### F-2.6 LOW — Dead or orphan features
`Interview` (never written), `CmsContent` (never read or written), `Coupon` (admin list only; no checkout consumes it), `Course.teacherIds`/`Course` (admin-only catalog, unused by student or teacher flows), `Review` (never created). Decide per item: build, or remove from the schema in a later cleanup. None blocks release.

### F-2.7 INFO — Student registration depends on teacher-web
Student sign-up, email OTP and OAuth live only in teacher-web. If teacher-web is down or deployed on another origin than expected, the student portal can sign in but not register. Confirm deployment topology.

## 6. Verified OK (static)
- Approved-only discovery and booking consistency (4 locations).
- Booking creation atomic with calendar lock; coin hold in the same ledger.
- Student suspension blocks login/refresh on web and mobile.
- Admin coin adjustments are idempotent and notify the user.
- Chat send requires an existing booking (student side).

## 7. Not verifiable now
Everything runtime: actual cross-portal visibility after a write, notification delivery, read/unread sync, concurrent joins. **BLOCKED** pending a test DB (01 §5).
