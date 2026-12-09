# Student Section — Final Production Report

Branch **`chore/student-production-cleanup`** · base `origin/main` @ `da198386` · 2026-12-10.
Companion documents: [file audit](STUDENT_SECTION_FILE_AUDIT.md) · [deletion manifest](STUDENT_DELETION_MANIFEST.md) · [performance report](STUDENT_PERFORMANCE_REPORT.md) · [per-file classification](STUDENT_FILE_CLASSIFICATION.csv).

**Overall: PARTIALLY COMPLETED.** Cleanup, the measurable bundle work and the safe backend trim are done and verified by build, typecheck, lint, automated tests and a **read-only browser pass with a real student account** (12 pages, navigation, responsive layout, logout; identical behaviour before and after). Timing comparisons from that pass are **inconclusive** (noisy machine and network, one run per build, and the test account has no bookings), so no latency improvement is claimed. Anything that writes data (booking, payment, profile edits, live class) or needs a database other than production is **NOT RUN**. Nothing in this report is estimated.

## Numbers

| Item | Value |
|---|---:|
| Files audited (all tracked) | 1,689 |
| Files deleted | 391 (3 source files, 388 PNG screenshots, 32.8 MB) |
| Files added | 2 (`coin-packages.ts`, `coins.test.ts`) + 5 documents in `docs/production-cleanup/` |
| Files retained | 1,298 of the original 1,689 |
| Testing files removed | **0** |
| Obsolete reports removed | **0** (the redesign report, CSVs and JSON are kept; only its images went) |
| Dependencies removed | **0** (see manifest for why the "unused" ones stay) |
| Commits | 29 in PR #174 (one per file; screenshots one per folder), merged; the browser-run results were added afterwards in a follow-up docs PR |
| Schema, migrations, lockfile, env, CI files changed | **none** |

## Student architecture findings
See the audit, section 2–3. In short: the student code was already lean (3 unreachable files out of 156 source files); navigation caching (`useJsonResource`, 30 s freshness, request de-duplication, user-scoped cache cleared on logout; Next `staleTimes` 30 s) already existed; production Prisma runs on **one connection per instance**, which makes extra queries expensive and shapes which backend changes are safe.

## Frontend optimisations (measured — PASS)
- Unused Caveat font removed: preloaded font bytes **177.0 → 104.2 KB**, font files 12 → 8.
- zod removed from the client shell by splitting the coin rules into a zod-free entry: with the font and palette changes, client JS drops **≈ 32 KB gzip (−10%) on every page**, e.g. `/dashboard` 336.8 → 304.6 KB, `/login` 331.4 → 300.2 KB.
- Command palette loaded on first use.
Details and method: performance report.

## Backend optimisations
- Dashboard query no longer loads the unused `review` relation or two unused session columns: one fewer sequential query per dashboard load. Response unchanged, regression test added. **Latency effect: NOT RUN.**

## Database
- Index coverage for the student read paths reviewed; adequate. **No migration, no destructive change.** Query plans / timings: **NOT RUN** (no non-production database available).

## Payment and GST verification
- **No payment, coin-amount, currency, GST or invoice code was modified.** The only financial-adjacent change is a *move* of `COIN_PACKAGES`, `resolveCoinPackage`, the top-up bounds and `isValidCustomTopUp` into their own file, verified byte-identical to the original, re-exported from `wallet.ts`.
- New test pins the three pack prices, ₹1–₹100,000 custom bounds and the order-tampering rejections.
- `tests/payment-security`: **PASS** — 215 passed, 2 skipped on the first run; the only 2 failures were 5-second timeouts in `09-secret-scan` (it reads every tracked file), which pass 7/7 when rerun with a longer timeout.
- Live Cashfree checkout, invoice download, refund and international-payment behaviour: **NOT RUN** (needs sandbox credentials and a database).

## Verification matrix

