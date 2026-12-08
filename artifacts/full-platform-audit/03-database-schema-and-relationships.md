# 03 — Database Schema and Relationships (Phase 3)

> **Re-baseline (restart requested after admin-portal changes), 2026-12-08.** Re-checked against HEAD `44b6141` (final `d5bc6ec`): backend code is unchanged since the first pass (147/147 route files identical, schema, migrations, packages and Server Actions unchanged); the admin changes are UI/performance only. No schema or migration changed; every proposal here is still a proposal (none written or run). The `Payout` teacher-history index migration was already present.

Branch: `final-backend-audit` · Date: 2026-12-08
Source: `packages/database/prisma/schema.prisma` (997 lines, **37 models, 32 enums**, Postgres via Prisma 5.22, 13 migrations).
**Data-level checks (orphans, duplicates, EXPLAIN plans, index usage, row counts) are BLOCKED**: the only known DB connection is production, and running queries there was not authorised. Everything below is from the schema text and code, marked [V] (read) or [H] (inferred).

## 1. Entity map

```mermaid
erDiagram
  User ||--o| StudentProfile : "userId (cascade)"
  User ||--o| TeacherProfile : "userId (cascade)"
  User ||--o| AdminUser : "userId (cascade)"
  User ||--o| CoinAccount : "cascade"
  User ||--o{ CoinTransaction : "restrict"
  User ||--o{ Notification : "cascade"
  User ||--o{ ChatMessage : "sender/receiver"
  User ||--o{ Payment : ""
  User ||--o{ PaymentOrder : "restrict"
  User ||--o{ Invoice : "restrict"
  User ||--o{ LiveParticipantSession : "cascade"
  User ||--o{ DeviceToken : "cascade"
  User ||--o{ OAuthAccount : "cascade"
  User ||--o{ EmailVerificationCode : "cascade"
  User ||--o{ AdminAuditLog : "adminId"
  StudentProfile ||--o{ Booking : ""
  TeacherProfile ||--o{ Booking : ""
  Booking ||--o{ ClassSession : "cascade"
  Booking ||--o{ Payment : ""
  Booking ||--o| Review : "bookingId unique"
  ClassSession ||--o| SessionBilling : "restrict"
  ClassSession ||--o{ LiveParticipantSession : "cascade"
  TeacherProfile ||--o{ AvailabilitySlot : "cascade"
  TeacherProfile ||--o{ TeacherRate : "cascade"
  TeacherProfile ||--o{ TeacherDocument : "cascade"
  TeacherProfile ||--o{ Interview : "cascade"
  TeacherProfile ||--o{ Payout : ""
  Payment ||--o| Invoice : "restrict"
  Language ||--o{ Course : ""
```

Models with **no FK at all** (by design or by omission): `Complaint` (studentId, teacherId, bookingId, assignedTo are bare UUIDs), `WebhookEvent`, `LiveKitUsageDaily`, `PlatformSetting`, `Coupon`, `InvoiceSequence`, `NotificationTemplate`, `CmsContent`, `LoginAttempt` (adminUserId bare), `SecurityEvent` (actorUserId bare). `Course.teacherIds` is a `String[]` with no integrity. `CoinTransaction.classSessionId/bookingId` and `Payment.userId` etc. are noted below.

## 2. Model-by-model summary [V]

