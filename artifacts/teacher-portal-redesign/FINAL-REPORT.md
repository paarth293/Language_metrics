# Teacher Portal Redesign — Final Report

Branch `teacheruifix` (based on `origin/main` de4825c). Scope: `apps/teacher-web`, teacher role only.
All measurements below were taken from a local production build (`next build` + `next start -p 3100`) logged in as a real teacher account, read-only. Nothing was submitted, uploaded, booked or paid.

**Status: PARTIALLY COMPLETED** — see section G for exactly what was and was not verified.

---

## A. Initial Audit

### A.1 Route inventory

The teacher portal has **8 pages** plus one redirect. Several sections named in the brief (courses, assignments, assessments, attendance, AI metrics, reports, settings as a separate page) **do not exist in this app**; nothing was invented for them.

| Route | Purpose | Audited |
|---|---|---|
| `/teacher/dashboard` | Greeting, next class, KPIs, earnings chart, week agenda, activity | yes |
| `/teacher/schedule` | Week/list calendar, working hours editor | yes |
| `/teacher/sessions` | Upcoming/past sessions | yes |
| `/teacher/students` | Student roster, level filter | yes |
| `/teacher/chat` | Conversations | yes |
| `/teacher/earnings` | Earnings, wallet, invoices, payouts | yes |
| `/teacher/profile` | Profile, availability, documents | yes |
| `/teacher/notifications` | Notifications | yes |
| `/teacher/wallet` | Redirects to `/teacher/earnings` | n/a |

Shared shell: `AppShell`, `Sidebar`, `TopBar`. Student routes live in the same Next app and reuse `AppShell`/`Sidebar` (see G).

### A.2 Baseline capture

104 captures = 8 routes × 13 viewports (1920×1080, 1600×900, 1440×900, 1366×768, 1280×720, 1024×768, 820×1180, 768×1024, 430×932, 414×896, 390×844, 375×812, 360×800), plus full-page shots at 1440/768/375. Raw data: `before-report-complete.json`; images: `before/`.

### A.3 Measured root causes of "light on light"

| Finding | Measured |
|---|---|
| Card border `rgba(indigo,.10)` on white / cream | 1.21 : 1 |
| White card fill vs cream page background | 1.14 : 1 |
| Inner stat tiles (`bg-surface` + 40–60 % opacity border) | ≈ 1.1 : 1, effectively invisible |
| `text-subtle` `#8a93a6` on white | 3.09 : 1 (fails AA) |
| Badge text on its own 10 % tint: success / warning / danger | 3.09 / 2.42 / 3.59 : 1 (fail AA) |
| "Pending" badge | 2.07 : 1 |
| Active sidebar row tint vs sidebar | 1.09 : 1 |
| Earnings hero: white text on gold | 2.64 : 1 |
| Undefined design tokens used in code | `gold-dark`, `gold-950` (rendered as nothing) |
| Text below 11 px | 670 instances across the 104 captures |
| Form controls with no accessible name | 156 instances (Profile) |
| Heading level skips | 65 instances |
| Low-contrast text found by the audit | 204 instances |

### A.4 Navigation / behaviour findings (baseline, real browser)

- Mobile drawer: **Escape did not close it** (baseline script hung until a fallback fired). Body scroll was not locked. Closed drawer links stayed in the tab order. No skip link.
- Layout shift on cold load: Schedule 0.286, Students 0.074, Profile 0.062, Dashboard 0.028.
- Skeletons did not match the real layout (one generic dashboard skeleton reused for Students/Profile/Earnings; 140 px Schedule tiles).

---

## B. Design System

All tokens live in `apps/teacher-web/src/app/globals.css`. Structure: primitives → semantic tokens → `@theme` mapping. Teacher-only additions are scoped to `.app-shell[data-portal="teacher"]` (the attribute is set by `AppShell` only when `requiredRole === "TEACHER"`), so the marketing homepage, auth pages and student routes keep their existing palette.

### B.1 Edges and elevation (teacher scope)

| Token | Before | After | Contrast on white |
|---|---|---|---|
| `--border` (cards, dividers) | indigo α .10 | indigo α .18 | 1.21 → **1.43** |
| `--border-strong` (hover, sidebar edge) | α .18 | α .30 | 1.43 → **1.88** |
| `--border-control` (inputs, selects, switches) | α .40 | α .52 | 2.40 → **3.32** (≥ 3 : 1, WCAG 1.4.11) |
| `--shadow-level-1/2` | faint | two-part, stronger | — |

