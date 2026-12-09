# Deletion Manifest

Branch `chore/teacher-production-cleanup` · base `da198386` (`origin/main`).
Every entry is recoverable: `git show da198386:<path>` or `git checkout da198386 -- <path>`.
Evidence method is described in [TEACHER_SECTION_FILE_AUDIT.md §7](TEACHER_SECTION_FILE_AUDIT.md). "Importers: none" means no static import, dynamic import, `vi.mock`, re-export, config, script, workflow or documentation reference to the file as a module, found by the teacher-web import graph **and** a repo-wide `git grep`.

## A. Source files removed (apps/teacher-web)

| File Path | Category | Reason | Dependency Check | Risk | Decision |
|---|---|---|---|---|---|
| `apps/teacher-web/src/components/auth/ProtectedRoute.tsx` | E | No-op wrapper (`return <>{children}</>`); enforces nothing. Authorization is in `proxy.ts` + `AppShell requiredRole`. Misleading name. | Importers: none. `git grep -w ProtectedRoute` → only its own definition. | None | **DELETE** |
| `apps/teacher-web/src/components/dashboard/ActivityRow.tsx` | E | Unused component (no importer). | Importers: none (graph + grep). | None | **DELETE** |
| `apps/teacher-web/src/components/dashboard/ClassRow.tsx` | E | Unused component (no importer). | Importers: none. Other `ClassRow` hits are a *different* local function in `packages/student-portal`. | None | **DELETE** |
| `apps/teacher-web/src/components/dashboard/EmptyState.tsx` | E | Unused component (no importer). | Importers: none. Other `EmptyState` hits are separate components in `student-mobile` / `@repo/student-portal`. | None | **DELETE** |
| `apps/teacher-web/src/components/dashboard/TeacherRow.tsx` | E | Unused component (no importer). The legacy admin page only declares its own unrelated local `TeacherRow` interface. | Importers: none. | None | **DELETE** |
| `apps/teacher-web/src/components/live/usePrejoinDevices.ts` | E | Re-export shim of `@repo/classroom/prejoin-devices`; nothing imports the shim (`Prejoin` in the package imports the hook directly). | Importers: none. Package export `@repo/classroom/prejoin-devices` is **kept**. | None | **DELETE** |
| `apps/teacher-web/src/components/ui/Breadcrumbs.tsx` | E | Unused component (no importer); a separate copy exists in student-web. | Importers: none. | None | **DELETE** |
| `apps/teacher-web/src/components/ui/Reviews.tsx` | E | Unused component (no importer); a separate copy exists in student-web. | Importers: none. | None | **DELETE** |

## B. Teacher audit evidence — considered, then RETAINED

`artifacts/teacher-portal-redesign/*.json` (9 files, incl. `perf/`) and `artifacts/teacher-ui-audit/{before,after}-report.json` (2 files) were first proposed for removal as generated measurement dumps. They are **kept**: `FINAL-REPORT.md` lists them as the deliberately committed evidence (screenshots are excluded because they show production data), `globals.css:536` cites the report, and removal frees only ~0.45 MB. No code, test, script or workflow reads them. Decision: **KEEP (category D)**.

## C. Dependency removed

| Item | Category | Reason | Dependency Check | Risk | Decision |
|---|---|---|---|---|---|
| `recharts` in `apps/teacher-web/package.json` (+ lockfile entries that only it required) | E | Declared, never imported. Dashboard `EarningsChart` (HTML bars) and `Sparkline` (inline SVG) do not use it. | `git grep -i recharts` → only `package.json`, `package-lock.json`, audit prose. No config/plugin/Tailwind/Next reference. Independently confirmed by PERF-16 / PERF-18 in `docs/audits/performance-2026-12/`. | Low (install size only) | **REMOVE** — lockfile edit verified by `npm ci` + typecheck + build (see final report) |

## D. Considered and NOT deleted (NEEDS_MANUAL_REVIEW or retained)

| File Path | Category | Reason kept | Decision |
|---|---|---|---|
| `apps/teacher-web/src/lib/livekit.ts`, `livekit.test.ts` | F | Only its own test imports it; owner decision | KEEP |
| `apps/teacher-web/src/features/home/components/Mission.tsx` | F | Frozen homepage | KEEP |
| `apps/teacher-web/src/app/student/**`, `src/app/admin/dashboard/**`, `src/lib/api.ts` | F | Deliberately supported legacy routes; Stage-4 audit says verify traffic first | KEEP |
| `@react-email/*`, `@repo/auth`, `class-variance-authority`, `clsx`, `tailwind-merge`, `@livekit/components-react`, `livekit-client` (teacher-web deps) | F | Unimported by the app but supplied via workspace packages; removal could change hoisting | KEEP |
| `docs/audits/**` incl. `working-notes/**` | D | Cited by source comments and tests (`error-log.md`, `PLAN_10.md`, `PLAN_12.md`); historical record | KEEP |
| `artifacts/student-ui-redesign/**`, `artifacts/admin-performance-audit/**`, `artifacts/full-platform-audit/**`, `apps/student-web/**/{Breadcrumbs,Reviews}.tsx` | F | Other application sections | KEEP |
| `tests/**`, all `*.test.*` | C | Current regression suites / documented tools | KEEP |
| `.github/**`, `scripts/**`, `tooling/**`, migrations, schema, env templates, lockfile | A/B | Required | KEEP |

## E. Pre-deletion re-check protocol (Phase 5)

Immediately before each batch: `git ls-files <path>` (exists), `git grep -w <Symbol>` and `git grep -F <basename>` (no importer), re-run the import-graph script (target still unreachable), confirm file is not modified in the worktree (`git status`), then delete; after each batch run `tsc --noEmit` and the teacher-web test suite.
