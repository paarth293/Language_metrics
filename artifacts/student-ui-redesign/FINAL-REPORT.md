# Student portal UI redesign: final report

Branch `studentuifix` (worktree `Language_metrics-student`, from `origin/main` de4825c). Local commits only, not pushed.

## 0. Scope: what exists and what does not

The brief describes a larger product than the student app contains. The student portal has these routes: `/login`, `/dashboard`, `/discover`, `/classes`, `/recordings`, `/chat`, `/wallet`, `/profile`, `/notifications`, `/support`, `/faq`, `/terms`, `/privacy`, `/teacher/[id]`, `/teacher/[id]/book`, plus `/onboarding` and `/live/[sessionId]`.

**Not present, so not audited:** courses, lessons, assignments, assessments, speaking/writing/reading practice, AI language metrics, achievements, analytics, messages beyond chat, a calendar page, billing pages, charts, data tables, date-picker components (booking uses a native `datetime-local`), and a collapsible sidebar. Nothing was invented to fill these gaps.

**Not captured:** `/onboarding` (redirects away for an onboarded student) and `/live/[sessionId]` (needs a live session).

Method: one real student account, **read-only** (no form submits, bookings, top-ups or profile saves), signed out at the end of every run. The server was the production build of this branch on :3012; `.env` copies were deleted afterwards. Because `CASHFREE_ENV` is production, no payment flow was exercised.

## 1. Overall design quality

The portal already had a mature token system and shared primitives (`Panel`, `Pill`, `PageHeader`, `Segmented`, `Dialog`). The problems were therefore **not** a missing design system. They were:

1. Status colours (teal, coral, gold) and "subtle" grey used as text failed 4.5:1 in light mode, and the dark-mode brand colour failed as link text.
2. Portalled overlays (command palette, notification panel, top-up dialog) sat outside `.app-shell`, so the contrast overrides never reached them.
3. Four screens bypassed the system with `bg-white`, `amber-700`, `red-500`, `text-gray-200`, hex gradients and `bg-navy` buttons: the teacher profile, the booking page, recordings, and login. In dark mode the teacher pages were unreadable (headings at 1.15:1, the Book button invisible).
4. The sidebar active state was a 10% gold tint, about 1.07:1 against the white sidebar.
5. Focus rings and form-field borders were below 3:1.

All of these were fixed at the token level where possible and at the call site where not. Result: **234 measured contrast failures before, 0 after**, across 15 routes and 3 overlays in both themes.

Remaining visual notes are in section 10.

## 2. Route-by-route audit

Contrast figures are "failing measurements, before → after" (light and dark, 1440 and 390 wide).

| Route | Color consistency | Alignment | Responsive | Visual status |
|---|---|---|---|---|
| /login | Was gold-on-cream links (2.4–2.6:1), serif heading. Now tokens, `Button`, `InlineError`. 2 → 0 | Fixed unlabeled email field (`htmlFor`) | No overflow at 13 sizes | Good |
| /dashboard | 14 → 0 (gold avatar on navy hero, subtle text, chevron) | Level card has a real empty state | No overflow | Good |
| /discover | 20 → 0 (teal "Next opening" text) | Consistent | No overflow | Good |
| /classes | 6 → 0 | Consistent | No overflow | Good |
| /recordings | Was amber/orange off-brand. 2 → 0. Rebuilt on `PageHeader`, `Segmented`, `EmptyState`, `Pill` | Subtitle was 17 px, now 13 px like every page. Hover-only play overlay now keyboard-reachable | No overflow | Good (empty state only: no recordings on this account, so the card grid was not seen rendered) |
| /chat | 8 → 0 | Consistent | No overflow | Good |
| /wallet | 22 → 0 (teal text, faint "Worth ₹" caption on navy) | Consistent | No overflow | Good |
| /profile | 10 → 0 (coral error text, hero captions, password-rule check mark) | Consistent | No overflow | Good |
| /notifications | 18 → 0. Read items were dimmed with opacity; amber icon tile was a bright block in dark mode. Unread now has a brand accent bar | Had no breadcrumb, so the title sat ~25 px higher than other pages. Fixed | No overflow | Good |
| /support, /faq, /terms, /privacy | 3 / 2 / 2 / 2 → 0 | Consistent | No overflow | Good |
| /teacher/[id] | 26 → 0. Was `bg-white` cards in dark mode. Now `Panel`, navy hero like the dashboard, gold CTA | Consistent | No overflow | Good |
| /teacher/[id]/book | 64 → 0. Same cause. Rebuilt render on `Panel`, `Button`, `InlineError`, labelled fieldset | Disabled demo option uses muted colour instead of 50% opacity | No overflow | Good |
| Overlays: command palette, notification panel, top-up dialog | 12 / 12 / 9 → 0 | n/a | Mobile drawer and tablet drawer captured | Good |

## 3. Color and theme audit

