# Admin Portal — Performance, Responsiveness and Sidebar Audit

**Overall result: PARTIALLY OPTIMIZED**

Two things are clearly improved and verified: the number of requests every page makes (about 51 → 22, −57%) and the
Reports & Analytics page (LCP 2380 → 976 ms, −59%). The mobile drawer is faster and now behaves correctly with keyboard
and screen readers (62/62 behaviour checks pass). First-load metrics on most other pages did **not** measurably change, and
the mobile timing comparison is too noisy to claim an improvement. The remaining latency is the round trip to the remote
database, which this work could not remove. See "Remaining bottlenecks" and "Not measured".

## How the numbers were taken (read this before the tables)

| Item | Value |
|---|---|
| Server | `next start` of a **production build**, on the audit machine, port 3101 |
| Database / Redis | the real remote production-backed Supabase pooler (ap-south-1) and Upstash, **not** local |
| Data | read-only; no form was submitted; the account logged in as Super_admin |
| Baseline build | commit `967224b` (before any performance change) |
| After build | final commit on `final-backend-audit` |
| Method | fresh browser context per sample, median of 3, `scripts/perf-measure.mjs` |
| Mobile | 390x844, touch, Chromium CPU throttle 4x |
| Dev vs production | dev-server numbers were discarded (see below); only production-build numbers are reported |
| Staging / real production | **not available / not measured** |

Caveats that affect how far these numbers can be trusted:

* Three `next dev` servers (admin, teacher, student) were started on this machine during the session and competed for CPU.
  Port 3001, where the first production server ran, was taken over by the admin dev server; the production build was moved to 3101.
  One mobile pass taken against that dev server was thrown away.
* The **mobile baseline overlapped that CPU contention**; run-to-run spread on throttled mobile was large (the same route
  moved by more than 2x between two "after" runs). I do not claim a mobile first-load improvement.
* Every database statement costs about 230 ms from this machine (measured, see below). That dominates server time and would
  be far smaller with the app and database in the same region. Deployed numbers will differ.
* A network outage (DNS failure for Redis, database unreachable) hit one run; it was discarded and rerun.

## Route-by-route (desktop 1440x900, production build, median of 3)

Full tables, including mobile, are in `performance-reports/before-after.md`; raw data in the JSON files beside it.

| Route | LCP ms before → after | Requests before → after | Note |
|---|---|---|---|
| /analytics | 2380 → 976 | 52 → 23 | 10 database round trips → 3 |
| /students | 768 → 744 | 81 → 23 | 17 third-party avatar requests removed, row prefetch removed |
| /teachers | 740 → 832 | 62 → 25 | LCP change within noise |
| /payments | 740 → 820 | 63 → 24 | LCP change within noise |
| /live | 1804 → 656 | 55 → 22 | CLS 0.052 → 0; cause not isolated, may be noise |
| Median across 21 routes | 672 → 724 | 51 → 22 | LCP/TBT: no improvement, differences are inside run-to-run noise |

Server TTFB is unchanged (about 210–230 ms) on all routes: it is one database round trip for the session check and was not changed.
CLS is 0 on every route except `/live` before.

## Sidebar and navigation audit

| Check | Before | After | Result |
|---|---|---|---|
| Links prefetched on every page load | 16 (each one renders the layout and re-checks the admin session in the database) | 0 for the sidebar; prefetch only on hover, focus or touch | Fixed |
| Table-row detail links prefetching | up to 20 per list page | none | Fixed |
| Closed drawer reachable by Tab / screen reader | yes (off-screen but focusable) | hidden below `lg` | Fixed |
| Focus on open / on close | not managed | into the drawer / back to the menu button | Fixed |
| Escape, overlay click, close button, link click close the drawer | Escape and link click worked | all four verified | PASS |
| `aria-expanded`, `aria-controls`, `aria-current` | present | present | PASS |
| Page scroll behind the drawer | shell is fixed height, main scrolls | verified: document does not scroll | PASS |
| Height on mobile browsers | `100vh` (clipped under browser chrome) | `100dvh` | Fixed |
| Overlay | `backdrop-blur` | plain translucent navy (blur is costly on mobile GPUs) | Changed |
| Drawer open / close (390x844, median of 3) | 337 / 356 ms | 50 / 64 ms (measurement noise ±20 ms) | Improved |
| Client-side sidebar navigation, median of 10 targets | 8 targets, first noisy run 0.7–2.3 s | 657–674 ms | Not a clean comparison, see below |

Hover-prefetch did not measurably speed up navigation: with a 300 ms hover before the click the median was 657 ms, against
674 ms with no hover. Pages are dynamic, so a prefetch can only fetch the shared layout and the loading skeleton, not the
data. It was kept because it removes about 16 server renders per page load at no measurable latency cost, not because it is faster.
The baseline navigation timings were taken during the CPU contention above, so they are not a reliable comparison.

## API and database latency

