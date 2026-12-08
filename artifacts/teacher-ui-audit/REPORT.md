# Teacher application UI/UX audit — branch `teacher-ux`

Scope: `apps/teacher-web`, signed-in teacher area. Verified against the real running app
(`next dev`, Chromium via Playwright) with one approved teacher account, **read-only**
(no form submits, uploads, bookings or onboarding). Signed out at the end of every run.

## What exists, and what the brief asked for that does not

The teacher app has 9 routes under `/teacher/*` and 4 teacher-related routes outside it.
Most sections named in the brief **do not exist in this codebase** and were not invented:
classes, courses, lessons, assignments, assessments, attendance, performance analytics,
AI language metrics, speaking/writing evaluation, progress tracking, reports. Messages =
Chat, Scheduling = Schedule, Live classroom = `/live/[sessionId]`.
Coins exist only as the "Coin Wallet" tab on Earnings (demo-class coins); everything else is ₹.

## Route-by-route status

| Route | Browser-verified | Status | Notes |
|---|---|---|---|
| `/teacher/dashboard` | 9 viewports | FIXED | slashed-zero numerals, refresh control stranded on its own row on phones, 22px panel links |
| `/teacher/schedule` | 9 viewports | FIXED | stat cards had no surface (`lm-panel` was never defined in this app); duplicate stat tile |
| `/teacher/sessions` | 9 viewports | FIXED | empty state gave no explanation or next step |
| `/teacher/students` | 9 viewports | FIXED | duplicate stat tile; four stacked cards pushed the list below the fold on phones |
| `/teacher/chat` | 9 viewports | FIXED | two panes side by side on phones (right one clipped), broken avatar images, hard-coded colours, undefined `navy-900`, no `<h1>`, unlabeled icon buttons |
| `/teacher/earnings` (+ Coin Wallet tab) | 9 viewports | FIXED | coin balance/transactions printed raw (no grouping, hyphen minus); three separate rupee formatters |
| `/teacher/profile` | 9 viewports | FIXED | broken hero avatar image, hex-coded gradients |
| `/teacher/notifications` | 9 viewports | PASS | no change needed; only the empty state was seen (account has no notifications) |
| `/teacher/wallet` | no | BLOCKED | client-side redirect to Earnings; read in code, not captured |
| `/live/[sessionId]`, `/session/[bookingId]` | no | BLOCKED | need a live booking; the account is read-only here |
| `/onboarding` | no | BLOCKED | account is already onboarded |
| Shell (sidebar, top bar, drawer, sign-out) | yes | FIXED | 28–36px controls, 9–10px captions; sign-out showed "session expired" |

## Defects found and resolved (15)

1. **Slashed-zero monospace numerals** (`0` rendered as `Ø`, `0/0`, `₹0`) in 7 components → Manrope tabular figures (`lm-figure`).
2. **`lm-panel` undefined** in teacher-web (copied from admin panel) → Schedule tiles had no card surface. Defined it.
3. **Two private `StatTile`s** (Students, Schedule) beside `MetricCard` → all use `MetricCard`.
4. **Coin figures** printed raw → `formatCoins` (grouping, `+`/true minus, zero stays `0`).
5. **Rupees formatted three ways**, one with a bare `toLocaleString()` that follows the runtime locale (server/client mismatch risk) → one `lib/format.ts`, locale pinned to `en-IN`.
6. **Chat unusable at phone width** → one pane at a time, back button.
7. **Chat design-token violations** (`amber-*`, `red-*`, `navy-900` which is not a token) and missing `<h1>`/labels.
8. **Broken avatar images** (Chat, Profile) → `Avatar` / `HeroAvatar` fall back to initials.
9. **Profile hero hex colours** → tokens.
10. **Touch targets**: top bar 36px, sidebar close 32px, sign-out 28px, panel links 22px → 44px on touch screens.
11. **Sidebar captions 9–10px** → 10–11px.
12. **Sessions empty state** → explains, distinguishes "no search match", offers a next step.
13. **Dashboard refresh button** on its own row on phones → stays on the title row.
14. **Students stats pushed the list down** → compact 2-up cards on phones; long figures wrap instead of truncating.
15. **Deliberate sign-out landed on login with "Your session expired"** (seen in the captures) → fixed; sign-out now lands on `/`.