| Check | Result |
|---|---|
| `tsc --noEmit` student-web, before and after the code changes | **PASS** / **PASS** |
| `tsc --noEmit` teacher-web (consumes the shared package) | **PASS** |
| `next build` student-web, before / after (after includes the deletions) | **PASS** / **PASS** |
| ESLint student-web, whole app, `--max-warnings 0` | **PASS** (one warning in my new test was fixed first) |
| student-web vitest, full run | **PASS with 2 load timeouts**: 381 / 383 first run. `AppShell.parallel-auth` passes when run alone; `chat/[teacherId]/route` passes 7/7 with a 60 s timeout (its first test spends ~8 s on a cold import on this machine). Neither file is in the changed import graph in a way that affects behaviour, but I did **not** rerun them on the untouched base to prove it |
| Full student-web vitest rerun after the last commit | **NOT RUN** (the last code change was a lint-disable comment; lint and build were rerun) |
| Dashboard + coin-packages tests | **PASS** (in the 4-file rerun and the full run) |
| `git diff --check` | **PASS** |
| Secrets in added lines | **PASS** (none found) |
| Lockfile consistency | **PASS** (not modified; `npm ci` from it succeeded) |
| Other packages' tests (`live-classes`, `database`, `classroom`, `ui`, admin-panel, teacher-web) | **NOT RUN** (not touched; teacher-web typechecked only) |
| Repo Playwright specs (`tests/e2e`) and the security Python suite | **NOT RUN** (need a running stack and non-production credentials) |
| Read-only browser pass, real student account, base vs branch tip: login, 12 pages, 8 sidebar clicks, ⌘K palette, 15 overflow checks, logout | **PASS** in both builds: all pages 200, same API call counts, no new console errors, 0 overflow, logout clears the session |
| Pre-existing defect found by that pass | **FAIL (pre-existing)**: the login page links to `/forgot-password`, which does not exist in student-web (404). Not changed here |

## Desktop and mobile
**PASS (partial).** With the real account, dashboard, classes, wallet, profile and discover showed **no horizontal overflow at desktop (1440), tablet (820) and mobile (390)** in both builds (0 of 15 checks), and the dashboard rendered correctly at tablet and mobile in a visual check. Not covered: laptop width, every page at every width, modals, tables, empty/loading states, light/dark parity. Screenshots are not committed (they show the account's personal data). The earlier redesign report and its contrast CSVs remain the record of the full responsive audit.

## Student workflow regression (Phase 11 list)
**Exercised in a browser (read-only, real account):** login, session persistence across 12 full page loads and 8 client-side navigations, dashboard, discover, classes, recordings, chat, wallet (including the invoice list request), profile, notifications, support, FAQ, terms, privacy, sidebar navigation with the 30 s cache (revisits issue 0 API calls), ⌘K palette, logout.

**NOT RUN end-to-end (would write data or touch live payments):** registration, role-based authorisation / redirects for other roles, profile update, purchase and payment confirmation (Cashfree is in production mode), GST invoice *download*, class booking, availability slot selection, live classroom, cancelling or rescheduling, notification actions, teacher-profile booking page. The test account has **no bookings**, so booking-dependent dashboard stats and the classes list were seen only in their empty state in the browser; they are covered by unit and route tests. I am not claiming those flows work in a browser.

## Remaining issues and manual-review candidates
1. **Sentry client bundle ≈ 554 KB raw** is the largest remaining piece of the shared shell. Deferring it trades early error capture for load time: your call. NEEDS MANUAL REVIEW.
2. **Unbounded reads** in `/api/students/classes` (default filter) and the dashboard's all-bookings read; needs a pagination contract / real timings. NEEDS MANUAL REVIEW.
3. `lib/idempotency.ts` (+ test) has no importer but is a payment safeguard. NEEDS MANUAL REVIEW.
4. `docs/audits/working-notes/` (45 notes merged 2026-12-09, two cited by payment tests) and other areas' `artifacts/` (79 files). NEEDS MANUAL REVIEW.
5. **Privacy:** the removed screenshots may have shown real account data; deleting them from the branch tip does not remove them from git history. A history rewrite would be needed and was not attempted.
6. Several tests time out at the default 5 s on slow machines (`09-secret-scan`, `chat/[teacherId]/route`, `AppShell.parallel-auth`); consider raising their timeouts.
7. Node 24 is installed locally while `engines` asks for 22.x (warnings only).
8. The dashboard comment about the one-connection pool describes production only; in development the pool is larger.
9. **Dead link:** the student login page links to `/forgot-password`, which does not exist in student-web (404 on every login-page view). Found by the browser pass; pre-existing and not changed here.
10. The browser pass could not exercise booking-dependent paths because the supplied account has no bookings. A seeded non-production account with bookings would let the dashboard change and the classes list be timed properly.

## Recovery
```sh
git checkout da198386 -- <path>                 # restore one file
git checkout da198386 -- artifacts/student-ui-redesign   # restore all screenshots
git revert <commit>                             # undo one change (each is its own commit)
git checkout main && git branch -D chore/student-production-cleanup   # abandon the branch; main is untouched
```
The work lives in its own worktree, `C:\Users\PRIYANSHU\Language_metrics-student-cleanup`; the original checkout was never modified by this work.