Card edge contrast measured on the live page (1440×900, 43 cards): median **1.43**, min 1.27 (before: median 1.21, min 1.10). Card edges are deliberately kept below 3 : 1 because cards are containers, not controls; separation comes from edge + shadow + inset tiles. Form-control edges meet 3 : 1.

### B.2 Text

| Pair | Ratio |
|---|---|
| `--text` `#1a1547` on cream | 14.87 |
| `--text-muted` `#4e5674` on white | 7.22 |
| `--text-subtle` (app) `#5f6880` on white / cream / inset | 5.56 / 4.89 / 4.72 (was 3.09) |
| Cream text on navy hero | 15.39 |

### B.3 Status palette (`.lm-status` chip, `data-tone`)

| Tone | Text | Background | Ratio |
|---|---|---|---|
| success | `#0b6150` | `#e1f3ec` | 6.42 |
| warning / pending | `#7a4f0d` | `#fbf0d3` | 6.27 |
| danger | `#a0271e` | `#fdebe9` | 6.50 |
| info | `#3d32a0` | `#ecebfc` | 8.26 |
| neutral | `#3f4659` | `#eceef2` | 8.10 |

Dark-mode values exist for every token above; **dark mode was not screenshotted or audited in a browser** (see G).

### B.4 Shared components added (`apps/teacher-web/src/components/ui/`)

`PageHeader`, `SearchField`, `Tabs` (roving tabindex, arrow/Home/End keys, `aria-controls` tabpanels, `segmented` and `underline` variants), `FilterChips` (`aria-pressed` group), `Skeleton`/`SkeletonCard`. `StatusBadge` rewritten on the status palette.

`packages/ui` (Card, Badge, Button, Input) is shared with student-web and was **not edited**. Badge colours are fixed by re-pointing the legacy tokens inside the teacher scope instead.

### B.5 Type scale

Minimum text is now 11 px (labels/kbd) and 12 px for captions and body support. Previously 9–10 px was used in 670 places.

---

## C. Implemented Changes

**Tokens / shell** — `globals.css`; `AppShell.tsx`; `Sidebar.tsx`; `TopBar.tsx`.
- Skip link + `<main id="main-content">`; `data-portal="teacher"` scoping.
- Drawer: Escape closes, outside-click closes, body scroll locked while open and restored on close, focus moves into the drawer, Tab is trapped inside it, focus returns to the menu button on close, closed drawer is `visibility:hidden` so its links leave the tab order. Nav click closes the drawer and navigates (path change and closed state verified; whether it is a soft navigation was not separately instrumented); browser Back while open closes it.
- Active nav item: filled tint + ring + 4 px brand bar + heavier icon (was 1.09 : 1).
- Nav targets 44 px on touch, 40 px on desktop.
- **Bug found by measurement and fixed:** Tailwind's `--color-border*` aliases are resolved at `:root`, so the scoped `--border*` overrides initially had no effect on `border-border` utilities (the audit still read 1.21 : 1). The aliases are now restated inside the teacher scope; the live page now measures 1.43.

**Pages**
- Students — PageHeader, SearchField, FilterChips, layout-matched skeleton, semantic `<ul>/<li>` cards with inset stat tiles in `<dl>`, level chip.
- Sessions — PageHeader, Tabs with tabpanel, SearchField, skeleton, error card, status chips, live-class card emphasis.
- Earnings — PageHeader + underline Tabs; flat navy hero cards (fixes white-on-gold 2.64 : 1); status chips; wallet-tab skeleton and error state; **wallet and invoices requests are now lazy** (only fetched when the Wallet tab is opened).
- Profile — labelled fields (`useId` + `htmlFor`), aria-labels on time inputs and slot buttons, flat hero, skeleton, `role="alert"/"status"` messages, document status chips; undefined `gold-950` removed; the decorative fake "camera" hover overlay (no behaviour behind it) removed.
- Notifications — PageHeader, Tabs, skeleton, opaque status-token tiles replace raw amber, accessible toasts, unread items have a border + "Unread" chip (not colour alone); read items no longer faded with `opacity-80`.
- Schedule — PageHeader with "Working hours" action, Week/List `Tabs`, correctly sized skeleton, 40 px nav buttons on touch, legend 12 px, spacer glyph removed from the week strip.
- Dashboard — quick-link targets 44 px on touch; chart bars min 24 px; (rest of the dashboard was already structurally sound and inherits the new tokens).
- Chat — type-size floor only; empty-state heading is now an `h2`.
- `teacher/error.tsx`, `teacher/loading.tsx` rewritten on tokens and the shared skeleton.