| Model | PK | Notable FKs / delete behaviour | Uniques | Indexes |
|---|---|---|---|---|
| User | uuid | – | email, username | createdAt, emailVerificationToken, passwordResetToken |
| StudentProfile | userId | User cascade | – | **none** (status, createdAt not indexed) |
| TeacherProfile | userId | User cascade | – | status; (language,status) |
| TeacherDocument | uuid | TeacherProfile cascade | – | **none on teacherId** |
| Interview | uuid | TeacherProfile cascade | – | **none on teacherId** |
| CoinTransaction | uuid | User **restrict** | idempotencyKey | (userId,createdAt), classSessionId, bookingId |
| CoinAccount | userId | User cascade | – | balance |
| AvailabilitySlot | uuid | TeacherProfile cascade | – | (teacherId,dayOfWeek) |
| TeacherRate | uuid | TeacherProfile cascade | (teacherId,type) | via unique |
| Booking | uuid | Student/Teacher profile (default restrict) | – | (studentId,status), (teacherId,status), status |
| ClassSession | uuid | Booking cascade | – | bookingId, scheduledStart, (status,scheduledStart), lkRoomName, recordingStatus |
| LiveParticipantSession | uuid | ClassSession, User cascade | participantSid | (classSessionId,role), (userId,joinedAt), leftAt |
| SessionBilling | classSessionId | all **restrict** | – | status, studentId, teacherId, requiresReview |
| WebhookEvent | uuid | – | (source,eventId) | (source,eventType,receivedAt) |
| Payment | uuid | User, Booking (default restrict) | gateway order id, gateway payment id | **status only; userId and bookingId unindexed** |
| PaymentOrder | uuid (table `RazorpayOrder`) | User restrict | orderId, paymentId | userId |
| Invoice | uuid | Payment, User restrict | invoiceNumber, orderId, paymentId | (userId,createdAt), status, emailStatus |
| Payout | uuid | TeacherProfile | – | status, createdAt, (teacherId,createdAt desc) |
| ChatMessage | uuid | User ×2 (no onDelete → restrict) | – | 4 composite indexes + autoDeleteAt |
| Review | uuid | Booking, Student, Teacher | bookingId | (teacherId,rating) |
| Notification | uuid | User cascade | – | (userId,isRead), (userId,createdAt desc) |
| AdminUser / AdminAuditLog / LoginAttempt / SecurityEvent | – | see §1 | AdminUser.email | LoginAttempt email, ip; SecurityEvent type, createdAt; **AdminAuditLog none** |
| Language / Course / Coupon / CmsContent / NotificationTemplate / PlatformSetting / Complaint / DeviceToken / OAuthAccount / EmailVerificationCode | – | see §1 | code/slug/token as applicable | see schema |

## 3. Relationship integrity findings (static)

