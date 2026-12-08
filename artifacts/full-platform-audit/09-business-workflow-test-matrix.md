# 09 — Business Workflow Test Matrix (Phase 8)

> **Re-baseline (restart requested after admin-portal changes), 2026-12-08.** Re-checked against HEAD `44b6141` (final `d5bc6ec`): backend code is unchanged since the first pass (147/147 route files identical, schema, migrations, packages and Server Actions unchanged); the admin changes are UI/performance only. The workflow matrix is unchanged; the executed-results table below is the **first-pass** run. The restart re-ran everything: see doc 14 (1,448 passing before my changes, 1,502 after; all MOCKED; e2e NOT RUN).

Branch: `final-backend-audit` · Date: 2026-12-08

## 0. How to read this

The brief asks that every workflow be verified end to end (initial state → API → authz → service → DB → event → other portal → final state → error/retry) against real accounts and a test database. **No such environment exists yet** (the only known DB is production; no test accounts, doc 01 §5), so:

- **Static** = the code path was read and judged; it is **not** a test result.
- **MOCKED** = an existing automated test covers it, but against a fake DB / fake provider; real-DB behaviour is unproven.
- **BLOCKED** = needs a safe database, accounts, or provider access.
- **NOT RUN** = could be run, wasn't.
- **N/A** = the feature does not exist in this product.
- **GAP** = the workflow is expected but not implemented.
- No cell below says PASS for a runtime check, because none was performed against a real stack. Section 3 lists the one thing that *was* executed.

## 1. Workflow matrix

Legend for the columns: **Authz** = guard + ownership rule; **State** = DB writes; **Sync** = how the other portal(s) see it.

