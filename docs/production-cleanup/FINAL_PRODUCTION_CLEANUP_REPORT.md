# Final Production Cleanup Report — Teacher Section

Branch: `chore/teacher-production-cleanup` · Base: `origin/main` @ `da198386` · Date: 2026-12-10
Companion docs: [TEACHER_SECTION_FILE_AUDIT.md](TEACHER_SECTION_FILE_AUDIT.md), [DELETION_MANIFEST.md](DELETION_MANIFEST.md), [FILE_INVENTORY.csv](FILE_INVENTORY.csv).

**Headline:** the repository was already in good shape (a "repo clean up" landed on 2026-12-08). The audit found **8 dead teacher-web source files and 1 unused dependency**; those were removed. Everything else that looked like clutter turned out to be cited by code, tests or reports and was deliberately kept. This cleanup does **not** change the production bundle or runtime behaviour, and it is **not** evidence that the whole application is production-ready (see Remaining risks).

## 1. Initial repository condition

* 1,689 tracked files; 0 tracked logs, caches, build output, `.env` files or backup files; only three `.env.example` templates.
* Working checkout (`earning-payouts`) held 33 uncommitted/untracked items of other work. **They were not touched**: the cleanup was done in a separate git worktree (`C:/Users/PRIYANSHU/Language_metrics-cleanup`) created from `origin/main`.

## 2. Teacher Section architecture findings

See the audit, section 1. Role gating exists in `src/proxy.ts` (JWT RS256, `/teacher/**` ⇒ role `TEACHER`) and again in `AppShell requiredRole`. 252 of 254 non-test `src` modules are reachable from real entry points after cleanup (the two exceptions are `lib/livekit.ts`, test-only, and the frozen homepage `Mission.tsx` — both left for manual review).

## 3. Counts

| Metric | Value |
|---|---:|
| Files audited (tracked at base) | 1,689 |
| Files safely deleted | **8** |
| Files retained | 1,681 |
| Files added (this branch, docs only) | 4 (`docs/production-cleanup/*`) |
| Testing files deleted | 0 |
| Obsolete reports removed | 0 (see 8) |
| Duplicate files removed | 2 (teacher-web `Breadcrumbs.tsx`, `Reviews.tsx`; student-web copies untouched) |
| Dependencies removed | 1 (`recharts` from `apps/teacher-web`) + 34 exclusive transitive lock entries |
| Lines removed | 347 source lines + 374 lockfile lines |
| Files needing manual review | see section 9 |

Deleted: `components/auth/ProtectedRoute.tsx`, `components/dashboard/{ActivityRow,ClassRow,EmptyState,TeacherRow}.tsx`, `components/live/usePrejoinDevices.ts`, `components/ui/{Breadcrumbs,Reviews}.tsx` (all under `apps/teacher-web/src/`).

**Reports/tests deliberately not deleted:** the audit initially proposed deleting raw JSON for two finished teacher UI audits, then reversed that — `FINAL-REPORT.md` names those JSON files as the deliberately committed evidence (screenshots are excluded because they show production data). `docs/audits/**` is cited by source comments and tests.

## 4. Verification results

All commands were run from the cleanup worktree on a slow, heavily loaded Windows machine (timings are not comparable between runs).

| Check | Before cleanup | After cleanup |
|---|---|---|
| `npm ci` (lockfile consistency) | PASS (base) | PASS: `npm ci --dry-run` accepts the edited lockfile and plans exactly 35 removals |
| `scripts/check-structure.mjs` | not run | PASS (15 workspaces) |
| `tsc --noEmit` (teacher-web) | PASS | PASS |
| `eslint --max-warnings 0` (teacher-web) | PASS | PASS |
| `next build` (teacher-web) | PASS | PASS (`node_modules/recharts` hidden during this build to prove it is not needed) |
| `vitest run`, full suite | **FAIL (16/762 tests)** — all `Test timed out in 5000ms` / worker start timeouts under load | **FAIL (1/878 tests)** — one hard-coded 15 s timeout under load |
| Failing tests re-run in isolation | PASS: 9 files, 88/88 | PASS: `AppShell*` 4 files, 16/16 |

Test status in plain words: **no single full-suite run was fully green on this machine.** Every failure was a timeout; each failing file passes when run on its own, both before and after the cleanup, and the cleanup introduced no new failing test. A full green run should be confirmed in CI (`quality.yml`).

Not run: `npm run lint`/`typecheck`/`test` for **other** workspaces (unaffected: no file outside `apps/teacher-web` and the lockfile changed), `tests/e2e` Playwright specs, `tests/payment-security`, security suites.

## 5. Teacher route / auth / RBAC smoke test (local production build)

Method: `next start` with a **throwaway RSA key**, dummy DB/Redis URLs, **no production credentials** (none are available in this worktree, per project notes). Script is a scratch file, not committed.