| ID | Sev | Finding |
|---|---|---|
| D-1 | MEDIUM | **`Complaint` has no foreign keys** (`studentId`, `teacherId`, `bookingId`, `assignedTo`). Orphans and cross-user references can't be prevented by the DB. Indexed only on `status` and `ticketNumber`, so "complaints for this student/teacher/booking" is a seq scan [H]. Fix: add relations (`onDelete: SetNull`) plus indexes in a migration (needs approval; first check existing rows for orphans, BLOCKED). |
| D-2 | MEDIUM | **`Payment.userId` and `Payment.bookingId` are unindexed FKs.** Postgres doesn't auto-index FKs. Any "payments for user/booking" lookup and FK-restrict checks on User/Booking deletes scan the table. `Payment` is also summed by `status` + `createdAt` in admin analytics (`createdAt >= 10 days ago`), where the only index is `status`. Candidates: `(userId, createdAt)`, `(bookingId)`, `(status, createdAt)`. Confirm with EXPLAIN before adding (BLOCKED). |
| D-3 | LOW | Unindexed FK columns: `TeacherDocument.teacherId`, `Interview.teacherId`, `Review.studentId`, `DeviceToken.userId` (push fan-out by user [H]), `AdminAuditLog.adminId` and `createdAt` (admin Security page lists logs, unindexed ordering). Small tables today; add when row counts justify. |
| D-4 | MEDIUM | **No ledger link between `Payout` and earnings.** `Booking.teacherEarnings` is the source; `Payout` has `periodStart/periodEnd` and `amount` only. Nothing prevents paying the same earnings twice or paying more than owed (see F-2.4). |
| D-5 | LOW | `Course.teacherIds String[]` cannot be integrity-checked or indexed; `Course` has no consumer outside admin. Decide to relate (join table) or drop. |
| D-6 | LOW | Two credential stores: `User.passwordHash` and `AdminUser.passwordHash`; an admin has both a `User(role=ADMIN)` and an `AdminUser` row linked by `userId`. Risk is a mismatch (a `User` ADMIN without `AdminUser`, or the reverse). `teacher-web` has a `/admin` route group gated on `role === "ADMIN"` (`proxy.ts:261`), so such a user can reach teacher-web admin pages. Needs a consistency check query when a DB is available. |
| D-7 | LOW | `StudentProfile.status`/`TeacherProfile.status` are not constrained to be coherent with `User.role` (e.g. a `User(role=TEACHER)` with no `TeacherProfile`). Registration paths create both [H]; confirm in a transaction. |
| D-8 | INFO | Legacy names: `Payment.gatewayOrderId @map("razorpayOrderId")`, `PaymentOrder @@map("RazorpayOrder")`, check constraint `RazorpayOrder_status_check`. Cosmetic. |
| D-9 | INFO | Money columns are `Int` (minor units/coins), consistent. Currency lives on `TeacherRate.currency`, `PaymentOrder.currency`, `Invoice.currency`, `StudentProfile.preferredCurrency`; `Booking.amountPaid` has **no currency column** (implicitly coins/INR) [V]. Confirm that all `Booking.amountPaid` values are coins. The recent commits on this branch fix exactly this class of bug in teacher-profile display. |
| D-10 | LOW | Retention: `ChatMessage.autoDeleteAt` is set to now+90 days on every send (`student-web/.../chat/[teacherId]/route.ts:194`, teacher-web `:145`), but **no code in apps/ or packages/ ever deletes `ChatMessage` rows** (the write matrix shows `create` only) and no cron route exists for it. [V by grep, not by running] The 90-day policy is therefore not enforced and the table grows without bound. The `autoDeleteAt` index is unused by any purge. Student "deletion" only sets `SUSPENDED`, so there is no PII erasure. |

Delete-behaviour assessment: money and ledger tables (`CoinTransaction`, `SessionBilling`, `Invoice`, `PaymentOrder`) are **RESTRICT**, which is correct for financial retention. `Booking → ClassSession` cascades, but `SessionBilling → ClassSession` is RESTRICT, so a booking delete with a billing row is blocked by design. `User` delete cascades to `StudentProfile`/`TeacherProfile`, whose bookings then restrict it. Net effect: users with any booking cannot be hard-deleted, so "deactivation" is the only path, which matches what code does.

## 4. Concurrency, atomicity, idempotency [V]

| Area | Result | Evidence / caveat |
|---|---|---|
| Coin debit | **Sound.** Single conditional `UPDATE … WHERE balance >= amount RETURNING`, no read-modify-write race. | `coin-ledger.ts:265-274` |
| Duplicate coin credits / refunds | Idempotency key is `@unique`; `alreadyApplied()` is a fast path, with the unique index as the real guard. In a `$transaction` a concurrent duplicate raises `P2002` and **rolls the whole transaction back**. No `P2002` handling in the ledger, so a duplicate surfaces as an error rather than a silent no-op [H]; safe, not graceful. | `coin-ledger.ts:125-142` |
| Booking | Creates `Booking`+`ClassSession` in one `$transaction` with `lockTeacherCalendar` + `assertTeacherFree`. The **balance pre-check happens before the transaction** (`getCoinBalance` then `$transaction`), but the real guard is the conditional UPDATE inside the hold. | `booking.ts:318-345` |
| Duplicate demo booking | `assertDemoAvailable` inside the transaction. | `booking.ts` |
| Webhook replay | `WebhookEvent (source,eventId)` unique with `processedAt`. | schema |
| Payment order/payment ids | `@unique` on order and payment ids. | schema |
| Review duplicates | `bookingId @unique`. | schema |
| Availability rewrite | teacher-web does `deleteMany` + `createMany` for slots; if not in a transaction a student could see an empty calendar mid-write [H, check]. | |
| Concurrent live join | `participantSid @unique` is the idempotency anchor. | schema |
| Payout double-pay | **Not protected** (D-4). | |

