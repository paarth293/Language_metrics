# Teacher earnings, payout and 30% commission audit

Branch: `earning`. Scope: how a student's coins become a teacher's earnings, what the platform keeps, what teachers and admins see, and how a teacher gets paid.

## Read this first

1. **Apply the migration before deploying the code.** `20261209000200_teacher_earnings_ledger` is additive (one table, one enum, no existing table touched). Settlement, the teacher dashboard and the earnings endpoints read and write `TeacherLedgerEntry`. Without the table, settlement fails. Admin analytics tolerates a missing table; nothing else does. **It was applied to production on 2026-12-09**, on its own, through `prisma migrate deploy` run from a clean export of the committed migrations so the separate, unmerged `20261208000000_international_pricing_foundation` migration was not applied with it. The table is empty, the append-only trigger and all constraints are present, and nothing else changed. It is safe for the currently deployed code, which ignores the table; deploy this PR's code after it.
2. **Upcoming 20% bookings were restated to 30% (done, 2026-12-09).** A booking keeps the rate it was made at, so the 10 upcoming CONFIRMED bookings snapshotted at 20% (4 teachers, 1,845 coins) would have settled at 20%. On the owner's instruction they were restated with `--apply --restate-unsettled-commission`; teachers' expected earnings on them fell from 1,475 to 1,290 coins. All 11 upcoming bookings are now at 30% with no drift. Completed bookings were not touched. The flag stays off by default.
3. **No automatic release hold (owner decision, 2026-12-09).** A class's earnings are available for payout the moment it settles; nothing pays them automatically. An admin decides when to pay, normally at month end, by transferring the money outside the app and recording the reference. The audit had proposed a 24-hour hold; it was dropped. `availableAt` is still stored on every ledger row, so a hold can return without rewriting history. A refund after a payout writes a `REVERSAL` that can take a balance negative, shown as "overpaid".

## 1. Architecture (as found)

- Students buy coins through Cashfree (1 coin = ₹1). Booking a class places a hold on coins (`SessionBilling` HELD). `settleClassSession` captures them when the class ends.
- Units differ by table and were the root of several bugs: `Payment.amount` is **paise**, `Booking.amountPaid / commissionAmount / teacherEarnings` are **coins (= rupees)**, `Payout.amount` is **whole rupees**.
- There was no ledger. A teacher's "earnings" was a sum over `Booking` snapshots, and commission was computed in three places with three different roundings.

## 2. Payment flow

Cashfree order creation, verification and webhooks were reviewed and **not changed**. The coin ledger (`captureHold`, idempotency keys, `CoinAccount` row updates) is unchanged and is what the new code treats as evidence that money was actually taken. Nothing here creates, verifies or refunds a Cashfree payment.

## 3. One commission calculation

`splitRevenue(gross, pct)` in `packages/api-contracts/src/commission.ts` is the only place a split is computed: `commission = floor((gross × pct + 50) / 100)`, `teacher = gross − commission`. Integers only, half-up, and `commission + teacher === gross` always. `PLATFORM_COMMISSION_PCT = 30`, so ₹1,000 gives ₹300 commission and ₹700 to the teacher. `proportionalSplit` does the same for partial refunds.

Callers now routed through it: `settlement.ts`, `booking.ts`, and `student-web/.../bookings/route.ts`. A database CHECK enforces `gross = commission + teacher` on every ledger row, so a mis-split cannot be stored even by a future bug.

## 4. Historical, upcoming, ongoing, cancelled

| Class state | Treatment |
| --- | --- |
| Completed and charged | One `CLASS_EARNING` row, dated at settlement |
| Completed, student refunded in full (teacher no-show) | No earning; student coins returned |
| Student no-show | Hold consumed in full; teacher earns the slot (existing policy, now on the ledger) |
| Re-settled for a different amount | Only the difference is written (a `REVERSAL` or a top-up); the original row stays |
| Refund after settlement | Pro-rata `REVERSAL` |
| Upcoming (HELD) | Shown as *expected*, derived from billing rows. Never added to any balance |
| Cancelled | Hold released; nothing earned |
| Unpaid booking (no hold, no spend) | Settles at zero and is flagged for review |

