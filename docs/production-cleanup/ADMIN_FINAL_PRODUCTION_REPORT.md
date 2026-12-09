# Admin Panel — Final Production Report

Branch: **`admincleanup`** (from `earning-payouts` @ `3e4e4234`). **Committed locally (35 commits, one per file); not pushed.**
Date: 2026-12-10. Status legend: PASS / FAIL / NOT RUN / NEEDS MANUAL REVIEW.

## Verdict

**Not declared production-ready.** The cleanup is small, verified and reversible, the page-permission gap (F1) is now fixed and
regression-tested, and all automated gates pass. But no performance, financial-logic or responsive testing could be run, role
*denial* was never exercised in a browser (only one Super Admin account was available), and production boot needs a
`TOTP_ENCRYPTION_KEY` that the local `.env` lacks (F5). Per the brief, production readiness is not claimed without evidence.

## 1. Branch and recovery

* Branch asked for in the chat message: `admincleanup` (the directive text said `chore/admin-production-cleanup`; I followed the later, explicit instruction). Neither branch existed beforehand.
* Created with `git switch -c`. The 33 pre-existing working-tree entries (17 modified, 16 untracked paths) are still exactly as they were (verified against the pre-session snapshot after committing); the branch holds 35 commits on top of `3e4e4234`.
* No `reset --hard`, `clean`, `checkout .`, `restore .`, push or merge was run. Commits were made only after the owner asked ("commit this"); only this task's files were committed — the owner's pre-existing uncommitted work (admin email-OTP 2FA, invoice tax policy, `packages/pricing`, screenshots, `package.json`'s `@repo/auth` line and the matching lockfile changes) was left uncommitted in the working tree.
* **Recovery:** the original branch `earning-payouts` is untouched at `3e4e4234`. `git revert <sha>` undoes any single commit (`git log --oneline 3e4e4234..admincleanup`); `ADMIN_DELETION_MANIFEST.md` §E lists the dependency/lockfile/asset commits. Your uncommitted work is not part of any of these commits and is unaffected by reverting them.

## 2. Scope of the audit

| Metric | Value |
|---|---|
| Files audited individually | **185** in `apps/admin-panel` (183 tracked + 2 untracked WIP) |
| Repo tracked files (for context) | 1,661; everything outside admin classified per directory only |
| REQUIRED_PRODUCTION / REQUIRED_TESTING / REQUIRED_DEVELOPMENT / OPTIONAL_DOCUMENTATION | 144 / 32 / 3 / 2 |
| NEEDS_MANUAL_REVIEW / SAFE_TO_REMOVE | 3 (`scripts/ui-audit-*.mjs`) / 1 |
| Files **deleted** | **1** (`public/brand/hero-globe.jpg`) |
| Obsolete reports removed | **0** (all tracked report folders are repo-wide/cross-referenced; the untracked ones are irreversible to delete) |
| Testing files removed | **0** |
| Duplicate implementations removed | **0** (none found inside admin) |
| Dependencies removed | **8** from `apps/admin-panel` (`jsonwebtoken`, `@types/jsonwebtoken`, `livekit-server-sdk`, `class-variance-authority`, `tailwind-merge`, `qrcode`, `vite-tsconfig-paths`, `vitest-mock-extended`); 26 lockfile entries pruned, none added, no version changed |

## 3. Findings

### F1 — HIGH, **FIXED**: page-level reads were not permission-gated
Only `/finance` and `/payouts` call `requirePermission`; the other 27 pages call `requireAdmin()` (any active admin). Mutations and
all privileged API routes **are** gated correctly (`requirePermission` / `requireApiAdmin(request, "<perm>")`, verified by reading every
`actions.ts` and `route.ts`). Example: `CONTENT_ADMIN` lacks `payments:view`, `students:view`, `audit:view` but can open `/payments`,
`/students/<id>`, `/audit-logs` by URL. **Fix:** new `requirePagePermission()` (`src/lib/page-guards.ts`) applied to 25 pages with the permission `navigation.ts` already requires
(a missing permission → 404); `teachers/[id]` no longer renders the finance panel (masked bank/UPI, earnings, payouts) to admins without
`payments:view`/`payouts:manage`. Guarded by `page-permissions.test.ts`, which fails if any page is ungated (mutation-checked). Details and
the page→permission table: `ADMIN_SECTION_FILE_AUDIT.md` §3.1b. **Verified in a browser only as Super Admin** (all pages still load); denial for
a restricted role is covered by unit/static tests only.

### F2 — MEDIUM, NEEDS MANUAL REVIEW: two features with no navigation entry
`/live` (Live Ops: 447-line client, 5 API routes, tested) was never added to the nav; `/coupons` was dropped in the 2026-08-21 nav redesign, and its "Create Coupon" button has no handler.

### F3 — LOW: `requirePermission` throws a plain `Error` (surfaces as a generic error page, not a 403/redirect).

### F5 — MEDIUM, deploy: `TOTP_ENCRYPTION_KEY` is required at boot
`src/env.ts` marks it REQUIRED in production; neither `.env` file defines it, so `next start` returned HTTP 500 for every request
("An error occurred while loading instrumentation hook") until a throwaway key was supplied to the process. Confirm it is set in the real deployment.

### F4 — INFO: `redis-session.ts` is a deliberate copy of `@repo/auth`'s (its header explains why); `@types/bcryptjs` is retained because the hoisted root `bcryptjs` is 2.4.3 with no bundled types and other workspaces may depend on it.

## 4. Verification results (all run in this session)

| Check | Before changes | After changes |
|---|---|---|
| `tsc --noEmit` (admin) | PASS (exit 0) | **PASS** (exit 0, re-run on the final code after the permission fix) |
| `eslint --max-warnings 0` (admin) | PASS (exit 0) | **PASS** (exit 0). The first version of the new page test had 3 `security/*` warnings; rewritten (no `fs`, no keyed lookups) rather than suppressed |
| `vitest run` (admin) | 29/30 files, 178 tests passed; `two-factor.test.ts` failed to *start* a worker (timeout under load). Re-run alone: 16/16 pass. Net: 30/30 files, 194 tests pass; one full run exited 1 | **PASS**: 32/32 files, **229/229 tests**, exit 0 (`--maxWorkers=3`; 194 + 35 new permission tests) |
| `next build` (admin, production) | not run before | **PASS** (compiled, TypeScript, 10/10 static pages; 52 dynamic route entries) |
| `git diff --check` | — | **PASS** (only a pre-existing CRLF notice on `packages/live-classes/src/invoice-pdf.ts`) |
| Secret-like strings in new docs | — | **PASS** (pattern scan; no `.env` was read or printed) |
| Lockfile consistency | — | **PASS** for the diff (only orphans removed). **NOT RUN**: clean `npm ci` — `node_modules` was not reinstalled, so the removed packages are still physically present and could not independently fail the build/tests. The repo-wide import search is the evidence; CI's `npm ci` is the real confirmation. |
| Repo-wide typecheck / other workspaces' tests | **NOT RUN** (only admin was in scope; the removed packages are not imported elsewhere) |
| Flake note | Default vitest run starts workers in `jsdom` and can time out on a loaded machine (workers took ~30 s to start). Not a code failure; **NEEDS MANUAL REVIEW** if CI shows it. |

## 5. Phase-by-phase status

| Phase | Status | Notes |
|---|---|---|
| 0 Git safety | **PASS** | §1 |
| 1 Architecture audit | **PASS (code-level)** | Read navigation, guards, permissions, proxy, auth libs, every page/route/action guard. Financial *calculation* logic (GST, 30% commission, payout maths, Cashfree refund, currency conversion) was **not** re-derived or tested: **NOT RUN** |
| 2–3 File audit + reports | **PASS** | `ADMIN_SECTION_FILE_AUDIT.md`, `ADMIN_DELETION_MANIFEST.md` written before any deletion |
| 4 Safe deletion | **PASS** | 1 file + 8 dependencies, rechecked immediately before, documented |
| 5 Frontend optimisation | **NOT RUN** | Needs a logged-in browser. Sidebar prefetch/`staleTimes` work already existed from an earlier session |
| 6 Backend/API optimisation | **NOT RUN** | Candidates listed in the performance report; none implemented (unverifiable here) |
| 7 Database audit | **PARTIAL** | Static review of schema indexes only; no query plans/timings (no safe database) |
| 8 Financial & security audit | **PARTIAL** | Authorization audit done (F1). Financial figures, payout status transitions, rate limiting, CSRF flow: **NOT RUN** beyond noting the code exists and has unit tests that pass |
| 9 Responsive audit | **NOT RUN** | Earlier session's 33/33 overflow check is cited in its own report, not re-verified |
| 10 Performance measurement | **NOT RUN** | See `ADMIN_PERFORMANCE_REPORT.md`; no numbers invented |
| 11 Regression testing | **PARTIAL** | Automated suites PASS. **Browser (production build, port 3101, one Super Admin, read-only GETs):** email-OTP login **PASS**; 24 list pages + 2 detail pages (student, teacher) load with expected headings **PASS**; unauthenticated page requests 307 → `/login` and `/api/payouts/export`, `/api/admin/live/rooms` return 401 **PASS**; teacher finance panel still shown to Super Admin **PASS**. **NOT RUN:** `/classes/[id]`, `/complaints/[id]`, `/payments/[id]` (no rows), any mutation flow (approvals, payouts, invoices), logout (no sign-out control found by the script, so the session was left to expire), role-denial in a browser, responsive |
| 12 Final git review | **PASS** | §4 |
| 13 This report | done | |

## 6. Remaining risks and manual-review list

1. **F5** — make sure `TOTP_ENCRYPTION_KEY` exists in the real deployment environment.
2. **F2** — decide on `/live` and `/coupons` navigation; wire or remove the Create Coupon placeholder.
3. Run a clean `npm ci && npm test && npm run build` in CI to confirm the 8 dependency removals.
4. Untracked material not touched (irreversible if deleted): `AUDIT_REPORTS/` (70 files), `artifacts/admin-ui-audit/` (337, 27 MB), `artifacts/live-class-e2e/`, `artifacts/student-ui-audit/before/`, `artifacts/teacher-ui-audit/` (memory notes say these screenshots contain production PII), `internationpayemnt.md`, `SECURITY_REPORT.md`.
5. Tracked repo-wide doc clutter (`docs/audits/working-notes/` 25 files, `docs/audits/performance-2026-12/`, `artifacts/full-platform-audit/`): policy decision.
6. `scripts/ui-audit-*.mjs`: unreferenced harmless tooling.
7. Missing `createdAt` indexes / unpaginated invoices, recordings, reviews, courses, languages (performance report).
8. `@types/bcryptjs` removal needs a repo-wide type-check.

## 7. Next steps needing your approval

* Commit and push (not done; branch workflow in your notes: Priyanshu branch, one commit per file).
* Whether to supply a throwaway admin account + non-production database so Phases 5–6, 9–11 can actually be run and measured.