| # | Workflow (brief row) | Initiated by | Authz | State changes | Event / notification | Other-portal sync | Retry / failure behaviour | Automated coverage | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Teacher registration | Teacher (teacher-web) | public; per-IP limit; email OTP gate (Redis flag, in-memory fallback) | `AuthService.registerTeacher` creates `User`+`TeacherProfile`; documents via `onboarding` (`TeacherDocument.createMany`); DOB/age check (18+) at onboarding | verification email (Zoho/Resend); **no notification** | Admin sees `PENDING` teacher in `teachers` list | OTP attempt cap 5; Redis-down → in-process fallback only works on the same instance (LOW reliability) | route tests, register/onboarding tests (fake DB) | Static OK · **MOCKED** · runtime BLOCKED |
| 2 | Teacher approval | Admin | admin Server Action (`teachers:manage`), **or** admin API (PENDING only), **or** teacher-web admin route | `TeacherProfile.status` | **None** (no email/notification, `VERIFICATION_UPDATE` never emitted); no audit log on the action in use | Discovery/booking read `status=APPROVED` in 4 places → consistent | no transition rules; no session handling | admin route tests only for the API path | **Defect F-2.1** · **MOCKED** |
| 3 | Student registration | Student (**teacher-web** only) | public; limit; OTP/Redis flag | `registerStudent`: `User`+`StudentProfile`; level list validated in student-web copy only | verification email | Admin sees student; student-web login needs the account | same as 1 | register/student tests, `student-email-availability.spec.ts` (e2e, needs stack) | Static OK · **MOCKED** · e2e **NOT RUN** |
| 4 | Course creation → student discovery | Teacher | **GAP**: `Course` is admin-managed catalog only; teachers/students never read it | – | – | – | – | – | **N/A / GAP** |
| 5 | Course enrollment | Student | **N/A** (no enrollment model) | – | – | – | – | – | **N/A** |
| 6 | Assignment creation / submission / evaluation | Teacher / Student | **N/A** | – | – | – | – | – | **N/A** |
| 7 | Assessment completion & AI evaluation | Student | **N/A** (doc 07) | – | – | – | – | – | **N/A** |
| 8 | **Class booking** (the real core workflow; replaces rows 4–7) | Student | `requireAuth("STUDENT")`; student id from token; teacher must be `APPROVED` (`booking.ts:282`) | one `$transaction`: calendar lock, free-slot check, `Booking` CONFIRMED + `ClassSession`, coin `hold` via conditional UPDATE, `SessionBilling HELD` | **no notification** to teacher/student | Teacher dashboard/schedule/students read the booking on next poll (≤60 s) | insufficient coins → `InsufficientCoinsError`; double-submit guarded by idempotency key + calendar lock (reading) | `booking`/`book` tests (5 files, fake DB); `04-race` (**MOCKED**); e2e `booking-to-live-class.spec.ts` **NOT RUN** | Static OK · **MOCKED** · concurrency **BLOCKED** |
| 9 | Class cancel / reschedule | Student | owner check (`booking.studentId`), 12-h window, rate limit (student-web only, F-4.1) | cancel: `cancelBookingAndReturnCoins` in one transaction (hold released or refund), double-cancel rejected; reschedule updates session, keeps `originalStart` | **no notification** | teacher sees change on next poll | `BookingNotCancellableError` → 400 | cancel/reschedule tests (3 files) | Static OK · **MOCKED** |
| 10 | Class scheduling | Teacher | teacher availability + rates (teacher-web `schedule`/`profile`); slots written with `deleteMany`+`createMany` (atomicity unverified) | `AvailabilitySlot`, `TeacherRate` | – | students see slots through discovery | possible empty-calendar window if not in a transaction ([H]) | availability/profile tests | Static OK with caveat · **MOCKED** |
| 11 | **Live classroom participation** | Student + Teacher | `evaluateJoin`: participant of booking (role from booking, not claim), booking CONFIRMED, **paid**, within join window; token TTL ≤ class end; **no account-status check (F-2.1)** | `LiveParticipantSession` per connection (`participantSid` unique), `ClassSession` ONGOING/COMPLETED via LiveKit webhooks | LiveKit webhooks → settlement | teacher/student see participant state via LiveKit itself; admin Live Ops page reads rooms/costs | webhook retry on 5xx; **E-3: non-duplicate DB errors are acked and lost**; `reconcile-sessions` is the safety net | `live-classes`, `livekit`, `classroom` tests (32 files, fake DB/provider) | Static OK except E-3 · **MOCKED** · LiveKit E2E **BLOCKED** |
| 12 | Settlement / billing | System (webhook or cron) | n/a | measured minutes → `chargedCoins`, `refundedCoins`, `SessionBilling SETTLED`, coin capture/refund, `Booking COMPLETED`, teacher earnings and commission | notification only for refund-for-review | admin sees payments, billing review flag | idempotent claim; advisory-locked cron | `settlement`/ledger invariants tests (fake DB) | Static OK · **MOCKED** |
| 13 | Coin top-up (payment) | Student | auth; amount is server-derived package (`tier1`…) in `create-order` | `PaymentOrder` → webhook/verify → `Payment` SUCCESS, ledger credit with idempotency key, `Invoice` | invoice email; **no in-app notification** | wallet shows balance on next fetch; admin Payments page | signed webhook, replay window, conditional transitions, reconcile cron, `NEEDS_REVIEW` flag for mismatches | 43 payment-related test files incl. `tests/payment-security/*` (fake DB + fake Cashfree) | Static OK · **MOCKED** · sandbox test `07-payment-methods.sandbox.test.ts` **BLOCKED** (needs Cashfree creds) |
| 14 | Refund | Admin | `payments:refund` | `payment-refunds.ts` | **no notification** | – | webhook-confirmed completion | `08-refunds.test.ts` (**MOCKED**) | Static OK · **MOCKED** |
| 15 | Chat | Student ↔ Teacher | booking pair required both directions; rate limits (student-web copy) | `ChatMessage` (+90-day `autoDeleteAt`, never purged) | none | polling 10/30 s | 413/429/400 paths | 16 chat test files | Static OK · **MOCKED** |
| 16 | Complaint | Student / Teacher → Admin | auth; teacher-web copy **no rate limit/validation** (F-4.1) | `Complaint` (no FKs, D-1); admin updates status/notes | **no notification to complainant** | admin list; filter by status | – | **0 complaint tests** in the repo | Static · **no automated coverage** |
| 17 | Account suspension (student) | Admin | Server Action `students:manage` | `StudentProfile.status` | none | blocked at login/refresh (web + mobile); live API access persists ≤15 min; refresh sessions not revoked | – | login/refresh status tests (**MOCKED**) | **Partial: F-2.2** |
| 18 | Account suspension (teacher) / reactivation | Admin | `REJECTED` is the only "off" state | `TeacherProfile.status` | none | **not enforced anywhere after approval** (F-2.1) | – | – | **FAIL (static)** |
| 19 | Account reactivation (student) | Admin | same action → `ACTIVE` | status | none | next login works | – | – | Static OK |
| 20 | **Announcement** | Admin | **GAP** (stub UI) | – | – | – | – | – | **GAP (F-2.3)** |
| 21 | Payout | Admin | `coins:adjust` | `Payout` created `PAID`; no earnings linkage (D-4) | none | teacher sees payout list | no validation (F-2.4) | none for the action | **Defect (static)** |
| 22 | Invoice generation / email | System after payment; Admin resend | admin `invoices:manage`; owner-only download | `Invoice`, PDF in storage, `emailStatus/attempts` | email | user downloads own invoice | retry up to 5, `FAILED_EMAIL`, admin resend/sync | 5 invoice test files | Static OK · **MOCKED** |
| 23 | Admin coin adjustment | Admin | `coins:adjust` + TOTP only if enrolled (A-3) | ledger `ADJUSTMENT`, notification, same transaction, idempotent | in-app notification | user sees notice and balance | duplicate key → no double apply | `coin-adjustments` tests | Static OK · **MOCKED** |

