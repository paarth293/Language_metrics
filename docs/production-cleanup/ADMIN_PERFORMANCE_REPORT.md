# Admin Panel — Performance Report

Branch `admincleanup`, 2026-12-10.

## Result: NOT MEASURED in this session. No improvement is claimed.

This session did **not** produce any before/after performance numbers, so there is nothing here to compare. I did not
estimate, extrapolate or reuse old figures as if they were new.

## Why nothing was measured

| Needed for a valid measurement | Available? |
|---|---|
| A logged-in admin session (browser tests, LCP/INP/CLS, sidebar latency) | **No.** No admin credentials in the repo or supplied this session; `apps/admin-panel/.env` points at the real production database, so I did not try to create or use an account. |
| A safe database to run query timings / `EXPLAIN` against | **No.** Only the production-backed database is configured. Running plans or timings against it was not authorised, and the repo rule is that production URLs are never used as a shadow database. |
| Lighthouse / INP tooling and an idle machine | **No.** Gate runs on this machine were slow (typecheck 203–364 s) and load-sensitive (a vitest run timed out workers under contention), so timings taken here would be noise. |

## What *was* changed that could affect performance, and what that is worth

| Change | Effect | Verified how |
|---|---|---|
| Deleted `public/brand/hero-globe.jpg` (712 KB) | Smaller deploy artefact. **No runtime effect**: nothing on the admin origin requests it. | Reference search only |
| Removed 8 unused dependencies | Smaller `node_modules`/install, 26 fewer lockfile entries. **No bundle-size effect**: none was imported, so none was bundled. | Import search; build/test pass |

I am deliberately not reporting bundle sizes, install times or build times as "improvements".

## Earlier measured results (NOT from this session — cited, not re-verified)

`artifacts/admin-performance-audit/FINAL-REPORT.md` (tracked, from a previous session on a production build against the
production-backed database, median of 3) reports: requests per page ~51 → ~22; `/analytics` LCP 2380 → 976 ms and 10 → 3 database
round trips; sidebar prefetch storm removed; third-party avatar requests removed. Its own caveats say most other routes did
not change measurably, mobile timings were too noisy to claim, TTFB was unchanged (~210–230 ms, one DB round trip), and
INP/Lighthouse were never measured. `next.config.ts` has since gained `experimental.staleTimes` (dynamic 15 s) documented in
its own comment; **its effect has not been measured by me**.

## Opportunities found by static review (none implemented — each needs measurement)

1. **No global `createdAt` index** on tables the admin lists sort by `createdAt desc`: `Payment` (indexes: `status`, `userId`),
   `Invoice` (only `(userId, createdAt)`, which does not serve a global sort), also `Booking`, `Review`. At current volume this is
   invisible; it will matter as the tables grow. Needs a migration (non-destructive `CREATE INDEX`) and a plan check on a
   non-production database.
2. **Unpaginated lists**: `invoices` does `db.invoice.findMany({ orderBy: createdAt desc })` with no `take` and no `select`
   (loads every column of every invoice, including `lastError`). Same pattern reported earlier for courses, recordings, reviews,
   languages. `payments`, `students`, `teachers`, `complaints`, `payouts` already paginate with the shared `Pagination`
   component. Adding pagination changes visible behaviour and needs a browser check I could not do.
3. **DB round trip dominates** (earlier audit: ~230 ms per statement from a developer machine; `connection_limit=1` in the shared
   `@repo/database`, deliberately untouched because Teacher/Student portals share it).
4. **Orphan routes** `/live`, `/coupons` (see audit §3.1a) — a navigation/product issue, not a speed one.

## To get real numbers

Provide a staging (or throwaway) admin account and database, then run `apps/admin-panel/scripts/perf-measure.mjs` against a
`next build && next start` server on an otherwise idle machine, same method as the earlier report, and compare with its
`performance-reports/*.json`. I will fill this report in from that run.