**Not touched on purpose:** `packages/ui/*`, `features/home/*`, `app/(public)/page.tsx`, `components/ui/Reviews.tsx` (marketing), business logic, API calls, auth, payments, AI scoring.

**Tests added:** `AppShell.drawer.test.tsx` (7), `Tabs.test.tsx`, `SearchField.test.tsx` (also FilterChips), `StatusBadge.test.tsx`.

---

## D. Performance Results (measured only)

Method: Playwright + Chromium against `next start`; cold loads use a fresh cache-less context per run (5 runs, median); navigation rounds visit pages in sequence (3 rounds); idle-return waits 36 s past the 30 s freshness window. The API is the real production backend (the repo's `.env`), so network/DB latency is part of every number.

### D.1 The reported symptom — "returning to a previous sidebar page is slow"

**Not reproduced.** On the unmodified main build, returning to an already-visited page painted from the client cache in a median **27 ms** (p95 618 ms includes a few refetches past the 30 s window), with 0.17 API calls per navigation. A return after the 30 s window painted in 35–121 ms and refetched in the background. First visits to a page cost 400–700 ms and are dominated by database round-trips (the DB package uses `connection_limit=1`, so a page that makes several requests serialises them). `next dev` compilation on first visit is a plausible source of the perceived slowness during development but was **not measured**.

### D.2 What the change does and does not improve

Load-independent (deterministic) results:

| Metric | Before | After |
|---|---|---|
| Earnings first-load API calls | 5 | **3** (wallet + invoices now lazy) |
| JS requests / transfer, cold | 29 / 427 KB | 29 / 429 KB |
| Cold CLS — Schedule | 0.286 | **0.012** |
| Cold CLS — Students | 0.074 | 0.055 |
| Cold CLS — Profile | 0.062 | 0.061 |
| Cold CLS — Dashboard | 0.028 | 0.029 |
| Cold CLS — Sessions | 0.0004 | 0.023 |
| Cold CLS — Chat / Earnings / Notifications | 0.0004 | 0.0009 |

All CLS values are below the 0.1 "good" threshold; Sessions got slightly worse (0.0004 → 0.023) because the new skeleton is not an exact match for the loaded layout.

### D.3 Timing — noisy, do not over-read

This machine was heavily and unevenly loaded while the "after" runs were taken (an IDE installer drove total CPU between 6 % and 100 %; load was sampled at 87–100 % several times before runs). Content-ready medians (ms; ready = `h1` present and no skeleton):

| Page | Before | After run 1 | After run 3 | After final |
|---|---|---|---|---|
| dashboard | 949 | 934 | 1159 | 832 |
| schedule | 781 | 954 | 1009 | 797 |
| sessions | 817 | 933 | 1201 | 892 |
| students | 975 | 1513 | 1685 | 781 |
| chat | 1359 | 2127 | 1710 | 1459 |
| earnings | 1084 | 1988 | 1512 | 1605 |
| profile | 1008 | 2133 | 1465 | 1334 |
| notifications | 1072 | 1976 | 1137 | 1241 |

A fifth run taken while the CPU was pinned (`perf/after-run2-cpu-contended.json`) was 2–3 s on every page, including pages that were fast in other runs, confirming the machine, not the code, drives the spread. Revisit medians for the four "after" runs were 23, 51, 57 and 67 ms vs 27 ms before; return-to-dashboard 24–69 ms vs 28 ms. **I cannot separate a real regression or improvement of cold load time from this noise, and I am not claiming either.** A clean A/B would need an unloaded machine and an interleaved before/after build; that was not done.

Raw data: `perf/*.json`.

---

## E. Testing

| Check | Result |
|---|---|
| `vitest run` (teacher-web, 89 files) | **764 / 764 passed** (run twice; second run after the final code change) |
| `tsc --noEmit` | clean |
| `eslint --max-warnings 0 src` | clean |
| `next build` | succeeds (all 8 teacher routes, `/teacher/wallet`, student routes prerender) |
| Drawer, real Chromium at 375×812 and 820×1180 (`interact-after.json`) | closed drawer: 0 tab stops inside; open: focus lands on Close, **0 focus escapes in 14 Tabs**, Escape closes and restores scroll and focus to the menu button, overlay click closes, nav click navigates and closes, Back-while-open closes |
| Skip link | first Tab stop on the dashboard |
| Automated page audit, 104 captures (8 routes × 13 viewports) | see table below |

Two real-browser defects were found by measurement and fixed: the drawer did not take focus on open (it is invisible in its first frame; jsdom cannot catch this), and the border-alias scoping bug described in C.

### Automated audit, before → after (all 104 captures)

| Metric | Before | After |
|---|---|---|
| Horizontal overflow (doc or main) | 0 | 0 |
| Console errors / failed requests | 0 | 0 |
| Pages with exactly one `h1` | — | 104 / 104 |
| Low-contrast text (WCAG 1.4.3, measured per element) | 204 | **0** |
| Text < 11 px | 670 | **0** |
| Controls without an accessible name | 156 | **0** |
| Heading level skips | 65 | **0** |
| Interactive targets < 24 px | 66 | 66 (see G) |

---

## F. Screenshot Evidence

`artifacts/teacher-portal-redesign/`

- `before/<section>/` and `after/<section>/` — 131 images each. Sections: `dashboard`, `students`, `classes-and-calendar` (schedule + sessions), `earnings-and-payouts`, `profile-and-settings`, `notifications`, `messages` (chat), `navigation` (open drawer, sidebar active + focus ring).
- Naming: `<page>__<desktop|tablet|mobile>-<W>x<H>.png`; `__full` = full-page at 1440/768/375.
- `before-report-complete.json`, `after-report-all.json` — per-capture audit data (overflow, contrast offenders, tiny text, targets, headings, card edges).
- `interact-before.json`, `interact-after.json` — drawer/keyboard probe.
- `perf/` — raw performance runs.

I viewed the key screens before and after (dashboard, students, schedule, sessions mobile, earnings, profile, the open mobile drawer). Not every one of the 262 images was individually inspected; the remaining ones were covered by the automated audit.

Caveat: in some **full-page** shots the sidebar appears over the content. That is an artefact of how the full-page capture stretches the viewport, not an app layout bug (the viewport shots are correct).

---

## G. Remaining Issues and Limits

1. **Scope that does not exist:** courses, assignments, assessments, attendance, AI metrics, reports — no such teacher pages.
2. **Not exercised (production data, read-only rule):** every mutating flow — saving profile, uploading documents, saving working hours, booking, live class (LiveKit), payments (Cashfree), AI evaluation, sending chat messages, marking notifications read. Their code paths were restyled/relabelled only; behaviour is covered by the existing unit tests (764 pass), not by a browser run.
3. **Student portal:** the student routes share `AppShell`/`Sidebar` inside teacher-web. `data-portal` is only set for TEACHER, and jsdom tests cover the shared drawer, but **no student account was available, so student routes were not browser-verified.** `packages/ui` and student-web / admin-panel sources were not changed.
4. **Dark mode:** tokens added, not browser-verified.
5. **Not captured:** the open Working-hours modal, dropdown/popover states, toasts, hover states. Their colours come from the same tokens, but they were not screenshotted.
6. **Small targets (66 flagged by a strict `< 24 px` rule):** 56 are the availability on/off switches (43 × 24 px — exactly the WCAG 2.2 SC 2.5.8 minimum); 7 are the dashboard week-agenda day buttons at 1024 px wide (21 × 69 px; they have ≥ 6 px gaps, which satisfies the 2.5.8 spacing exception); 3 are schedule class blocks (23 × 30 px) whose width is data-driven by overlapping classes. Not changed.
7. **Cold-load timing** could not be compared cleanly (section D.3). Profile CLS (0.061) is essentially unchanged and Sessions CLS rose slightly (0.023); both remain under 0.1.
8. **Card edges are 1.43 : 1**, not 3 : 1, by design (section B.1).
9. The audit's own "interactive element" and "card" detection is heuristic; a manual screen-reader pass was not done.
10. Measurements ran against the production backend with the supplied teacher account; each browser session was signed out afterwards.
