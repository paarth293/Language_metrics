# Student Section — Performance Report

Branch `chore/student-production-cleanup` · 2026-12-10.
Status key: **PASS**, **FAIL**, **NOT RUN**, **NEEDS MANUAL REVIEW**.

## What was and was not measured

| Metric | Result |
|---|---|
| Client JS per route (gzip / raw) | **Measured**, before and after, same commit base, same build settings |
| Static JS / CSS / font totals | **Measured** |
| Preloaded font bytes | **Measured** |
| LCP, INP, CLS, TTFB | **NOT RUN** |
| Sidebar navigation latency | **NOT RUN** |
| API response time, DB query latency, query plans | **NOT RUN** |
| Memory consumption / leak check | **NOT RUN** |

**Why NOT RUN.** Every authenticated student page and API needs a real student account and a live database. This machine's `.env` points at production, the repository holds no test credentials, and the session was non-interactive, so there was nobody to supply an account. The builds here used throw-away placeholder environment values, never the production ones, and no query was sent to the production database. The machine was also heavily loaded (an `npm ci` took 18 minutes, a typecheck 3 minutes), so any timing taken on it would not be a trustworthy before/after. Nothing in the NOT RUN rows is estimated.

## Method (bundle numbers)

1. `npm ci` from the lockfile, `prisma generate`, then `next build` (Next 16, Turbopack, production) in `apps/student-web`, on the unmodified branch base `da198386` → **before**.
2. The same command after the code changes → **after**.
3. A script reads the finished build: for each page it unions the JS chunks listed in that page's client-reference manifest with the root main files and gzips them (level 6). Fonts come from `.next/static/media`; "preloaded" means Next emitted the `-s.p.` (preload) variant.
4. Placeholder env: `DATABASE_URL`, `REDIS_URL`, `CRON_SECRET`, `JWT_*`, `NEXT_PUBLIC_APP_URL`. No database or Redis is contacted by a build.

Gzip sizes are an approximation of what a CDN sends; raw sizes are exact file bytes.

## Results — client JavaScript per page (gzip KB)

| Route | Before | After | Change |
|---|---:|---:|---:|
| `/dashboard`, `/classes`, `/discover`, `/wallet`, `/profile`, `/chat`, `/faq`, `/support`, `/terms`, `/privacy` | 336.8 | 304.6 | **−32.2** |
| `/notifications` | 339.9 | 307.7 | −32.2 |
| `/recordings` | 339.1 | 307.0 | −32.1 |
| `/onboarding` | 338.3 | 306.2 | −32.1 |
| `/teacher/[id]` | 338.9 | 306.7 | −32.2 |
| `/teacher/[id]/book` | 339.2 | 307.0 | −32.2 |
| `/live/[sessionId]` | 508.1 | 475.9 | −32.2 |
| `/login` | 331.4 | 300.2 | −31.2 |
| `/` | 327.0 | 295.7 | −31.3 |

Raw JS for an authenticated page went from 1,095 KB to 981 KB (−114 KB, about −10%). All 35 chunks together: 709.9 KB → 681.0 KB gzip.

## Results — fonts

| | Before | After |
|---|---:|---:|
| Font files in the build | 12 | 8 |
| Total font bytes | 371.8 KB | 152.9 KB |
| Files preloaded on every page | 4 | 3 |
| Preloaded bytes | 177.0 KB | **104.2 KB** |

The removed preload is the 74.5 KB Caveat latin file.

## What changed, and why it moved the numbers

1. **Unused Caveat script font removed** (`app/layout.tsx`). No student CSS class, component or package used `.font-script`. Caveat's latin subset was preloaded on every page, so first paint competed with 74.5 KB of a font nobody rendered. The unused `.font-script` rule in `globals.css` is left alone (design tokens untouched).
2. **zod no longer ships to the browser** (`@repo/api-contracts`). The wallet screen and top-up dialog imported plain constants (`COIN_PACKAGES`, top-up bounds) from the package's main entry, which also builds every zod schema, so zod landed in the shared client shell of every page (including `/login`). The coin rules now live in `coin-packages.ts`, moved **verbatim** (verified identical, 2,262 characters), and are re-exported from `wallet.ts`, so server routes, teacher-web, mobile and tests resolve the very same code. Only the three client files switched to the new `@repo/api-contracts/coin-packages` subpath. A new test pins the prices, the order-validation rejections and "no zod import".
3. **Command palette loaded on first use** (`TopBar.tsx`, `next/dynamic`, `ssr: false`). It is mounted on the first ⌘K / search tap and stays mounted afterwards, so its behaviour is unchanged. Its share of the saving is not separated out from item 2 in these numbers.

Items 1 and 2 account for the measured drop; item 3 is included in the totals.

## Backend / database change (not timed)

`GET /api/students/dashboard` no longer includes the booking's `review` relation, and no longer selects `actualStart` / `recordingUrl` on sessions. None is used in the response. Prisma 5 (no `relationJoins`) runs each `include` as its own query, and production pins `connection_limit=1`, so this removes one of four sequential round trips on every dashboard load. The response body is unchanged. A regression test asserts the exact relations and columns requested. **The latency effect was not measured** (see NOT RUN above).

## Findings left as recommendations (not changed)

| # | Finding | Why it was not changed here |
|---|---|---|
| 1 | **Sentry client bundle ≈ 554 KB raw** is the largest piece of the shared shell | Deferring it delays early error capture; an observability policy decision. NEEDS MANUAL REVIEW |
| 2 | `/api/students/classes` and the dashboard read **every** booking a student has ever made | The classes response feeds a list the UI renders in full; a cap would silently drop data. Needs a pagination contract. A dashboard rewrite to aggregates would add queries on a one-connection pool and could slow small accounts; it needs real timings first. NEEDS MANUAL REVIEW |
| 3 | `relationLoadStrategy: "join"` (`relationJoins` preview) would collapse include-queries into one | Global behaviour change in the shared database package |
| 4 | Navigation: already uses stale-while-revalidate (`useJsonResource`, 30 s freshness, in-flight de-duplication, user-scoped cache emptied on logout) and `staleTimes` 30 s | Verified present by code reading and by existing unit tests; behaviour in a browser was **NOT RUN** |
| 5 | Indexes for student read paths are present (`Booking(studentId,status)`, `ClassSession(bookingId)`, `CoinTransaction(userId,createdAt)`, `Notification(userId,isRead)`, `Invoice(userId,createdAt)`, …) | No migration is proposed |

## Reproduce

```sh
npm ci --ignore-scripts --legacy-peer-deps
npx prisma generate --schema=packages/database/prisma/schema.prisma
cd apps/student-web
DATABASE_URL=postgresql://u:p@127.0.0.1:5432/x REDIS_URL=redis://127.0.0.1:6379 CRON_SECRET=x \
JWT_PRIVATE_KEY=x JWT_PUBLIC_KEY=x NEXT_PUBLIC_APP_URL=http://localhost:3002 npx next build
```

Then compare against a build of `da198386`. To fill the NOT RUN rows, run the app with a student test account against a **non-production** database and capture Lighthouse / the `web-vitals` events for `/login`, `/dashboard`, `/classes`, `/wallet` on a quiet machine.
