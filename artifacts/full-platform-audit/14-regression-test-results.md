# 14 — Regression Test Results (Phase 14)

All commands were executed on this machine on 2026-12-08, from PowerShell with `C:\` paths (Git Bash `c:/` paths break teacher-web component tests; see project memory). Raw outputs: scratchpad `base\` (before) and `after\` (after). Branch `final-backend-audit`, HEAD `d5bc6ec` plus my uncommitted changes.

Labels: **PASS** executed and passed · **FAIL** executed and failed · **MOCKED** executed against in-memory fakes (no database, Redis, provider or browser) · **BLOCKED** cannot run safely/without credentials · **NOT RUN** not executed.

## 1. Before / after (whole monorepo)

| Check | Before my changes (baseline, 22:00–22:05) | After my changes | Label |
|---|---|---|---|
| `npm run typecheck --workspaces` | rc 2, **only** `.next/dev/types/validator.ts(611,615)` in student-web | identical: same two lines, nothing else | PASS for all source; FAIL on a generated file (see §3) |
| student-web typecheck excluding `.next` (temp tsconfig, deleted after) | not run | rc 0 | PASS |
| `npm run test --workspaces` | rc 0 — 1,448 tests | rc 0 — **1,502 tests** (+54) | PASS (**MOCKED**: every suite uses fakes) |
| `npm run lint --workspaces` (`--max-warnings 0`) | admin-panel: 1 error (`detect-unsafe-regex` in `scripts/ui-audit-crawl.mjs`) + 19 warnings, **not mine** | rc 0, 0 warnings | PASS (the admin workstream fixed its own scripts in two commits at 22:09) |
| Extra: ESLint on my admin files after the session change | n/a | rc 0 | PASS |

### Per-workspace tests

| Workspace | Before | After | Delta |
|---|---|---|---|
| admin-panel | 18 files / 104 | 20 files / 123 (+1 file / 1 test added later: `session.invalidate.test.ts`, run separately: 1 passed) | +19 (+1) |
| student-web | 58 / 332 | 58 / 332 | 0 |
| teacher-web | 82 / 701 | 83 / 726 | +25 |
| @repo/classroom | 1 / 14 | 1 / 14 | 0 |
| @repo/currency | 3 / 17 | 3 / 17 | 0 |
| @repo/database | 4 / 19 | 5 / 25 | +6 |
| @repo/live-classes | 18 / 146 | 18 / 150 | +4 |
| @repo/livekit | 3 / 46 | 3 / 46 | 0 |
| @repo/logger | 3 / 21 | 3 / 21 | 0 |
| @repo/ui | 8 / 48 | 8 / 48 | 0 |
| **Total** | **1,448** | **1,502 (+1 run separately = 1,503 passing)** | **+54 (+1)** |

No existing test changed or was deleted; 0 failures before and after. **Skipped tests:** the payment-security suite (`npm run test:payments`, run in the first pass of this audit: 25 files / 217 passed / **2 skipped**, because the Cashfree sandbox and the db-integrity test need credentials or a test database) is not part of `--workspaces`; it was not re-run in this restart because no payment code changed.

## 2. New tests added, and mutation evidence

| Test file | Tests | Mutation check (old code) |
|---|---|---|
| `packages/live-classes/src/webhook.claim.test.ts` | +4 | `if (!isUniqueViolation(err)) throw err;` neutralised → the DB-error test **FAILED** (1 failed / 10 passed); restored → 11 passed |
| `apps/teacher-web/src/app/api/students/stale-fork-guards.test.ts` | 25 | the six old route files stashed → **14 failed / 11 passed**; restored → 25 passed. (The 11 that passed on old code are validator-unit and happy-path tests, as expected) |
| `apps/admin-panel/src/lib/admin-action-input.test.ts` | 5 | new module, no old behaviour to compare |
| `apps/admin-panel/src/app/(dashboard)/admin-server-actions.test.ts` | 14 | the old actions had no validation/audit to compare; asserts "no write on rejected input" |
| `apps/admin-panel/src/lib/session.invalidate.test.ts` | 1 | old `session.ts` stashed → **FAILED** (`expected ['lm_admin_access_token', …] to deeply equal []`); restored → passed |
| `packages/database/src/guard-target-db.test.ts` | 6 | new module |

## 3. Known environmental failure (not a source defect)

`apps/student-web/.next/dev/types/validator.ts` (generated, gitignored) has two syntax errors at lines 611 and 615, so `npm run typecheck` exits non-zero at student-web. It happened identically before my edits, the file is not in git, and the app's own source typechecks (rc 0) with `.next` excluded. Deleting/regenerating `.next` by running `next dev`/`next build` should clear it; **I did not delete it**, because a dev server of yours or the admin workstream may be using that directory. Expect `npm run typecheck` to keep failing locally until you do.

## 4. Executed script-guard verification (not a unit test)

With `DATABASE_URL` and `DIRECT_URL` pointed at a non-resolving fake host (`db.example.invalid`, so nothing could connect even if the guard failed), each script was run and exited **1 with "refusing to run … Nothing was changed."** and without printing credentials (the fake password `topsecret` never appeared):

| Script | Result |
|---|---|
| `packages/database/scripts/backfill-coins.ts` | refused, exit 1 — PASS |
| `packages/database/scripts/seed-teachers.ts` | refused, exit 1 — PASS |
| `packages/database/scripts/seed-demo-accounts.ts` | refused, exit 1 — PASS |
| `packages/database/prisma/seed.mjs` (`db:seed`) | refused, exit 1 — PASS |
| `apps/admin-panel/scripts/create-admin.mjs` | refused, exit 1 — PASS |
| `packages/database/scripts/credit-coins.ts … --apply` | refused, exit 1 — PASS |

**Not verified:** the *allow* path with `CONFIRM_DB_HOST` set (it would connect to a database; covered only by the pure `checkTarget` unit tests), and the dry-run mode of `credit-coins` without `--apply` (not guarded by design; it reads only).

## 5. What was NOT run

| Check | Label | Reason |
|---|---|---|
| Production builds (`next build` ×3) | NOT RUN | Would rewrite the `.next` directories that dev servers (yours or the admin workstream's) may be using, and a build with the developer `.env` would carry production credentials. Bundle sizes in doc 10 come from **existing** builds, not a fresh one |
| Playwright e2e | NOT RUN | needs running apps plus a seeded database; no safe test DB and no test accounts (project memory: `.env` points at production) |
| Real-database tests (`db-integrity`, concurrency of the coin ledger and booking transaction) | BLOCKED | no test database; the ledger/transaction tests that ran are MOCKED models of the SQL |
| Cashfree sandbox | BLOCKED | no sandbox credentials supplied |
| IDOR / authorization **against a running server** | BLOCKED | needs two student, two teacher and one admin account on a non-production database; doc 06 records the static review only |
| Load/performance timings, `EXPLAIN` plans | BLOCKED | no API timing is trustworthy without a test database |
| Mobile app (Expo) runtime | NOT RUN | device/emulator needed; mobile typecheck passed |
| Visual/UX regression of changed screens | NOT RUN | my changes touch API routes, Server Actions, one `<script>` tag and scripts; no rendered UI changed |
| Migrations | NOT RUN | none created or applied |

## 6. Merge safety (requested mid-session)

* `git fetch` showed Paarth's PR #157 (`fix/auth-session-resilience`, "repo clean up") already merged into `origin/main` (`a708c76`). Local `main` was 27 commits behind and had no commits of its own → fast-forwarded with `git fetch origin main:main` (no checkout; my working tree was never touched). Local `main` = `origin/main` = `a708c76`.
* Dry-run `git merge-tree --write-tree final-backend-audit main`: **clean tree, no conflicts**. None of my 10+ modified files appear in `main`'s changes since the merge base. Those changes are file moves (`audit/**` → `docs/audits/working-notes/**`, `audit/load-tests` → `tests/load`), three test-path edits, and small `package.json`/lockfile changes.
* Not done: merging `main` into `final-backend-audit`, merging this branch into `main`, or pushing anything.
