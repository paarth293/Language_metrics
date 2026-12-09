# Teacher Section — Production File Audit

Branch: `chore/teacher-production-cleanup` · Base: `origin/main` @ `da198386` (PR #173 merge) · Date: 2026-12-10

Companion documents: [DELETION_MANIFEST.md](DELETION_MANIFEST.md) · [FILE_INVENTORY.csv](FILE_INVENTORY.csv) (every tracked file, classified) · `FINAL_PRODUCTION_CLEANUP_REPORT.md` (results of the verification run).

This audit was written **before** any file was removed. Its method, evidence and verdicts are reproducible from the commands listed in section 7.

---

## 1. Teacher Section architecture overview

The "Teacher Section" is `apps/teacher-web` (Next.js 16 App Router, port 3000) plus the shared workspace packages it consumes.

```
Request
  └─ src/proxy.ts            JWT (RS256, JWT_PUBLIC_KEY) check, refresh redirect, role gate:
  │                          /teacher/** requires role TEACHER, /student/** requires STUDENT,
  │                          request-id header, CSRF/origin check on mutating API calls
  └─ src/app/layout.tsx      fonts (src/app/fonts), ThemeProvider, Analytics, Sentry client hooks
      └─ src/app/teacher/layout.tsx   AppShell (requiredRole="TEACHER") + 8 nav items
          └─ page.tsx (dashboard | schedule | sessions | students | chat | earnings | wallet | profile | notifications)
              └─ components/{dashboard,schedule,earnings,layout,ui,live}
                  └─ lib/auth-client, fetch-with-refresh, api-cache  → fetch("/api/teachers/*")
                      └─ src/app/api/teachers/**/route.ts   (route handlers, zod validation, rate limits)
                          └─ @repo/database (Prisma → Postgres/Supabase), @repo/live-classes (billing, invoices),
                             @repo/livekit (tokens/webhooks), @repo/auth (JWT, OTP, mail), @repo/logger
                              └─ External: LiveKit, Cashfree, Supabase Storage/S3, Redis, Resend/Zoho, Sentry, Google OAuth
```

| Area | Where | Notes |
|---|---|---|
| Auth, session, RBAC | `src/proxy.ts`, `src/lib/{auth,auth-client,auth-routes,session,redis-session,login-lockout,oauth,otp}.ts`, `src/app/api/auth/**` | Role gate lives in the proxy and again server-side per route. |
| Dashboard | `src/app/teacher/dashboard`, `src/components/dashboard/*`, `api/teachers/dashboard` | Metric cards, agenda, earnings chart (plain HTML bars), reviews. |
| Profile / settings / onboarding | `app/teacher/profile`, `app/onboarding`, `api/teachers/{profile,me,settings}`, `api/auth/{onboarding,upload}` | File uploads go through `lib/storage.ts`. |
| Availability / schedule | `app/teacher/schedule`, `components/schedule/*`, `api/teachers/schedule` | |
| Sessions & live classroom | `app/teacher/sessions`, `app/live/[sessionId]`, `app/session/[bookingId]`, `components/live/LiveClassroom.tsx`, `api/live/**`, `api/teachers/session/token`, `api/webhooks/livekit` | Classroom UI is the shared `@repo/classroom` package. |
| Notifications | `app/teacher/notifications`, `api/teachers/notifications/**` | Polled from `TopBar`. |
| Earnings / wallet / payouts | `app/teacher/{earnings,wallet}`, `components/earnings/*`, `api/teachers/{earnings,wallet,payment-details,payouts}` | |
| Student discovery / booking (legacy) | `app/student/**`, `api/students/**` | **Deliberately retained** legacy student routes (see `docs/audits/repository-restructure.md`). |
| Chat | `app/teacher/chat`, `api/teachers/chat/**`, `lib/chat-*.ts` | |
| Cron / webhooks / health | `api/cron/*` (answer 410 on teacher-web), `api/webhooks/{cashfree,livekit}`, `api/health` | Referenced by GitHub workflows and external providers, not by app code. |
| Marketing homepage | `app/(public)/page.tsx`, `features/home/**` | **Frozen** — must not change. |
| Observability | `instrumentation*.ts`, `sentry.ts`, `app/api/monitoring` | |

## 2. File inventory (summary)

Total tracked files at base: **1,689** (full list with classification: [FILE_INVENTORY.csv](FILE_INVENTORY.csv)). `git status --ignored` of the fresh worktree was clean: no tracked logs, caches, build output, `.env` files, `.bak/.tmp` files or editor debris. Only three `.env.example` templates are tracked.

| Area | Files | Notes |
|---|---:|---|
| `apps/teacher-web` | 380 | 262 non-test `src` modules, 105 test/test-config files |
| `apps/student-web` | 220 | out of scope |
| `apps/admin-panel` | 186 | out of scope |
| `apps/student-mobile` | 32 | out of scope |
| `packages/*` | 258 | shared; consumed by the teacher section |
| `tests/` | 58 | payment-security, security, e2e, load, live-e2e |
| `docs/` | 64 | audits, design, specs, invoice sample files |
| `artifacts/` | 467 | dev/audit evidence (40.9 MB, 388 of them student PNGs) |
| `.github/workflows` | 5 | CI/CD — all retained |
| `scripts/`, `tooling/` | 5 | all referenced |

## 3. Classification totals

| Category | Count |
|---|---:|
| A REQUIRED_PRODUCTION | 756 |
| B REQUIRED_DEVELOPMENT | 29 |
| C REQUIRED_TESTING | 332 |
| D OPTIONAL_DOCUMENTATION | 65 |
| E SAFE_TO_REMOVE | **8** (+ the `recharts` dependency) |
| F NEEDS_MANUAL_REVIEW | 499 (≈ 440 are out-of-scope student/admin evidence — see 6) |

The very low E count is a finding, not a shortfall: the repository was already cleaned on 2026-12-08 ("repo clean up", `287a746f`) and the teacher section has a healthy import graph (252 of 262 `src` modules reachable from real entry points).

## 4. Safe deletion candidates (E)

Full per-file evidence is in [DELETION_MANIFEST.md](DELETION_MANIFEST.md). Summary:

1. **Eight unreachable teacher-web components/hooks** (dead code, no importer, no dynamic import, no test, no doc/config reference):
   `components/auth/ProtectedRoute.tsx` (a no-op pass-through that enforces nothing — authorization is in `proxy.ts` and `AppShell requiredRole`), `components/dashboard/{ActivityRow,ClassRow,EmptyState,TeacherRow}.tsx`, `components/live/usePrejoinDevices.ts` (re-export shim; the real hook is imported directly from `@repo/classroom`), `components/ui/{Breadcrumbs,Reviews}.tsx`.
2. **One unused dependency**: `recharts` in `apps/teacher-web/package.json` (0 imports anywhere in the repo; independently flagged PERF-16/PERF-18 in `docs/audits/performance-2026-12/`). The lockfile is edited surgically (see manifest). 

The two teacher audit **JSON evidence sets were considered and deliberately kept** — see section 5.

## 5. Files retained and why

* **All production code** — routes, API handlers, `proxy.ts`, auth/session logic, Prisma schema and migrations, shared packages.
* **All 105 teacher-web test files and `tests/**`** — none are one-off debugging scripts: each exercises a current module. `tests/live-e2e` and `tests/load` are documented operational tools; `tests/e2e/teacher-journey.spec.ts` covers the teacher flow.
* **`docs/audits/**`** — `error-log.md` is cited by comments in `apps/admin-panel` and `tests/security`; `working-notes/PLAN_10.md` and `PLAN_12.md` are cited by `tests/payment-security`; the other working notes cross-reference each other and were intentionally curated into that folder on 2026-12-08.
* **`.github/workflows/*`, `scripts/*`, `tooling/*`** — all referenced from `package.json`, workflows or docs.
* **`artifacts/teacher-portal-redesign/**` and `artifacts/teacher-ui-audit/**`** (reports *and* their JSON data) — `apps/teacher-web/src/app/globals.css:536` cites `FINAL-REPORT.md`, and `FINAL-REPORT.md` explicitly lists the JSON files as "what is committed": the screenshots were deliberately left out of Git because they show production data, so the JSON is the only verifiable evidence behind the reports. They are never read by code, tests, scripts or CI, and they are not bundled; deleting them would shrink the repo by ~0.45 MB and destroy evidence, so they stay (category D).
* **Public assets** (`public/brand/*`, `src/app/fonts/*`) — each is referenced by a page, layout or the metadata.

## 6. Files requiring manual review (F) — not deleted

| Item | Why it is not deleted |
|---|---|
| `apps/teacher-web/src/lib/livekit.ts` (+ `.test.ts`) | Only imported by its own test; production code uses `@repo/livekit`. Probably dead, but its test documents behaviour — owner should decide. |
| `apps/teacher-web/src/features/home/components/Mission.tsx` | Unreferenced, but part of the **frozen** marketing homepage. |
| `apps/teacher-web/src/app/student/**` (≈20 files) and `src/app/admin/dashboard` + `src/lib/api.ts` (axios) | Legacy routes the restructure doc says are deliberately supported. Stage-4 performance validation: *"DO NOT delete `/student/*` or `/admin/dashboard` until access logs confirm zero traffic."* |
| Declared-but-unimported deps in `apps/teacher-web/package.json`: `@react-email/components`, `@react-email/render`, `@repo/auth`, `class-variance-authority`, `clsx`, `tailwind-merge`, `@livekit/components-react`, `livekit-client` | Not imported by teacher-web source, but supplied through workspace packages that also declare them. Removing app-level declarations could change npm hoisting/Tailwind/Next resolution; needs an install + build + staging check by someone who can run `npm install` (it is currently blocked by an unrelated `student-mobile` peer conflict). |
| `docs/audits/working-notes/**` (≈ 40 files) | See section 5. Candidate for consolidation into a single history document, but not "unnecessary". |
| `artifacts/student-ui-redesign/**` (393 files, 38 MB), `artifacts/admin-performance-audit/**`, `apps/student-web/.../{Breadcrumbs,Reviews}.tsx` | Other application sections (rule 9), and the student UI branch is still active. |
| Dead-export analysis (`knip`/`ts-prune`) | NOT RUN: no such tool is a project dependency and the task forbids adding tooling; a repo-wide unused-export sweep is recommended separately. |

## 7. Dependency verification evidence

* **Import graph** (`reach.mjs`, scratch script, not committed): entry points = every App Router convention file (`page|layout|route|error|global-error|loading|not-found|template`), `proxy.ts`, `instrumentation*.ts`, `next.config.ts`, `globals.css`; edges = static `import/from`, dynamic `import()`, `require`, `vi.mock`. Result: 147 entries; 252/262 `src` modules reachable; 0 unresolved imports; unreachable = 10 files (8 deleted candidates, `lib/livekit.ts` test-only, `Mission.tsx` frozen).
* **Repo-wide name search** per candidate: `git grep -w <ExportName>` across `apps/ packages/ tests/ scripts/ .github/ docs/` (excluding `package-lock.json`). Hits for `ClassRow`, `EmptyState`, `TeacherRow`, `Reviews`, `Breadcrumbs`, `usePrejoinDevices` were different symbols in other packages/apps (each defines its own) or documentation prose; none import the teacher-web files. Apps cannot import another app's `src` (and `scripts/check-structure.mjs` forbids cross-workspace relative imports).
* **Framework conventions**: none of the candidates are convention files; `next.config.ts` has no references; no `dynamic(() => import(...))` with computed paths exists in the teacher section.
* **History**: `git log --follow` on the candidates shows each was introduced in an early bulk commit (e.g. `06f7983a ui changes + app changes`, `159f42f4 student dashboard + teacher dashboard added`, `a7ccfb85 livekit integration…`) and later only touched by sweeping edits, never by a feature change that wires it in. Dynamic imports in the teacher section are all static-string (`@sentry/nextjs`, `./env`, `./sentry`, `DateOfBirthPrompt`), so no computed-path import can reach a candidate.
* **`recharts`**: `git grep -i recharts` finds only `package.json` and audit prose.
* **Scripts/CI**: `package.json` scripts, `quality.yml`, `security.yml`, `reconcile-*.yml` reference none of the candidates; `security.yml` writes to `artifacts/` at CI time (generated), unrelated to the tracked folders.

## 8. Duplicate implementations

* `Breadcrumbs.tsx` and `Reviews.tsx` exist in both `teacher-web/src/components/ui` and `student-web/src/components/ui`; both copies are unreferenced. Only the teacher copies are removed.
* `Button/Input/Card/Badge` local files in teacher-web are compatibility re-exports of `@repo/ui` (kept: used).
* Teacher-web carries 20 legacy student pages and `api/students/**` duplicates of `apps/student-web`; retained (section 6).

## 9. Unused dependencies and scripts

* Unused: `recharts` (removed — see manifest). Eight further declared-but-unimported dependencies need manual review (section 6).
* Scripts: every root and `teacher-web` npm script resolves to an existing file/binary. No orphan scripts found. `db:seed` in `apps/teacher-web/package.json` points to `prisma/seed.mjs`, which does not exist in `apps/teacher-web` (**pre-existing broken script — reported, not changed**; the root `db:seed` is the working one).

## 10. Build and runtime optimisation opportunities (not part of this cleanup)

* Removing dead components and `recharts` does not change the production bundle: unreferenced modules and unimported packages are never emitted by Next/Turbopack. Gains are limited to install size, repo size and maintainability. See the final report for measured before/after numbers.
* Real bottlenecks are already catalogued in `docs/audits/performance-2026-12/` (e.g. eager `framer-motion`/LiveKit imports, legacy `axios` on `/admin`); they are out of scope here.

## 11. Security and deployment observations

* No secrets or `.env` files are tracked; `.env.example` files were not opened for values beyond variable names.
* `ProtectedRoute.tsx` looked like an auth guard but is a no-op. It is dead code; removing it eliminates a misleading name that could lead a developer to think a page is protected. Real protection: `proxy.ts` and `AppShell requiredRole`.
* `apps/teacher-web/package.json` `db:seed` points at a missing file (section 9).
* `src/components/Analytics.tsx` logs to console when cookies are accepted (placeholder analytics); harmless but worth replacing or removing before launch.

## 12. Final recommendations

1. Merge this cleanup (small, fully reversible).
2. Decide on `lib/livekit.ts`, `Mission.tsx`, and the unimported dependency declarations (owner review).
3. Plan retirement of legacy `/student/*` and `/admin/dashboard` in teacher-web once access logs prove zero traffic.
4. Consider consolidating `docs/audits/working-notes` into one dated history file, and moving the 38 MB `artifacts/student-ui-redesign` PNGs out of Git (e.g. release assets) — separate, student-owned change.
5. Run `npm install`-based dependency pruning only after the `student-mobile` peer conflict is resolved.