## 5. Teacher dashboard

Defect found: the earnings page formatted rupee values as if they were paise, so every figure was **100× too small**. Fixed (`formatCoinRupees`) with a regression test.

The page now shows balances (total earned, pending, available, paid out), a period selector (today, this week from Monday, this month, last month, custom) and a view filter (all, completed, upcoming, pending, available, paid). Totals describe exactly the rows listed. History is paged with a stable keyset cursor. The teacher is taken only from the session token, so there is no parameter that could ask for someone else's earnings.

## 6. Ledger integrity

`TeacherLedgerEntry` is append-only, enforced by the database:

- trigger refuses UPDATE and DELETE;
- unique idempotency key per write;
- partial unique index: at most one `CLASS_EARNING` per class session, even if a different key is used;
- CHECKs: exact split, commission 0–100%, earnings positive, payouts carry no gross;
- foreign keys are all `RESTRICT`, so a class, booking, payout or teacher cannot be deleted from under a row.

Pending versus available is derived from `availableAt`, not stored, so nothing needs a job to "release" money. Concurrent writers are serialised by a row lock on the class session. 20 simultaneous settlements of one class produce one row (tested on real Postgres).

## 7. Webhooks and retries

Not modified. What changed is that a retried webhook, the sweeper, a forced re-settle or five concurrent settlements of the same class cannot earn the teacher twice. Each case is covered by a test that runs `settleClassSession` against a real database.

## 8. Admin verification

- New **Finance → Earnings & commission** page (`/finance`) with reconciliation checks: split drift, class charges versus ledger, payouts versus ledger, charged classes with no ledger row. Cash (paise) and class money (coins) are kept apart.
- Defects fixed: payments list and detail showed a coin purchase as "platform share"; the payouts page showed rupees as paise; analytics commission came from a per-booking snapshot and now comes from the ledger.
- Payouts: creation is capped at the teacher's available balance under a lock on the teacher's profile. Status moves are validated (FAILED is final). A failed payout is credited back **once**, and only if it was actually debited. A stale or repeated request gets a 409.

## 9. Security

- Teacher endpoints derive the teacher from the token only; covered by tests.
- Admin routes keep their existing authorization; the payout route gained a transaction, a row lock and a transition guard.
- No secrets, tokens or credentials were added or saved. The teacher login supplied for verification was **not used and not stored**.
- The migration was reviewed for destructive statements by an automated test (`teacher-earnings-ledger.migration.test.ts`).

## 10. Performance

- `getEarningsSummary` and `getPlatformFinancials` are each a single SQL statement. The production pool is `connection_limit=1`, so round trips are the cost that matters.
- The dashboard's monthly total and trend now read the ledger through one CTE instead of scanning bookings.
- Indexes on `(teacherId, createdAt)`, `(teacherId, availableAt)`, `classSessionId`, `payoutId` back the queries.

## 11. Tests

| Suite | Result |
| --- | --- |
| live-classes | 313 passed, 22 skipped (the real-database file, skipped unless opted in) |
| live-classes **on real Postgres** (`teacher-earnings.db.test.ts`) | 27 passed, repeated runs |
| database | 68 passed |
| pricing | 42 passed |
| admin-panel | 178 passed |
| student-web | 351 passed |
| teacher-web | 774 passed, 1 timed out under load (see below) |
| `tests/payment-security` | 217 passed, 2 skipped |
| `tsc --noEmit` | clean: live-classes, api-contracts, teacher-web, admin-panel, student-web |

The real-database test refuses to run unless the target is a local database named `ledger_*` that `DATABASE_URL` also points at. It covers constraints, the trigger, concurrency, every SQL report, reconciliation, payout caps, teacher isolation and real settlements.

