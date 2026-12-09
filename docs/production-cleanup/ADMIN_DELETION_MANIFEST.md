# Admin Panel — Deletion Manifest

Branch `admincleanup` (from `earning-payouts` @ `3e4e4234`). Committed locally on this branch, one commit per file; **not pushed**.
Companion to `ADMIN_SECTION_FILE_AUDIT.md`. Status column is updated as work happens; **an item is only "Done" if the
verification listed was actually run.**

## A. Files

| File Path | Purpose | Dependency Verification | Risk | Decision | Status |
|---|---|---|---|---|---|
| `apps/admin-panel/public/brand/hero-globe.jpg` (712 KB) | Marketing/auth illustration copied from the shared brand kit | `git grep --untracked "hero-globe"` repo-wide: only `student-web` and `teacher-web` `AuthLayout.tsx` (each serves **its own** `public/brand/hero-globe.jpg`) and prose in `docs/`. Zero hits in admin `src/`, `globals.css`, `next.config.ts`, `package.json`, scripts, tests, `.github/`. Not a Next convention file. Static `public/` files are not bundled; the only runtime effect is that `/brand/hero-globe.jpg` stops resolving on the admin origin, and nothing requests it. Tracked in git (3 commits of history) → reversible. | Low | **DELETE** | see §E |

## B. Dependencies (`apps/admin-panel/package.json`) — 8 to remove

Evidence for all: zero imports/requires/`vi.mock` of the package anywhere in `apps/admin-panel` (src, scripts, vitest/eslint/next/postcss configs),
and no workspace relies on admin's declaration — every workspace that imports the package declares it itself
(`livekit-server-sdk` → `packages/livekit`; `class-variance-authority`, `tailwind-merge` → `packages/ui`; `jsonwebtoken` + types → `apps/teacher-web`).