### Number formatting
`formatCount / formatCoins / formatRupees / formatRupeesExact / formatRupeesCompact / formatRating`
(`apps/teacher-web/src/lib/format.ts`). Coerces through `Number()`, so `"0500"`→`500`, `"005"`→`5`,
`0`→`0`, missing→`—`. Clock times (`AvailabilityEditor` `09:00`), IDs and invoice numbers are
deliberately not routed through it. Invoice amounts now read `₹1,200.00` instead of `INR 1,200.00`.
Coin balances/ledger rows were never modified, only displayed differently.

## Not a defect: the 404 on `unread-count`
The first capture logged 67 `404`s for `/api/teachers/notifications/unread-count`. The route file
exists and was in the build manifest; the 404 came from a stale dev server. After a restart it
answers `401` unauthenticated and `200` signed in. It is **not** something this branch fixed.

## Evidence
`artifacts/teacher-ui-audit/{before,after}/{desktop,tablet,mobile}/` — viewport + full-page PNG per
route per viewport (1920×1080, 1440×900, 1366×768, 1024×768, 768×1024, 430×932, 390×844, 375×812,
360×800), plus the Coin Wallet tab and the mobile nav drawer in `after/`. `before-report.json` /
`after-report.json` hold per-capture metrics (horizontal overflow, off-screen elements, console
errors, failed requests, small targets).
*Screenshots are not committed* (32 MB of binaries into shared history); they exist locally. The
`after/` run pre-set the cookie-consent choice in the test browser so the banner did not cover
content; `before/` has the banner.

| Metric (72 captures each) | Before | After |
|---|---|---|
| Horizontal page overflow | 0 | 0 |
| Off-screen elements | 0 | 0 |
| Console errors / failed requests | 67 / 67 (stale dev server) | 0 / 0 |
| Controls < 32px on dashboard @375 | 5 | 2 |

## Tests
`tsc --noEmit` clean. `eslint --max-warnings 0` clean. `vitest run` in teacher-web: **82 files /
699 tests passed, 0 failed.** New: `format.test.ts` (16), `MetricCard.test.tsx` (4),
`earnings/page.coin-format.test.tsx` (3), one `AppShell` sign-out test.
Route protection (unauthenticated): every `/teacher/*` page 307→`/login/teacher?next=…`, every
teacher API 401.

## Known limitations / needs manual attention
- **Student side not browser-verified.** `AppShell`, `Sidebar`, `TopBar`, `Panel` and `MetricCard`
  are shared with `/student/*` inside teacher-web. Changes are size/spacing only and unit tests
  pass, but only a teacher account was available.
- **Not exercised (read-only account):** form submits, profile save, availability editing, chat send,
  file upload, live classroom, "older transactions" paging in a browser (unit-tested only),
  populated notifications/charts/ledgers. Coin grouping with large balances is unit-tested; this
  account's balance is 0.
- **Cookie banner** covers about a quarter of a phone screen. It is the shared `CookieConsent`, which
  the frozen marketing homepage also renders, so it was left alone.
- Schedule Week/List toggle (30px) and day switches (44×24) are below 44px but meet WCAG 2.2 AA (≥24px).
- Profile `.toFixed(0)` commission figures are not thousands-grouped.
- Dashboard header prints the browser time zone during render; a server/client time-zone
  difference could raise a hydration warning. None was observed.
- Vitest on Windows must be started from an upper-case drive path (`C:\…`, e.g. PowerShell);
  from `c:/…` every component test fails with "failed to find the runner" — also true on the
  untouched baseline.

## Files modified (26, 30 commits, one commit per file)
`globals.css`; `app/teacher/{chat,dashboard,earnings,profile,schedule,sessions,students}/page.tsx`;
`components/dashboard/{ActionCenter,ActivityPanel,ActivityRow,EarningsChart,MetricCard,Panel,ReviewsPanel,dashboard-utils}`;
`components/layout/{AppShell,Sidebar,TopBar}`; `lib/{auth-client.tsx,format.ts,sign-out-intent.ts}`;
tests: `format.test.ts`, `MetricCard.test.tsx`, `earnings/page.coin-format.test.tsx`, `AppShell.parallel-auth.test.tsx`.