Load-sensitive test: `AppShell.parallel-auth.test.tsx` ("blocks unauthenticated API requests with 401") cold-imports the dashboard route under a 15 s limit. It timed out in the 90-file parallel run and passes alone (7/7). Not caused by a behaviour change, but the route's import graph now includes `@repo/live-classes`, so it is heavier than before.

## 12. Historical reconciliation

`packages/live-classes/scripts/reconcile-teacher-earnings.ts`. **Dry run by default**; it only reads. `--apply` only appends ledger rows, is safe to run twice, and checks the target database first. A class is backfilled only if the student was actually charged (a captured coin spend exists). Classes that were charged without a capture, refunded, or unpaid are reported as anomalies, never credited.

Production, read-only (aggregates only):

- No settled, charged class exists yet, so there is **nothing to backfill**.
- When this was written the ledger table did not exist in production; the dry run reported that instead of failing. It has since been migrated (see the top), and a dry run against it still finds nothing to create, restate or record.
- The teacher account named for verification: approved and verified; 5 completed classes, all fully refunded (earned ₹0, correct); 4 upcoming classes, ₹1,200 held; no payouts. Those 4 were at 20% (₹960 expected) and now read 30% (₹840).
- The restate ran on production **before** the ledger migration. It only edits the `Booking` snapshot, so `--apply` now refuses only when a ledger row would actually be written (earnings, payouts, or adjustments) and the table is missing. It ran once; a second dry run finds nothing to restate.

## 13. Files modified (44; base `f02885fd`)

**Contracts and database**
`packages/api-contracts/src/commission.ts`, `packages/database/prisma/schema.prisma`, `packages/database/prisma/migrations/20261209000200_teacher_earnings_ledger/migration.sql`, `packages/database/src/teacher-earnings-ledger.migration.test.ts`

**live-classes**
`src/teacher-earnings.ts`, `src/teacher-earnings-report.ts`, `src/platform-financials.ts`, `src/earnings-reconciliation.ts`, `scripts/reconcile-teacher-earnings.ts`, `src/settlement.ts`, `src/booking.ts`, `src/index.ts`; tests: `commission-split`, `teacher-earnings`, `teacher-earnings.db`, `teacher-earnings-report`, `teacher-payouts`, `platform-financials`, `earnings-reconciliation`

**teacher-web**
`features/teacher/services/teacher-service.ts` (+ test), `app/api/teachers/earnings/route.ts` (+ test), `app/api/teachers/earnings/history/route.ts` (+ test), `app/teacher/earnings/page.tsx` (+ 3 page tests), `components/earnings/EarningsHistoryPanel.tsx` (+ test), `lib/format.ts` (+ test)

**admin-panel**
`app/(dashboard)/finance/page.tsx`, `components/layout/navigation.ts`, `app/(dashboard)/payouts/page.tsx`, `payments/page.tsx`, `payments/[id]/page.tsx`, `teachers/[id]/actions.ts`, `app/api/payouts/[id]/route.ts` (+ test), `lib/analytics.ts`, `admin-server-actions.test.ts`

**student-web**
`app/api/v1/bookings/route.ts`

## 14. Remaining issues and decisions

1. ~~Restate upcoming 20% bookings~~ Done (see top). Affected teachers now see a lower expected figure for classes already booked; consider telling them.
2. ~~Confirm the release hold~~ Decided: no automatic hold; an admin pays manually (see the top).
3. **Rollout order:** migrate, then deploy; then run the reconciler dry run and read it before any `--apply`.
4. **Payouts are still recorded by an admin, and no money is moved by this code.** Automated disbursement through Cashfree was out of scope, and the rules forbade real payouts.
5. **Tax and currency handling are untouched.** Coins are 1:1 rupees; no GST or TDS on the teacher share is computed here.
6. Prisma's drift check against the migrations reports one unrelated difference (`InvoiceSequence` default). Pre-existing.
7. `AppShell.parallel-auth` timeout under load (section 11).
8. The migration test file and the real-database test document how to build the local scratch database; neither touches a shared database.
