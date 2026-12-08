# Language Metrics — Final Report (partial audit, stopped early)

Date: 2026-12-09 · Branch: `final-fix` (created from `payment-fix`, `main` merged in) · Written by: orchestrator

## 0. Read this first

The four-agent audit was **stopped by request after about one hour**, before any agent finished.

- **No agent wrote a report.** The reports you specified (`STUDENT_AUDIT.md`, `TEACHER_AUDIT.md`, and the rest) do not exist.
- **No optimization or fix was applied or verified.** There are therefore **no "after" measurements** and no before/after table.
- This report contains only what was actually measured or read, plus clearly labelled findings carried over from earlier audits that I did **not** re-verify.
- **Verdict: NOT PRODUCTION READY.** That follows from the confirmed blockers in §3 and the large untested surface in §6. It is not a measurement that the app is slow or broken everywhere.

Evidence sits in `AUDIT_REPORTS/data/` (raw JSON, logs, scripts, 30+ admin screenshots). No credentials were found in any generated file (checked, including UTF-16 logs).

## 1. What was and was not done

| Area | Status | Detail |
|---|---|---|
| Branch `final-fix` | Done | Created from `payment-fix`; `main` (PRs #155/#157) merged. Nothing committed yet. |
| Agent 3 — admin browser audit | PARTIAL | Production build, 39 page loads, auth/cookie/header/logout checks, search checks. Responsive and "after" runs not done. |
| Agent 2 — teacher browser audit | PARTIAL | Production build, 9 pages loaded, 10 interactions exercised. Responsive, authz and "after" runs not done. |
| Agent 1 — student browser audit | BLOCKED | Build and bundle stats only. The Playwright login timed out (60 s waiting for navigation). Cause **not diagnosed**. No student page was browsed. |
| Agent 4 — backend / DB / security | PARTIAL | Static scans (147 routes, 39 models) and 8 package test suites. No written analysis. |
| Fixes | None landed | Agent 4's two unfinished edits to `packages/database` were reverted (see §7). |
| Cross-dashboard workflows A–J | NOT TESTED | Nothing was run end to end. |

## 2. Measured performance (baseline only)

Conditions: local machine, production build with `next start`, **remote production Supabase DB** (about 230 ms per round trip), three apps being built and run at the same time, **single run per page** (the plan was 3 or more runs with the median). Treat these as indicative and noisy. Deployed near the database, absolute times would likely be lower. Core Web Vitals were not captured: LCP/FCP/INP read 0 in the teacher data, so they are UNAVAILABLE.

### Admin (`:3001`, Super_admin, 1 run each)

| Measure | Value |
|---|---|
| Login to dashboard | 25.9 s (one run; includes cold start, not a steady-state figure) |
| `/` Executive Overview | 12.9 s, 43 requests (16 non-static), 9 duplicated URLs |
| `/analytics` | 4.8 s |
| `/admin-users` | 4.5 s |
| `/classes?filter=completed` | 4.3 s |
| `/complaints/[id]` | 4.2 s |
| `/courses` | 3.7 s |
| `/payments` | 3.7 s |
| `/audit-logs` | 3.7 s |
| Other list pages | 1.6 – 3.3 s |
| Requests per page | 22 – 29 (3 – 7 non-static); the dashboard has 43 |
| Duplicates on the dashboard | `GET /teachers` ×6, `GET /complaints` ×4, `GET /payouts` ×4 (probably link prefetches; **cause not confirmed**) |
| Logout | 6.8 s |

Bundle sizes for admin: UNAVAILABLE in the data I reviewed.

### Teacher (`:3000`, 1 run each)

| Page | Load | Requests | API calls | Main-thread long tasks |
|---|---|---|---|---|
| `/teacher/dashboard` | 3.7 s | 28 | 3 | 564 ms |
| `/teacher/schedule` | 3.4 s | 31 | 3 | 304 ms |
| `/teacher/sessions` | 2.5 s | 29 | 3 | 84 ms |
| `/teacher/students` | 1.9 s | 29 | 3 | 108 ms |
| `/teacher/chat` | 6.0 s | 29 | 3 | 89 ms |
| `/teacher/earnings` | 4.5 s | 71 | 5 | 343 ms (**2 × HTTP 500**) |
| `/teacher/profile` | 1.8 s | 60 | 3 | 102 ms (**1 × HTTP 500**) |
| `/teacher/notifications` | 3.1 s | 60 | 3 | 84 ms |
| `/teacher/wallet` | 6.1 s | 65 | 5 | 105 ms (**2 × HTTP 500**) |

No duplicate API calls were observed on any page. Sidebar navigation timing and revisit timing were **not measured**. Bundle sizes were not extracted for teacher.

### Student (`:3002`) — no runtime data

Only static build output exists. First-load JS (uncompressed, from `route-bundle-stats`):

| Route | First-load JS |
|---|---|
| `/live/[sessionId]` | 1,804 KB |
| `/notifications`, `/recordings`, `/teacher/[id]/book`, `/teacher/[id]` | about 1,160 KB |
| `/dashboard`, `/classes`, `/discover`, `/profile`, `/wallet`, `/chat`, `/support`, `/faq` | 1,154 KB |
| `/login`, `/` | 500 / 459 KB |

Every authenticated student route ships about 1.15 MB of JS. The shared chunk set is large and common to all pages. The previous audit blamed the `@repo/student-portal` barrel (zod and framer-motion), but I did not re-verify that.

## 3. Confirmed findings (evidence in hand)

### F-1 — HIGH: the `payment-fix` schema cannot run against the production database yet

- **Evidence:** teacher server log. `GET /api/teachers/earnings` returns 500 (`Payout.currency` does not exist), `GET /api/teachers/profile` returns 500 (`TeacherProfile.billingCountry` does not exist), and `GET /api/invoices` returns 500 (`Invoice.billingCountry` does not exist). Prisma error is P2022.
- **Root cause:** the working tree's `packages/database/prisma/schema.prisma` contains the international-pricing changes. The migration `20261208000000_international_pricing_foundation` has not been applied to the database.
- **Models:** Payout, TeacherProfile, Invoice (and probably Payment and others).
- **Impact:** the teacher earnings, wallet and profile pages break whenever the app runs on this schema.
- **Next step:** do not deploy `payment-fix`, or any build from this working tree, until the migration is applied. Applying it is your decision: it is non-destructive, but it is a production database change and I did not run it.
- **Caveat:** these 500s are an artifact of testing with the WIP schema. They do **not** show that today's `main` is broken. It also means other teacher and admin numbers above were taken against that same client.

### F-2 — HIGH: the admin account's password is trivially weak

- The Super_admin password you supplied is a short numeric string, and no 2FA prompt appeared at login (`totpPrompt: false`).
- **Next step:** rotate it and enable 2FA before launch.

### F-3 — MEDIUM: slow admin dashboard and analytics

- The dashboard took 12.9 s in a single cold run, and `/analytics` took 4.8 s. A prior pass on this branch already cut analytics from 10 round trips to 3.
- At about 230 ms per round trip, any extra sequential query shows up directly.
- Whether 12.9 s is cold-start or steady-state is **unknown**; it needs a repeat run.

### F-4 — MEDIUM: heavy student first-load JS (see §2)

### F-5 — Verified in source: the production DB client is created more than once

- The original `packages/database/src/index.ts` did `NODE_ENV === "production" ? prismaClientSingleton() : (globalThis.prismaGlobal ?? …)`, so production never reused the client.
- Agent 4 proposed a change that caches the client on `globalThis`. It was **unverified and unfinished**, so I reverted it. The proposal is saved (§7).
- Whether this causes real connection pressure was **not measured**.

### Security checks that PASSED (admin app, browser/HTTP-verified)

- All 23 admin pages, including a nonexistent route, redirect unauthenticated users with 307 to `/login`.
- 16 admin API probes without a session returned 401 or 403: live rooms, invoices sync/download/resend, refund, invoice generation, coin adjustment, payouts, teacher status. `/api/health` returned 200, as expected.
- Security headers present: HSTS, X-Frame-Options, X-Content-Type-Options, CSP, Referrer-Policy, Permissions-Policy.
- Cookies: HttpOnly, Secure, SameSite=Strict (CSRF token, 15-minute access token, 7-day refresh token).
- Logout clears cookies. Replaying the old refresh token returns 401 and sets no access token. A protected page after logout redirects to `/login`.

### Teacher app, browser-verified

- All 10 nav links returned 200.
- The command palette (Ctrl+K), theme toggle, dashboard refresh, schedule week navigation, notification tabs and profile edit-mode opening worked. Edit mode was not saved.
- Earnings tabs showed "Try again" because of F-1.
- The students search and level filter showed an empty-state. I cannot tell whether that is correct data or a defect.

## 4. Static scan results (heuristic, not manual review)

Scripts: `scripts/audit-route-scan.mjs`, `scripts/audit-schema-scan.mjs`. They pattern-match source. "No guard detected" means the scanner did not recognise a known helper, **not** that the route is unprotected.

- **Routes:** 147 total (student-web 54, teacher-web 75, admin-panel 18).
  - 17 had no recognised guard. Most are plausibly public or cron routes (health, logout, refresh, forgot-password, mobile `/api/v1/*`, `/api/cron/*`).
  - **Needs manual review first:** teacher-web `GET /api/monitoring` (reads student, teacher and booking models, no guard detected) and the two `/api/cron/*` routes (confirm `CRON_SECRET` is enforced).
  - 73 routes have no referenced test.
  - 50 mutating routes show no recognised input validation. Some may use custom validators.
  - 7 admin routes take an ID and use `requireAdmin` only. That is acceptable for an admin, but confirm that a lower-privilege admin role cannot reach refund, payout or kick.
- **Schema:** 39 models and 36 relations were enumerated. Seven foreign keys have no supporting index: `TeacherDocument.teacherId`, `Interview.teacherId`, `Payment.bookingId`, `Payment.userId`, `Review.studentId`, `AdminAuditLog.adminId`, `DeviceToken.userId`. There are 18 soft references with no FK, for example `CoinTransaction.bookingId`, `Complaint.studentId` and `Invoice.orderId`. Some are probably deliberate, but orphan risk is **unreviewed**. Referential-integrity, `onDelete` and race-condition review was **not done**.

## 5. Tests that ran (Agent 4, offline)

| Suite | Result |
|---|---|
| payment-security | 25 files, 217 passed, 2 skipped |
| `@repo/database` | 23 passed |
| `@repo/live-classes` | 149 passed |
| `@repo/livekit` | 46 passed |
| `@repo/ui` | 48 passed |
| `@repo/currency` | 17 passed |
| `@repo/logger` | 21 passed |
| `@repo/pricing` | 42 passed |
| `auth`, `student-portal`, `languages`, `api-contracts` | no test script |
| Typecheck, 9 packages | clean. `auth` and `database` have no `tsconfig.json`, so they were not checked. |

Caveat: some of these ran while Agent 4's now-reverted `packages/database` edits were in the tree. I did not re-run them afterwards. App-level vitest, lint and build suites were not run for any app.

## 6. Where the app is likely lagging, and what I could not check

Ranked by evidence strength:

1. **Database round trips** (measured plus earlier audit). Every page pays about 230 ms per sequential query against the pooler, and the pool is forced to `connection_limit=1`. Admin dashboard and analytics are the worst measured pages. The single-connection setting and the per-layer client duplication in F-5 are source-verified but not benchmarked.
2. **Student first-load JS** of about 1.15 MB on every page and 1.8 MB on the live class (measured build output).
3. **Teacher earnings/wallet/profile failures** (F-1). Not a performance issue, but they are broken on this schema.
4. **Request counts.** Teacher profile, notifications, earnings and wallet make 60 – 71 requests per load against about 29 on the other pages (mostly static, not diagnosed). The admin dashboard makes 43.
5. **Unverified claims from the earlier audits** (`EXECUTIVE_SUMMARY.md`, `AUDIT_STAGE_*`): `/api/v1/me` summing every `CoinTransaction`, unpaginated lists, `images.unoptimized` brand assets of about 2.6 MB, `importSPKI` on each request in `teacher-web/src/proxy.ts`, and AppShell effect-race fetches. I did **not** re-verify these in this run.

**Not tested at all:**

- Every student page.
- Responsive layouts (tablet, mobile) for all three apps.
- Sidebar navigation and revisit timing.
- Accessibility, touch targets and keyboard behaviour.
- All cross-dashboard workflows (A–J).
- Cache invalidation, Redis key isolation and hit rates.
- IDOR on object-ID routes.
- Cashfree and LiveKit webhook signature handling.
- Role-escalation checks (student→teacher→admin).

**Why workflows were never run live:** `.env` points at the production database and Redis. I limited browser work to read-only, so anything that books, enrolls, pays, grades, approves or refunds was treated as BLOCKED. Running those needs a staging database or seeded sandbox, which I could not find.

## 7. State of the repository

- **Branch:** `final-fix`. Nothing committed. New, uncommitted files from this run: `AUDIT_REPORTS/` (raw data only), `scripts/audit-route-scan.mjs`, `scripts/audit-schema-scan.mjs`, and this file.
- **Your earlier uncommitted work is untouched:** LiveClassroom edits, `schema.prisma`, the pricing package, the international-pricing migration and tests.
- **Stray file:** `internationpayemnt.md` (untracked) is not mine. I left it alone.
- **Reverted agent work:** Agent 4 had started two edits: the `globalThis` Prisma client reuse in `packages/database/src/index.ts`, and a "wrap credit in a transaction" guard in `coin-ledger.ts`. The second covered only `credit()` and was cut off mid-way. I reverted both and deleted its new test file. All three are saved under `AUDIT_REPORTS/data/backend/unapplied/` for a proper review. Nothing in the payments ledger was changed.
- **Processes:** the leftover `next start` servers on ports 3000–3002, the admin audit script and the headless browsers were killed.
- **Sessions:** killing the admin script mid-run means its refresh session was probably **not** revoked. The student, teacher and admin test logins may still have a live 7-day Redis session. A password change (see F-2) will not necessarily clear them.

## 8. Counts (honest)

| Item | Count |
|---|---|
| Pages browser-inspected | Admin: 22 routes plus detail and paging variants (39 loads). Teacher: 9 pages. Student: 0. |
| Interactive components inspected | Teacher: about 10. Others: UNAVAILABLE (not counted). |
| API routes catalogued (static) | 147 (none individually verified end to end) |
| Admin API probes verified (HTTP) | 16 |
| DB relationships enumerated | 36 (not individually verified for onDelete/integrity) |
| Workflows tested end to end | 0 |
| Fixes implemented | 0 |
| Critical security issues | 0 confirmed. This is "none found in the checks that ran", not a clean bill. |
| High findings | 2 (F-1 schema/DB mismatch, F-2 weak admin password) |
| Broken dashboard connections | 3 teacher API endpoints (F-1) |
| Responsive issues | UNAVAILABLE |

I did not tally PASS/FAIL/PARTIAL/NOT TESTED/BLOCKED per page, because that would require the per-page tables the agents never wrote.

## 9. Recommended next steps, in order

1. Decide on the international-pricing migration (F-1). Review it, apply it to staging first, and only then to production. Until that is done, do not deploy this working tree.
2. Rotate the admin password, enable 2FA, and clear the test sessions in Redis (F-2).
3. Provision a **staging database and Redis** with seed data. Without it the booking, payment, grading, approval and refund workflows cannot be tested safely.
4. Diagnose the student login timeout under the local production build, then run the student audit.
5. Repeat the admin dashboard and analytics measurements 3 or more times, and capture LCP, INP and CLS.
6. Review the manual-check list in §4 (`/api/monitoring`, cron secrets, lower-role access to refund and payout routes).
7. Review the saved database-client proposal; the connection-limit change is only worth making after a benchmark.
8. Resume the fix phase one app at a time, with after-measurements, rather than four agents at once.

I can resume any of these, or commit the scripts and raw data one file per commit and push `final-fix`, if you want.