Method: a script in the real browser walks every visible text node and SVG icon, resolves the effective background by compositing ancestor backgrounds (alpha-aware), and computes the WCAG contrast ratio. Large text uses 3:1, icons use 3:1, other text 4.5:1. Transitions were disabled during measurement so theme changes do not produce mid-fade readings. Full data: `contrast-audit/before-contrast.csv` and `after-contrast.csv` (route, theme, viewport, element, text, foreground, background, measured ratio, required ratio, result).

| | Before | After |
|---|---|---|
| Measurements | 4,771 | 4,769 |
| Failures | 234 (130 light, 104 dark) | **0** |
| Distinct failing colour pairs | 39 | 0 |
| Lowest measured | 1.07:1 | 4.53:1 |

The check discriminates: the tightest passing pair after is 4.53:1 against a 4.5:1 requirement.

**Colours standardised (tokens in `globals.css`):**
- Light `--color-trust` teal-500 → teal-700 (text on white 3.5:1 → 6:1+).
- Light `--color-alert` coral-500 → coral-700 (4.08 / 3.75 → 6.4:1+).
- `--text-subtle` baked in at `#5f6880` (light) and `#949db0` (dark). Previously only applied inside `.app-shell`, so portalled overlays kept `#8a93a6` (2.5–3.1:1).
- Dark `--color-brand` indigo-400 → indigo-300 (link text 3.4–4.0 → 6.5:1+), `--color-brand-on` is now dark in dark mode, accent and info lifted likewise.
- New `--border-control` (3.9:1 light, 4.8:1 dark) for input, select, textarea edges. Applied by re-pointing `--color-border` on form elements, so error and focus border utilities still win.
- Focus ring: 45% gold (≈1.5:1) → two-tone surface gap + brand ring.
- The old `.app-shell` / `.aa-contrast` override blocks were removed (their values now live in the tokens).

**Light-on-light issues found and fixed:** pale-gold active nav on white sidebar; unread notification tint; gold links on cream; `text-gray-200` empty stars; level-ladder current marker (gold, 2.6:1) and unreached labels on navy; 50%-opacity dimming on read notifications and disabled booking options.

**Remaining contrast issues:** none measured. Caveats on the measurement: dark mode was sampled at 1440 and 390 wide only; backgrounds that are gradients or images are skipped (40 elements before, 0 after, because the teacher hero gradient was replaced). Disabled controls are exempt under WCAG and excluded from the failure count (8 rows before, 12 after).

Card-versus-page separation (white card on cream page) is carried by a 1px indigo-tinted border plus a soft shadow, about 1.2:1. WCAG does not require 3:1 for card edges and I left it unchanged; see section 10.

## 4. Card and component audit

- **Cards/panels:** all signed-in screens use `Panel`/`Card` (`rounded-xl border bg-surface shadow-level-1`). The four drifting screens now do too. Accents stay selective: navy hero cards, gold for conversion CTAs only, teal and coral only for status.
- **Typography:** one scale (page title `lm-page-title`, 14px panel headings, 13px body/description). The login heading was serif and the recordings subtitle 17 px; both aligned. Micro-labels raised from 9–10 px to 10–11 px in the sidebar and top bar.
- **Buttons:** hand-rolled `bg-navy text-white` / `bg-amber-700` buttons replaced with the shared `Button` (primary, gold, outline, ghost). The dark theme gets the correct inversion for free. Text links on the dashboard and login gained a 24 px minimum target.
- **Forms:** visible 3:1 field borders; labels associated with inputs on login and booking; errors via `InlineError` (`role="alert"`); booking choices are a labelled `fieldset`.
- **Navigation:** active item is now a solid brand fill (white on navy, dark on indigo-300 in dark mode). The unread badge uses `text-alert-on`, which is correct in both themes.
- **Modals/dropdowns:** unchanged structurally; they now inherit the fixed tokens. Screenshots of the command palette, notification panel, top-up dialog, and the mobile and tablet drawers are in `component-audit/`.
- **Tables / charts:** none exist in the student app.

## 5. Responsive audit

All 13 requested viewports were measured on every route: 1920×1080, 1600×900, 1440×900, 1366×768, 1280×720, 1024×768, 820×1180, 768×1024, 430×932, 414×896, 390×844, 375×812, 360×800.

- **Horizontal overflow:** 0 rows with `scrollWidth > viewport` on any route at any size, before and after.
- The overflow check also lists off-canvas elements; the only ones were decorative `pointer-events-none` hero circles clipped by `overflow-hidden`. They are intentional and not a defect.
- **Screenshots** were taken at 1920×1080, 1440×900, 1280×720, 1024×768, 820×1180, 390×844 and 360×800 (plus 1440 and 390 in dark). I opened and inspected a subset: dashboard (desktop, drawer), wallet (light, dark), notifications, recordings, classes, chat, support, discover (mobile), profile (mobile), login, and the teacher and booking pages. The rest were captured but not individually viewed; they were covered by the automated overflow and contrast checks.
- The mobile drawer opens, overlays, and shows the solid active item. Tablet drawer also captured.
- Not viewed: the recordings card grid (no recordings on this account).