## 2. Required test types (success / failure / duplicate / unauthorised / concurrent)

| Workflow family | Success | Failure | Duplicate | Unauthorised | Concurrent |
|---|---|---|---|---|---|
| Auth/registration | MOCKED | MOCKED (OTP caps, lockout) | MOCKED (email exists) | MOCKED | NOT RUN |
| Booking / cancel | MOCKED | MOCKED | MOCKED (idempotency) | MOCKED | **BLOCKED** (needs real Postgres) |
| Payments / webhooks | MOCKED | MOCKED | MOCKED | MOCKED | **BLOCKED** (`04-race` uses a fake) |
| Live classroom | MOCKED | MOCKED | MOCKED (webhook dedupe) | MOCKED | **BLOCKED** |
| Admin status / payout | MOCKED (API path only) | partial | – | partial | – |
| Notifications | not applicable (not wired) | – | – | – | – |
| Complaints / payouts action | **no tests** | – | – | – | – |

## 3. What was actually executed in this phase

Existing automated suites that exercise these workflows were run to obtain real (but MOCKED) evidence. See §4 for the results. No Playwright e2e was run: it requires running web apps plus credentials and a database (`tests/e2e/*` and `tests/e2e/isolated/*` use `STUDENT_WEB_URL` and live logins).

## 4. Execution results

Executed 2026-12-08 from the repo root on Windows (Node via npm, vitest 4.1.11). Nothing was modified; no network or database was contacted (the suites use fakes). Raw output was captured outside the repo.

| Suite (command) | Files | Tests | Result | Class |
|---|---|---|---|---|
| `npm run test:payments` (`tests/payment-security`) | 25 passed | **217 passed, 2 skipped** | PASS | **MOCKED** (fake DB + fake Cashfree) |
| `@repo/livekit` | 3 passed | 46 passed | PASS | MOCKED (unit) |
| `@repo/database` | 4 passed | 19 passed | PASS | MOCKED (coin-ledger invariants, chat index migration text, retry, alerts: **not** against Postgres) |
| `@repo/live-classes` | 18 passed | 146 passed | PASS | MOCKED (settlement, booking, access, webhooks, invoices with fakes) |
| **Total executed** | **50 files** | **428 passed, 2 skipped, 0 failed** | | |

The 2 skipped are **not hidden passes**; both are gated on resources we don't have:
- `07-payment-methods.sandbox.test.ts`: live Cashfree **sandbox** (needs credentials) → **BLOCKED**.
- `10-db-integrity.test.ts`: read-only integrity checks against a **test database** (refuses a live DB by design: `skipIf(!testDb || isLiveDb(testDb))`) → **BLOCKED**. This is the ready-made harness for orphan/duplicate/ledger-drift checks once a safe DB exists (`payment-integrity.sql` alongside).

What this does and does not show: these 428 tests confirm the business rules encoded in the shared packages and the payment routes behave as the tests specify when the DB and providers are simulated. They do **not** prove real Postgres locking, real Cashfree/LiveKit behaviour, route-level behaviour of the two apps' UI, or any cross-portal visibility. In particular, the concurrency rows in §2 remain BLOCKED even though `04-race.test.ts` passed: it runs against a fake. Not executed in this phase: the per-app suites (`teacher-web`, `student-web`, `admin-panel`, `student-portal`, `classroom`, `ui`, …, ~190 further test files), Playwright e2e, the Python security suite, type-check, lint and production builds → doc 14 (Phase 11/14). The admin-panel suites are deliberately left for later because another agent is actively editing that app.

## 5. What would convert this matrix to real evidence
1. A disposable Postgres (local Docker, or a Supabase/Neon branch) with `prisma migrate deploy` applied, plus `.env.test` pointing at it. The repo already has `seed-demo-accounts.ts` and `db:seed` that could populate accounts there.
2. Seeded accounts: 2 students, 2 teachers (1 approved, 1 pending), 1 admin (with and without TOTP).
3. Run the three apps locally against that DB, then execute the Playwright specs plus a scripted API pass for rows 8, 9, 11–15, 17, 18, 21 and a concurrency pass (parallel `book`, parallel `cancel`, replayed webhook, double-spend) which are the highest-risk rows.
4. Only then upgrade cells from MOCKED/BLOCKED to PASS/FAIL.
