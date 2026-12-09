# Student Section — Deletion Manifest

Branch `chore/student-production-cleanup`, based on `origin/main` @ `da198386` (merge of PR #173).
Every deletion below is a plain `git rm`: nothing is purged from history, so each file is recoverable (see **Recovery**).

Totals: **391 files removed** (3 source files, 388 PNG screenshots ≈ 32.8 MB). No dependency, lockfile, migration, schema, test, CI or environment file is removed.

## Method

For each candidate the following were checked before it was classified `SAFE_TO_REMOVE`:

- `git grep` over every tracked file (source, tests, configs, CI, docs, lockfile) for the module name, relative path, alias path (`@/…`) and package-export path;
- dynamic `import()` / `require()` / `next/dynamic` strings (the same grep covers string literals);
- route references (App Router file-system routes: none of these files is a `page`/`route`/`layout`);
- package scripts, `.github/workflows/*`, `.husky/*`, `next.config.ts`, `vitest.config.mts`;
- other dashboards (teacher-web and admin-panel were grepped; the same-named files there are separate files);
- `git log` for purpose and authorship.

## Source files

| File Path | Purpose | Dependency Verification | Risk | Decision |
|---|---|---|---|---|
| `apps/student-web/src/components/ui/Breadcrumbs.tsx` | Breadcrumb component | `git grep -i breadcrumbs` finds no import and no JSX use anywhere (only unrelated Sentry "breadcrumbs" in `sentry.ts`). The file's own comment records that nothing renders it. AppShell renders its own inline crumb. | None: no importer | **SAFE_TO_REMOVE** (deleted) |
| `apps/student-web/src/lib/class-join.ts` | `export * from "@repo/classroom/join-window"` | No file in student-web imports `@/lib/class-join` or `./class-join`. The matches in teacher-web are teacher-web's own, separate `lib/class-join.ts`. `@repo/classroom/join-window` is untouched. | None: no importer | **SAFE_TO_REMOVE** (deleted) |
| `apps/student-web/src/components/live/usePrejoinDevices.ts` | `export * from "@repo/classroom/prejoin-devices"` | No importer. The live page imports `@/components/live/LiveClassroom` only; `packages/classroom` imports its own copy. The `./prejoin-devices` export in `packages/classroom/package.json` stays. | None: no importer | **SAFE_TO_REMOVE** (deleted) |

## Evidence screenshots — `artifacts/student-ui-redesign/`

388 PNG files. They are the raw before/after captures of the student redesign. `FINAL-REPORT.md` lists them as an inventory in one sentence (line 107) and embeds none of them. No code, test, CI step, script or document links to any of them (`git grep` for `student-ui-redesign` outside `artifacts/` returns nothing). The report, both contrast CSVs and both capture JSONs are **kept**, so the measured numbers survive; only the images go.

| File Path (glob) | Files | Purpose | Dependency Verification | Risk | Decision |
|---|---|---|---|---|---|
| `artifacts/student-ui-redesign/before/desktop/*.png` | 87 | Pre-redesign captures | No reference outside the report's inventory sentence | Loss of visual evidence only; recoverable from git | **SAFE_TO_REMOVE** (deleted) |
| `artifacts/student-ui-redesign/before/tablet/*.png` | 30 | same | same | same | **SAFE_TO_REMOVE** (deleted) |
| `artifacts/student-ui-redesign/before/mobile/*.png` | 72 | same | same | same | **SAFE_TO_REMOVE** (deleted) |
| `artifacts/student-ui-redesign/after/desktop/*.png` | 87 | Post-redesign captures | same | same | **SAFE_TO_REMOVE** (deleted) |
| `artifacts/student-ui-redesign/after/tablet/*.png` | 30 | same | same | same | **SAFE_TO_REMOVE** (deleted) |
| `artifacts/student-ui-redesign/after/mobile/*.png` | 72 | same | same | same | **SAFE_TO_REMOVE** (deleted) |
| `artifacts/student-ui-redesign/component-audit/*.png` | 10 | Dialog / drawer captures | same | same | **SAFE_TO_REMOVE** (deleted) |

Note on privacy: the earlier redesign sessions captured against a live backend, so these images may show real account data. Removing them from the branch tip does **not** remove them from git history; that would need a history rewrite, which this branch deliberately does not do.

## Retained although they looked like candidates

| File Path | Why it looked removable | Why it is kept | Decision |
|---|---|---|---|
| `apps/student-web/src/lib/idempotency.ts` (+ `idempotency.test.ts`) | No importer in student-web | Payment-adjacent Redis `SET NX EX` claim helper with its own regression test; removing a financial safeguard is outside "cleanup" | NEEDS_MANUAL_REVIEW |
| `docs/audits/working-notes/*` (45 files) | AI-session handoff/plan/progress notes | Merged by a contributor on 2026-12-09; `PLAN_10.md` and `PLAN_12.md` are cited by `tests/payment-security/*`; `state-preservation/*.test.tsx` are test sources | NEEDS_MANUAL_REVIEW |
| `docs/audits/error-log.md`, `mobile-responsive-signoff.md` | Audit reports | Cited from ~25 source and test comments and from `apps/student-mobile` | OPTIONAL_DOCUMENTATION (keep) |
| `artifacts/admin-performance-audit`, `full-platform-audit`, `teacher-*` (79 files) | Old audit evidence | Belong to Admin/Teacher work, outside the Student scope | NEEDS_MANUAL_REVIEW |
| `@livekit/components-react`, `livekit-client`, `clsx`, `tailwind-merge`, `class-variance-authority` in `apps/student-web/package.json` | No direct import in student-web | Required by `@repo/classroom`, `@repo/ui` (`livekit-client` is a declared peer of `@repo/livekit`). Removing them changes hoisting and the lockfile for no runtime gain | Retained |

## Recovery

Everything is in git history at `da198386`:

```sh
# one file
git checkout da198386 -- apps/student-web/src/components/ui/Breadcrumbs.tsx
# all screenshots
git checkout da198386 -- artifacts/student-ui-redesign
# undo the whole branch
git checkout main        # nothing on main was changed
git branch -D chore/student-production-cleanup   # only if you want it gone
```