Measured with a read-only script that timed each analytics query alone: **every statement takes about 230 ms** (the network round
trip to the remote pooler), whatever it counts. `topTeachers` (sorted by relation count) is the only one noticeably slower (about 320 ms).

* The shared database package sets `connection_limit=1` (needed for the pooler, and shared with the Teacher and Student portals).
  Queries therefore queue on one connection and **`Promise.all` cannot make them parallel**. My first change, a `Promise.all`
  over the ten analytics queries, produced no improvement and was replaced.
* Analytics: the eight scalar metrics now run as **one read-only SQL statement**; the two list queries stay on Prisma. I compared the result
  against the old Prisma queries on every metric first (identical values). 10 round trips → 3.
* `Promise.all` was also applied to courses (courses + languages), complaints (students + teachers) and teacher detail
  (profile + payouts). These cost nothing and help where the pool is larger; **no improvement was measured here** with a
  one-connection pool.
* Privacy: `/students` sent every student name to `api.dicebear.com` to draw an avatar (17 requests per page, a third-party
  data leak, and a request to a host outside our control on every page view). Replaced with local initials; the host was
  removed from the Content-Security-Policy `img-src`. No other page loads remote images.
* Analytics calculations were not changed.

## Frontend

* JS transfer per page is 159–200 KB; unchanged. No new dependencies were added.
* `Image` import removed from students; sidebar prefetch handlers added; shell uses `h-dvh`; blur removed.
* No code splitting was added: there is no heavy client component to split on the pages measured.

## Responsive testing

Screenshots in `optimized/{desktop,tablet,mobile}/` for `/`, `/analytics`, `/students` at 11 viewports, plus the open drawer at
390x844 and 768x1024. Every combination was checked for horizontal page overflow: **33 of 33 pass (0 px overflow)**.

| Group | Viewports captured | Not captured |
|---|---|---|
| Desktop | 1920x1080, 1440x900, 1366x768, 1280x720 | 1600x900 |
| Tablet | 1024x768, 820x1180, 768x1024 | none |
| Mobile | 430x932, 390x844, 375x812, 360x800 | 414x896 |

Screenshots were produced by the script and I have not reviewed each of the 35 images by eye; the overflow check is numeric.

## Test results

| Check | Result |
|---|---|
| Behaviour checks (`test-results/behaviour-checks.json`) | **62 PASS / 0 FAIL** |
| admin-panel vitest | 104 / 104 PASS (18 files) |
| `tsc --noEmit` (admin-panel) | PASS |
| ESLint on every changed file | PASS |
| Production build | PASS |
| Merge with Paarth's `origin/main` | clean, no conflicts; tests above rerun after the merge |
| Lighthouse / INP | **NOT RUN** |
| Contrast re-crawl at all 9 viewports after these changes | **NOT RUN** (last crawl predates the performance changes) |
| Baseline screenshots at the performance viewports | **NOT RUN** (none exist; the earlier UI audit "before" set uses different pages and states) |
| Staging, real production | **BLOCKED** (not available) |
| Tablet performance timings | **NOT RUN** (tablet covered by screenshots, overflow and drawer checks only) |
| Dark-theme re-check | **NOT RUN** |

An early run of the behaviour checks failed 3 of 62: focus did not move into the drawer, and the "no prefetch storm" check
found 10 prefetches. Both were real: the closed drawer is `visibility:hidden`, so focus has to wait for the transition to start,
and list rows and the header bell were still prefetching. Both were fixed and the checks rerun to 62/62.

## Files modified

* `src/components/layout/sidebar.tsx`, `src/components/layout/top-nav.tsx`, `src/app/(dashboard)/dashboard-client.tsx`
* `src/app/(dashboard)/analytics/page.tsx`, `students/page.tsx`, `teachers/page.tsx`, `classes/page.tsx`, `payments/page.tsx`,
  `complaints/page.tsx`, `courses/page.tsx`, `teachers/[id]/page.tsx`
* `next.config.ts` (CSP)
* `scripts/perf-measure.mjs` (new, read-only harness)

## Remaining bottlenecks

1. **Database round trip (about 230 ms per statement here).** Every navigation pays one for the session check in the layout plus
   one per page query, so navigation is about 0.4–0.9 s from this machine. Fixing it means co-locating or caching, or raising the
   pool size in the shared database package, which affects the Teacher and Student portals and was deliberately not changed.
2. **Unpaginated lists.** Courses, invoices, recordings, reviews and languages fetch every row with no limit. Fine at current
   data volume (about one course, a handful of rows) and not changed, but they will slow down as data grows.
3. **Session check on every navigation by design** (security: access revocation, 15 s client router cache). Left as is.
4. Mobile first-load JS execution (TBT several hundred ms under 4x throttle) is untouched and needs a clean re-measurement.

## Not measured, stated plainly

INP, Lighthouse scores, real-user data, staging, deployed production, and a clean mobile baseline. Nothing here was invented to fill those gaps.