| Package (version removed) | Section | Other workspaces | Risk | Decision |
|---|---|---|---|---|
| `jsonwebtoken` ^9.0.2 | dependencies | teacher-web declares it | Low (admin signs/verifies with `jose`) | REMOVE |
| `@types/jsonwebtoken` ^9.0.6 | devDependencies | teacher-web declares it | Low | REMOVE |
| `livekit-server-sdk` ^2.19.0 | dependencies | `packages/livekit` declares it; admin uses `@repo/livekit` only | Low | REMOVE |
| `class-variance-authority` ^0.7.1 | dependencies | `packages/ui` | Low (admin does not import `@repo/ui`) | REMOVE |
| `tailwind-merge` ^3.6.0 | dependencies | `packages/ui` | Low | REMOVE |
| `vitest-mock-extended` ^5.1.1 | devDependencies | **none** (0 imports repo-wide) | Low | REMOVE |
| `vite-tsconfig-paths` ^6.1.1 | devDependencies | teacher-web, student-web declare their own | Low (`vitest.config.mts` uses Vite's built-in `resolve.tsconfigPaths`) | REMOVE |
| `qrcode` ^1.5.4 | dependencies | **none** — declared only in admin; no `import`/`require`/dynamic `import()` of `"qrcode"` anywhere in the repo (admin uses `qrcode.react`) | Low | REMOVE |

Kept deliberately: `@testing-library/dom` (peer dependency of `@testing-library/react`), `jsdom` and `@vitejs/plugin-react`
(vitest config), `eslint-plugin-security` / `eslint-plugin-no-secrets` (eslint config), `ioredis`, `otplib`, `jose`, `bcryptjs`,
`framer-motion` (1 import: `platform-pulse-chart.tsx`), `next-themes`, `qrcode`, `qrcode.react`.

**`@types/bcryptjs` (^2.4.6) — RETAINED, NEEDS_MANUAL_REVIEW.** `bcryptjs@3` (admin's own copy) ships its own types, which makes the stub look
redundant, but the hoisted root `node_modules/bcryptjs` is **2.4.3 with no `types` field**. Other workspaces that import `bcryptjs` may be
type-checking only because admin's `@types/bcryptjs` is hoisted next to it. Removing it needs a repo-wide type-check, not an admin-only one.

## C. Reviewed and RETAINED (not deleted)

| Item | Why retained |
|---|---|
| `scripts/create-admin.mjs`, `scripts/seed-dev.mjs` | Documented operator tooling (README, SECURITY.md, `.env.example`); not in `package.json` by design; create-admin has a safe-target guard |
| `scripts/perf-measure.mjs` | Read-only measurement harness; needed to reproduce the Phase 10 methodology |
| `scripts/ui-audit-{crawl,login,report}.mjs` | Unreferenced by CI/package scripts, but harmless audit tooling documented in earlier audit artefacts. **NEEDS_MANUAL_REVIEW** |
| `/coupons`, `/live` pages + `LiveOpsClient`, `CostChart`, 5 live API routes | Not dead — working/tested features **with no navigation link** (see audit §3.1a). Deleting would remove functionality |
| All 20 API routes, all server actions, all 32 test/test-config files | Privileged production endpoints / required regression tests |
| `artifacts/admin-performance-audit/` (44 tracked files) | The only measured before/after dataset; Phase 10 compares against it |
| `docs/audits/**`, `artifacts/full-platform-audit/**` | Tracked, repo-wide, cross-referenced; documentation-policy decision, not an admin cleanup |

## D. Explicitly NOT deletion candidates: untracked / ignored user material

Deleting these cannot be undone with git. They are the user's working material from earlier sessions and were not touched:
`AUDIT_REPORTS/` (70 files), `artifacts/admin-ui-audit/` (337 files, 27 MB), `artifacts/live-class-e2e/` (162), `artifacts/student-ui-audit/before/*` (280),
`artifacts/teacher-ui-audit/{before,after}` (305), `internationpayemnt.md`, `docs/audits/international-payments-audit.md`, `SECURITY_REPORT.md` (ignored),
`packages/pricing/` (active WIP). If any of them should go, delete them yourself after a backup, or tell me and I will move them to a folder outside the repo first.

## E. Execution log

Every change below is committed on `admincleanup` (one commit per file; base `3e4e4234`). Undo any of them with `git revert <sha>` (find it with `git log --oneline -- <path>`).

| # | Action | Re-check done immediately before | How to reverse |
|---|---|---|---|
| 1 | Deleted `apps/admin-panel/public/brand/hero-globe.jpg` (729,058 bytes) | `git grep --untracked` over admin tree, `.github`, `tests`, `scripts`, root configs → no hits; file tracked and unmodified (no user edits lost) | `git checkout 3e4e4234 -- apps/admin-panel/public/brand/hero-globe.jpg` (this one file only), or revert its commit |
| 2 | Removed 8 dependencies from `apps/admin-panel/package.json` (list in §B) | Imports re-verified repo-wide; other workspaces declare their own copies | `git revert` the `drop 8 unused dependencies` commit (or re-add the 8 lines from §B). Your own uncommitted `"@repo/auth": "*"` line was deliberately **not** included in the commit and is still uncommitted in the working tree. |
| 3 | Regenerated `package-lock.json` with `npm install --package-lock-only --ignore-scripts` | Diffed against the pre-change copy: **26 entries removed, 0 added**, all orphans of the 8 packages (`qrcode` + its 14 nested deps, `vitest-mock-extended` + `ts-essentials`, `vite-tsconfig-paths`, plus `camelcase`, `decamelize`, `dijkstrajs`, `p-try`, `pngjs`, `require-main-filename`, `set-blocking`, `which-module`); `path-exists` gained `dev: true`; key-order-only differences in 3 workspace entries. No version changed. | `git revert` the lockfile commit, then `npm install`. The committed lockfile is `HEAD`'s lockfile minus exactly these 26 entries; your other uncommitted lockfile changes were deliberately **not** committed. |

**Limitation of the verification.** The lockfile was regenerated in `--package-lock-only` mode, so `node_modules` still physically
contains the removed packages. The repo-wide import search is therefore the proof that nothing needs them; the type-check, tests and
build below cannot independently prove it. A clean `npm ci` in CI is the real confirmation and is listed in the final report.

Backups of the pre-change `package.json`, `package-lock.json` and the deleted image are in the session scratchpad
(`C:\Users\PRIYANSHU\AppData\Local\Temp\claude\s\317829805728\scratchpad\backup\`). The scratchpad may be cleared on reboot, so
copy them somewhere durable if you want the extra safety net.