Runtime race tests (parallel debits, double booking, double webhook) are **NOT RUN**. The repo has `tests/payment-security/04-race.test.ts`, `packages/database/src/coin-ledger.invariants.test.ts` and `10-db-integrity.test.ts`, which run against a **fake DB**; those results will be reported as MOCKED in doc 14, not as DB evidence.

## 5. Query-pattern and performance observations (static)

| ID | Sev | Finding |
|---|---|---|
| Q-1 | MEDIUM | **Unbounded admin list queries with joins**: `classes/page.tsx` (`booking.findMany` + `include student, teacher, sessions`, no `take`), `payouts/page.tsx` (+ `include teacher`), also flagged by a rough scan, unconfirmed [H]: `invoices`, `complaints` (2 queries), `security`, `analytics` and `lib/analytics.ts` (two, one pulling every successful payment from the last 10 days into memory). These grow with the table and will degrade as bookings grow. Fix: add cursor/offset pagination (`payments/page.tsx` already paginates, so there's a pattern to follow). |
| Q-2 | LOW | `analytics`: `payment.aggregate({status:SUCCESS})` is duplicated twice in the same `Promise.all` (`lib/analytics.ts:27-28`) and again in `analytics/page.tsx:44`. Harmless but redundant. |
| Q-3 | INFO | `topTeachers` orders `teacherProfile` by `reviews._count desc`, a correlated count per teacher. Fine at small scale; revisit if teachers > ~10k. |
| Q-4 | INFO | Connection pooling: `DATABASE_URL` + `DIRECT_URL` (pooler + direct), `isTransientDbError` and `retry` exist in `packages/database`. Pool sizing for serverless not yet reviewed (Phase 9/12). |

No before/after timings exist yet. Per the rules, no performance claim will be made without measurement; index additions are **proposals pending EXPLAIN on a non-production copy**.

## 6. Migrations [V]
`migrations/` has a baseline `0_init` plus 12 dated migrations (latest `20261207000000_payout_teacher_created_idx`). Chat indexes are created `CONCURRENTLY` per comments. **Schema/migration drift check (`prisma migrate diff`) needs a shadow DB: NOT RUN**, and per the standing rule it must never use the production URLs. The chat index migration has a unit test (`chat-indexes.migration.test.ts`).

## 7. Summary counts
Models 37 (all inspected). Relations inspected: all `@relation` declarations. FK-less reference columns: 6 (`Complaint` ×4, `LoginAttempt.adminUserId`, `SecurityEvent.actorUserId`) plus `Course.teacherIds`. Orphans/duplicates found: **0 verified, not checkable (BLOCKED)**. Missing-index candidates: 3 medium (Payment ×2 patterns, Complaint) and ~5 low. Unbounded queries: 2 confirmed, ~7 suspected.

## 8. Proposed Phase 13 actions from Phases 2–3 (nothing applied yet)
1. Shared `setTeacherStatus` / `setStudentStatus` service: transition rules, audit log, session revocation, status check at token refresh and live access. (F-2.1, F-2.2)
2. Validate and audit `createPayout`; design payout↔booking linkage. (F-2.4, D-4)
3. Paginate `classes` and `payouts` admin lists; verify the other suspected ones. (Q-1)
4. Migration proposal (**requires approval, not applied**): `Complaint` FKs + indexes, `Payment (userId, createdAt)`, `(bookingId)`, `(status, createdAt)`.
5. Decide on stub features: announcements, interviews, coupons, CMS, reviews, `Course.teacherIds`.