## 6. Design system changes

- **Tokens:** `--color-trust`, `--color-alert` (light), `--text-subtle` (both), dark brand/accent/info/brand-on, new `--border-control`, new `focus-ring` utility body.
- **Shared exports:** `@repo/student-portal` now exports `PageHeader`, `Panel`, `PanelHeader`, `Pill`, `Avatar`, `Segmented`, `EmptyState`, `ErrorState`, `InlineError`, `Skeleton`, `Rise`, `Stagger`, so student-web pages can use the same primitives instead of re-implementing them.
- **Standardised:** sidebar, top bar avatar/search, teacher profile, booking, recordings, notifications, login, error boundary, AppShell retry button.
- **Duplicated styling removed:** per-page white cards, amber buttons, hand-rolled error boxes and page headers.
- **No change** to `packages/ui` (shared with other apps). The field-border and focus-ring changes live in student-web's own stylesheet.

## 7. Screenshots

`artifacts/student-ui-redesign/`: `before/{desktop,tablet,mobile}` (189 PNGs) and `after/...` (189 PNGs), `component-audit/` (11), `contrast-audit/` (two CSVs), `reports/before-capture.json` and `after-capture.json` (per-route, per-viewport metrics and raw contrast rows).

> **Update 2026-12-10:** the 388 PNGs (`before/`, `after/`, `component-audit/`) were removed from the branch tip by `chore/student-production-cleanup` to shrink the repository by 32.8 MB. The CSVs and JSON reports below are kept. Restore the images with `git checkout da198386 -- artifacts/student-ui-redesign`; see `docs/production-cleanup/STUDENT_DELETION_MANIFEST.md`.

The before set is of unmodified `origin/main` (rebuilt and captured in this session). An earlier, separate before-set exists untracked under `artifacts/student-ui-audit/`.

## 8. Files modified

- `apps/student-web/src/app/globals.css`: tokens, focus ring, control border.
- `apps/student-web/src/components/layout/Sidebar.tsx`, `TopBar.tsx`, `AppShell.tsx`: active state, micro-type, avatar, notifications breadcrumb, retry button.
- `apps/student-web/src/app/login/page.tsx`, `error.tsx`.
- `apps/student-web/src/app/(authenticated)/teacher/[id]/page.tsx` and `book/page.tsx`: render sections rebuilt, data hooks and handlers untouched.
- `apps/student-web/src/app/(authenticated)/recordings/page.tsx`, `notifications/page.tsx`.
- `packages/student-portal/src/index.ts`, `LevelLadder.tsx`, `screens/Dashboard.tsx`, `Profile.tsx`, `Wallet.tsx`.

No API, database, authentication, scoring or payment code changed.

## 9. Regression testing (all executed)

- `tsc --noEmit`: student-web and student-portal, exit 0.
- `eslint --max-warnings 0`: student-web and student-portal, exit 0.
- `vitest run` (student-web): **61 files, 351 tests, all passed** (PowerShell, `C:\` path, 3 workers).
- `next build` (student-web production build): exit 0, all routes generated.
- Browser: sign-in, every route above, notification panel, command palette, top-up dialog (opened, not submitted), drawers, sign-out: all worked; console showed one error only (below).
- **Not exercised:** any mutation (booking, top-up, profile save, support request, mark-as-read), the live classroom, enrollment-style flows. Those are covered only by the existing unit and route tests, not by a browser run. I did not run Teacher or Admin builds; the only shared package I touched (`@repo/student-portal`) is imported by student-web alone, and I did not edit `packages/ui`.

## 10. Remaining issues

| Severity | Issue | Impact |
|---|---|---|
| Medium (pre-existing) | Login "Forgot password?" links to `/forgot-password`, which does not exist (404; the only console error). | Dead link; a reset flow needs a backend and product decision, so I did not build or remove it. |
| Low | White cards on the cream page are separated by a ~1.2:1 border and shadow. | Readable and not a WCAG failure, but a stronger edge or a slightly deeper page tone is a design call. |
| Low | Dark-mode navy hero cards are close to the dark page colour and rely on a faint gold border. | Visible, but subtle. |
| Low | Inline links inside `/terms` and `/privacy` paragraphs are 18–21 px tall. | Exempt from WCAG 2.2 target size (inline in a sentence). |
| Low | Some labels remain 10 px (sidebar section titles, small badges). | Pass contrast; small. |
| Info | Unused duplicates in student-web: `Navbar`, `Footer`, `AuthLayout`, `StatusBadge`, `Breadcrumbs`, `Reviews`, `FileUpload` (no importers, some still use `bg-white`). | Dead code; safe to delete in a separate cleanup. Left untouched. |
| Info | Recordings card grid not seen rendered (empty account). | Code restyled with tokens; verify when a recording exists. |
| Info | Auth hygiene from this session: one earlier debug login was not signed out (7-day refresh session), and two logins were sent to a different server already on :3002 that returned 500. | Harmless; the stray session expires on its own. |
