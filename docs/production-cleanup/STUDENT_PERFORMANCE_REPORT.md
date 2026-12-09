# Student Section — Performance Report

Branch `chore/student-production-cleanup` · 2026-12-10.
Status key: **PASS**, **FAIL**, **NOT RUN**, **NEEDS MANUAL REVIEW**.

## What was and was not measured

| Metric | Result |
|---|---|
| Client JS per route (gzip / raw), static totals, preloaded fonts | **Measured**, before and after. Deterministic build output: **reliable** |
| LCP, CLS, TTFB, page load, sidebar-navigation timing, API response time | **Measured in a real browser** against a real student account, one run per build. **Inconclusive for attributing any change to this branch** (see "Browser run" below) |
| INP | **NOT RUN** (needs scripted interactions with real input; none exercised) |
| DB query latency, query plans | **NOT RUN** (no non-production database; no query was sent except through the app's own read-only GET routes) |
| Memory consumption / leak check | **NOT RUN** |

**Conditions.** A student test account was supplied in chat, and the machine's `.env` points at the production backend, so the browser run was strictly **read-only**: log in, GET navigation, log out. No booking, top-up, payment, profile edit, cancellation, form submit or live-class join (Cashfree is in production mode). The builds used throw-away placeholder values; only the running server read the real `.env`. The machine was heavily loaded and every API call crosses the internet to a remote database, so absolute timings are noisy.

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

## Browser run with a real student account (read-only)

Same script, same account, sequential, headless Chromium 1440×900, local `next start` of the **base** (`da198386`) and of the **branch tip**, one run each. Values are *before → after*.

### Pages (full load, cold)
| Page | Load ms | LCP ms | CLS | API calls |
|---|---|---|---|---|
| `/dashboard` | 789 → 178 | 800 → 264 | 0 → 0 | 3 → 3 |
| `/discover` | 165 → 132 | 268 → 216 | 0 → 0 | 3 → 3 |
| `/classes` | 147 → 83 | 244 → 180 | 0 → 0 | 3 → 3 |
| `/recordings` | 184 → 100 | 244 → 164 | 0 → 0 | 3 → 3 |
| `/chat` | 136 → 106 | 220 → 188 | 0 → 0 | 4 → 4 |
| `/wallet` | 178 → 124 | 268 → 200 | 0 → 0 | 4 → 4 |
| `/profile` | 145 → 106 | 244 → 192 | 0.004 → 0.004 | 3 → 3 |
| `/notifications` | 604 → 106 | 488 → 176 | 0 → 0 | 3 → 3 |
| `/support` | 955 → 198 | 440 → 268 | 0 → 0 | 3 → 3 |
| `/faq` | 194 → 144 | 424 → 240 | 0 → 0 | 2 → 2 |
| `/terms` | 968 → 76 | 996 → 144 | 0 → 0 | 2 → 2 |
| `/privacy` | 640 → 118 | 680 → 140 | 0 → 0 | 2 → 2 |

Medians over the 12 pages: load **194 → 118 ms**, LCP **424 → 192 ms**, transferred KB **47 → 48** (the first run recorded several 3–17 KB pages, so its cache behaviour differed).

### Sidebar navigation (client-side clicks; content-ready ms / API calls)
| Step | Visit | Before → after |
|---|---|---|
| → `/discover` | first | 587 ms / 1 → 1152 ms / 1 |
| → `/classes` | first | 501 ms / 1 → 423 ms / 1 |
| → `/dashboard` | revisit | 479 ms / 0 → 128 ms / 0 |
| → `/classes` | revisit | 332 ms / 0 → 127 ms / 0 |
| → `/wallet` | first | 967 ms / 2 → 633 ms / 2 |
| → `/dashboard` | revisit | 297 ms / 0 → 209 ms / 0 |
| → `/wallet` | revisit | 242 ms / 0 → 166 ms / 0 |
| → `/discover` | revisit | 240 ms / 0 → 142 ms / 0 |

### API latency (12 sequential in-page GETs per endpoint)
| Endpoint | Median ms | p90 ms | This branch |
|---|---|---|---|
| `/api/students/dashboard` | 639 → 705 | 665 → 742 | **changed by this branch** |
| `/api/students/classes` | 209 → 471 | 237 → 843 | not changed |
| `/api/students/wallet` | 419 → 485 | 461 → 492 | not changed |
| `/api/students/me` | 301 → 341 | 650 → 348 | not changed |

### Other observations (identical in both runs unless stated)
- All 12 pages answered 200 and rendered; the API call count per page was identical before and after.
- Revisiting a sidebar page inside the 30 s window issued **0 API calls** in both builds: the existing stale-while-revalidate cache works in a real browser. After the change, revisits were ready in 127–209 ms.
- Horizontal overflow: **0 of 15** checks (5 pages × desktop / tablet / mobile), both builds. Screenshots were taken and inspected but are deliberately **not** committed (they show the account's personal data).
- One console error in both builds: a 404 for `/forgot-password`, prefetched from the login page. Student-web has no such page, so the login screen links to a missing route. **Pre-existing; not changed here.**
- ⌘K palette: before, no extra chunk; after, **1 extra JS chunk fetched on first open** (open took 73 ms vs 51 ms). That confirms the lazy load works and shows its small first-use cost.
- Logout returned 200 and the cookies were cleared in both runs (`/api/auth/me` then answers 200 with `user: null`).

### How to read these numbers (please do not over-read them)
- **The API timings do not show an improvement, and I am not claiming one.** The dashboard went 639 → 705 ms, but endpoints this branch did **not** touch also moved the same way or worse (`classes` 209 → 471, `wallet` 419 → 485, `me` 301 → 341). That is drift in the machine and network between two runs minutes apart.
- **The test account has no bookings** (0 classes, 0 teachers; it holds only a coin balance). With no booking rows Prisma skips the relation queries, so the dashboard change could not be exercised, and the stats code on real bookings is covered by unit tests only.
- **The page-load and LCP gains are plausible but unproven.** They point the same way as the deterministic bundle result (less JS, fewer fonts), but the baseline run was visibly slower for unrelated reasons (login 7.8 s vs 2.2 s, cache differences), and one run each cannot separate that from the change.
- What the run **does** establish: no functional regression in the 12 pages, the navigation cache, the lazy palette, the responsive layout, or logout.
- To turn this into evidence: repeat A/B/A/B on a quiet machine, 5+ runs per build, ideally against a staging database and an account that has bookings.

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