| Check | Status |
|---|---|
| Public pages `/`, `/login`, `/login/teacher`, `/login/student`, `/register`, `/register/teacher`, `/about`, `/faq`, `/forgot-password`, `/terms` → 200 | PASS |
| Guest `/teacher/dashboard` → 307 to `/login/teacher?next=…` | PASS |
| Token with role TEACHER: `/teacher/{dashboard,schedule,sessions,students,chat,earnings,wallet,profile,notifications}` → 200 | PASS |
| Token with role STUDENT on `/teacher/dashboard` → redirected to `/student/dashboard` | PASS |
| Guest `GET /api/teachers/dashboard` → 401 | PASS |
| Desktop (1440×900) and mobile (390×844) screenshots of teacher login, teacher registration and the authenticated dashboard shell: no horizontal overflow; login and registration inspected visually (no alignment/overflow problems); no console errors on those two pages | PASS |
| Dashboard shell console error: one 500 from the auth API | EXPECTED (dummy DB) — not a regression |

## 6. Features not verifiable here

| Area | Status |
|---|---|
| Real login / session refresh against the database | NOT RUN (no test credentials; `.env` points at production) |
| Dashboard data, profile edit, uploads, payments, notifications content | NOT RUN |
| Live classroom (two-party LiveKit) | NOT RUN |
| Authenticated desktop/mobile layouts with real data | NOT RUN |
| Dead-export analysis (`knip` etc.) | NOT RUN (tool is not a project dependency) |

These features are untouched by this change (no file they import was removed — enforced by the import graph and a clean `tsc`/`build`), but they were not exercised.

## 7. Before / after build metrics (teacher-web `.next`)

| Metric | Before | After |
|---|---:|---:|
| Client JS files | 79 | 79 |
| Client JS bytes | 3,333,852 | 3,333,852 (**identical**) |
| Client JS gzip (concatenated) | 969,476 | 969,469 |
| Client CSS bytes | 170,633 | 170,047 (−586, Tailwind no longer scans the deleted components) |
| `.next/server` size | 92,211 KB | 92,211 KB |
| Build time | 433 s | 519 s (noise on a loaded machine; not a regression signal) |

**No runtime or bundle performance improvement is claimed.** Dead components and an unimported package are never bundled. The real gains are repository size (~721 lines), install size (35 fewer packages on a fresh `npm ci`) and less misleading code. Genuine performance bottlenecks are listed in `docs/audits/performance-2026-12/` and were not part of this work.

## 8. Remaining risks

1. Full test suite not confirmed green in one run (timeouts under load) — confirm in CI.
2. Authenticated flows, payments and live classroom were not exercised end-to-end.
3. The lockfile was edited by hand (35 entries + two `dev` flags) to avoid unrelated churn; `npm ci --dry-run` validates it, but a real `npm ci` on CI is the proof.
4. Pre-existing: `apps/teacher-web/package.json` script `db:seed` points to a non-existent `prisma/seed.mjs`; placeholder `console.log` in `components/Analytics.tsx`. Neither changed.

## 9. Files / items needing manual review (not deleted)

* `apps/teacher-web/src/lib/livekit.ts` (+ test) — imported only by its own test.
* `apps/teacher-web/src/features/home/components/Mission.tsx` — unreferenced, but frozen homepage.
* Legacy `/student/**` and `/admin/dashboard` routes and `src/lib/api.ts` (axios) in teacher-web — need traffic data before retirement.
* Unimported but declared teacher-web deps: `@react-email/components`, `@react-email/render`, `@repo/auth`, `class-variance-authority`, `clsx`, `tailwind-merge`, `@livekit/components-react`, `livekit-client`.
* `docs/audits/working-notes/**` (consolidation candidate), `artifacts/student-ui-redesign/**` (38 MB, student-owned), `artifacts/admin-performance-audit/**`.

## 10. Git, recovery and review commands

Branch `chore/teacher-production-cleanup` (worktree `C:/Users/PRIYANSHU/Language_metrics-cleanup`). One commit per file.

```bash
git log --oneline origin/main..chore/teacher-production-cleanup      # every cleanup commit
git diff --stat origin/main...chore/teacher-production-cleanup       # what changed
git diff --diff-filter=D --name-only origin/main...chore/teacher-production-cleanup   # deleted files

# Restore one file
git checkout da198386 -- apps/teacher-web/src/components/ui/Reviews.tsx
# Revert one cleanup commit
git revert <sha>
# Abandon the whole cleanup (nothing on main is affected)
git worktree remove C:/Users/PRIYANSHU/Language_metrics-cleanup
git branch -D chore/teacher-production-cleanup     # only after deciding to discard
```

The pre-cleanup state is preserved as `origin/main` (`da198386`). The `earning-payouts` checkout and its uncommitted work were not modified.
