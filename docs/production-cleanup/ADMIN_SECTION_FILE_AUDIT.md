# Admin Section — File Audit

Branch: `admincleanup` (created from `earning-payouts` @ `3e4e4234`; changes committed locally in 35 one-file commits, not pushed).
Date: 2026-12-10. Scope: `apps/admin-panel` plus the repo-level files that exist because of it.

> **Method and limits, stated up front.** Every one of the 185 files in `apps/admin-panel` (183 tracked + 2 untracked)
> is classified individually in the table at the bottom. Files outside `apps/admin-panel` (other workspaces, `docs/`,
> `artifacts/`, `tests/`) are classified **per directory only**, because they belong to the Teacher/Student portals or
> are repo-wide material, and this task is scoped to the Admin Panel. Nothing in this document was inferred from a
> filename alone: usage was established by an import-graph script (resolving `@/` aliases, relative imports,
> dynamic `import()`, `require()` and `vi.mock()`), by `git grep` across tracked and untracked files, and by reading the
> framework/CI configuration.

## 1. Pre-existing working-tree state (preserved, not touched)

At the start of the session the tree already held uncommitted work from earlier sessions: 17 modified files and
16 untracked paths (admin email-OTP 2FA in `apps/admin-panel/src/lib`, invoice tax policy in `packages/live-classes`,
the new `packages/pricing`, `AUDIT_REPORTS/`, several `artifacts/*` screenshot folders, `internationpayemnt.md`).
The snapshot is in the session scratchpad (`status-before.txt`). `git switch -c admincleanup` carried it over unchanged
(33 entries before and after). Because the untracked entries are not in git history, **deleting any of them would be
irreversible**, so none are deletion candidates (see §6).

## 2. Admin architecture (verified by reading the code)

```
Browser ──> src/proxy.ts (edge gate: cookie/CSRF checks)
        └─> (dashboard)/layout.tsx  ── requireAdmin() ── JWT verify (jose) + admin row reload from DB, every navigation
              └─> DashboardClient (sidebar + top-nav, theme)  ── navigation.ts filtered by lib/permissions + lib/rbac
                    └─> page.tsx (server components, all `force-dynamic`)  ── Prisma via @repo/database
                    └─> client islands (LiveOpsClient, CoinAdjustForm, payout dialogs, InvoiceActions, 2FA setup)
                          └─> server actions (…/actions.ts)  or  fetch → /api/** route handlers
```

| Layer | What is there | Notes |
|---|---|---|
| Auth | `lib/auth.ts` (JWT RS/PKCS8 via `jose`), `auth-service.ts`, `session.ts`, `redis-session.ts` (ioredis), `two-factor.ts` + `totp.ts` (otplib) + `email-otp.ts` (untracked WIP), `csrf.ts`, `rate-limit.ts`, `api-auth.ts`, `guards.ts` | `/api/auth/{login,logout,refresh}` are live endpoints; CI `security.yml` probes `/api/auth/login` |
| Authorization | `lib/permissions.ts`, `lib/rbac.ts`, `requirePermission()` in actions and routes | Navigation is filtered by permission as well as guarded server-side |
| Dashboard / analytics | `(dashboard)/page.tsx`, `analytics/page.tsx`, `lib/analytics.ts`, `components/dashboard/*` | `analytics/page.tsx` already collapses 8 scalar metrics into one SQL statement (prior audit) |
| Students / Teachers | `students/**`, `teachers/**` (list + `[id]` + actions), `api/teachers/[id]` and `[id]/status`, `lib/teacher-deactivation.ts` | Teacher status route has a test |
| Finance | `finance/`, `payments/**`, `payouts/**` (page, actions, export), `components/payouts/*`, `api/payouts/**`, `api/admin/payments/[orderId]/{invoice,refund}`, `invoices/`, `api/admin/invoices/**` | Invoice + payout services live in `@repo/live-classes`; refund route targets Cashfree |
| Courses / languages / reviews / coupons | `courses`, `languages`, `reviews`, `coupons` pages + actions | |
| Bookings / live | `classes/**`, `live/**` (`LiveOpsClient`, `CostChart`), `api/admin/live/**` (rooms, end, kick, costs, review), `@repo/livekit` | End-room route has a test |
| System | `admin-users`, `audit-logs`, `security`, `settings/**` (password, 2FA), `notifications`, `legal`, `recordings`, `complaints`, `lib/audit.ts` | |
| Observability | `sentry.ts`, `instrumentation*.ts`, `api/health` | `health` has a test |

**Shared with other portals.** Admin imports `@repo/database` (70 files), `@repo/logger` (30), `@repo/live-classes` (27),
`@repo/livekit` (2), `@repo/auth` (3, via `plain-email` only — `redis-session.ts` deliberately keeps its own copy, see its header
comment). The database package pins `connection_limit=1`; that is shared with Teacher and Student and is **not** to be changed here.

## 3. Findings

### 3.1 No dead source in the Admin Panel
The import graph covers all 79 non-convention files under `src/` and `scripts/`. Within `src/` (72 files) **every file is
imported by at least one production file**; none is test-only; none is orphaned. The 6 scripts and `next-env.d.ts` are
standalone by nature (see inventory). All 20 API routes are privileged production endpoints and are **retained regardless of
caller count** (several are consumed only by external operators/CI or by server-rendered `<a href>`, e.g. `/api/payouts/export`).

### 3.1a Two pages exist but no UI link reaches them (NEEDS_MANUAL_REVIEW — not deleted)
There are 29 `page.tsx` routes under `(dashboard)`. 27 are reachable from `navigation.ts` or from in-page links. Two are not:

| Route | Evidence | What it is |
|---|---|---|
| `/coupons` | In the old sidebar (`3cee3fca^`, `{ href: "/coupons", … }`); dropped when `navigation.ts` was introduced in `3cee3fca` (2026-08-21). Only a `match` entry and the `coupons:manage` permission remain. | Read-only list; its **"Create Coupon" button is a `<button>` with no handler** (placeholder) |
| `/live` | Added 2026-09-20 (`a7ccfb85`). Its own header says *"Add to the dashboard nav with permission `classes:manage`"* — never done. | Live Ops: `LiveOpsClient` (447 lines), `CostChart`, 5 API routes, 1 route test |

Neither is dead code (both are live, tested or permissioned), so neither is deleted. Whether to restore the links is a product
decision. `/live` in particular is a working operations console that no admin can currently find.

### 3.1b SECURITY FINDING — FIXED on this branch (see end of section): read pages were not permission-gated
`src/proxy.ts` authenticates only (no per-route permission check), and `(dashboard)/layout.tsx` calls `requireAdmin()`.
Mutations are correctly gated (`requirePermission(...)` in every `actions.ts`; `requireApiAdmin(request, "<perm>")` in
every privileged API route). But of the 29 pages, **only `/finance` (`payments:view`) and `/payouts` (`payouts:manage`) call
`requirePermission`**. The other 27 call `requireAdmin()` (or nothing, for the self-service password page) and therefore render
for *any* active admin regardless of role, even though the sidebar hides them. Permission each page *should* require, taken
from the module/context-link definitions in `navigation.ts` (the app's own source of truth):

| Page(s) | Permission the sidebar already requires |
|---|---|
| `/students`, `/students/[id]` | `students:view` |
| `/teachers`, `/teachers/[id]` | `teachers:view` |
| `/payments`, `/payments/[id]` | `payments:view` |
| `/invoices` | `invoices:manage` |
| `/analytics` | `analytics:view` |
| `/audit-logs` | `audit:view` |
| `/security`, `/admin-users` | `admin-users:manage` |
| `/classes`, `/classes/[id]`, `/live` | `classes:manage` |
| `/complaints`, `/complaints/[id]` | `complaints:manage` |
| `/courses` / `/languages` / `/recordings` | `courses:manage` / `languages:manage` / `recordings:manage` |
| `/reviews` / `/notifications` / `/coupons` | `reviews:view` / `notifications:send` / `coupons:manage` |
| `/legal`, `/settings` | `settings:manage` |
| `/` | `dashboard:view` (held by every preset) |

Concrete example from `ROLE_PRESETS`: a `CONTENT_ADMIN` (no `payments:view`, `students:view`, `audit:view`) can open
`/payments`, `/students/<id>` and `/audit-logs` by typing the URL. `/finance` and `/payouts` are the only finance pages that
already use `requirePermission`. Pages with partial gating: `teachers/page.tsx` hides money columns, `teachers/[id]` passes
`canManage` to the financial panel, `reviews` hides moderation controls, `admin-users` hides the invite panel — i.e. the
intent is clearly role-aware, the page-level enforcement is incomplete.

**Fix applied (after the audit, at the owner's request):**
* New `src/lib/page-guards.ts` → `requirePagePermission(permission)`: runs `requireAdmin()` (so login, suspension, forced-password-change
  and 2FA-setup redirects are unchanged), then `notFound()` (HTTP 404) when the admin lacks the permission; super admins pass. A 404 was chosen over
  a 403 so a role cannot probe which routes exist and because `forbidden()` needs the experimental `authInterrupts` flag. `lib/guards.ts`
  (which holds uncommitted user edits) was not touched; server actions keep their throwing `requirePermission`.
* 25 pages now call `requirePagePermission("<perm>")` with the permission from the table above. `/finance` and `/payouts` already gated;
  `/settings/change-password` and `/settings/two-factor` stay `requireAdmin()` on purpose (self-service for every admin).
* Data-level leak closed: `teachers/[id]` rendered `TeacherFinancialProfile` (masked bank/UPI, per-class earnings, payout history) for any
  admin with `teachers:view`; it now renders only for super admins or holders of `payments:view` / `payouts:manage` (the rule the teachers list already used).
* Tests: `page-guards.test.ts` (5 unit tests) and `(dashboard)/page-permissions.test.ts` (30 tests) which reads every `page.tsx` as raw text and
  fails if any page is not gated by the same permission `navigation.ts` requires; mutation-checked (reverting `/payments` makes it fail).
* Not done: `students/[id]` still shows student purchase/payment history to `students:view` (Support Admin) — plausibly intended, flagged for a
  product decision; `/live` and `/coupons` still have no navigation link (F2).

### 3.2 Unused dependencies in `apps/admin-panel/package.json` (8)
Zero imports in admin `src/`, `scripts/` or configs; where another workspace uses the same package it declares it itself
(so removal from admin cannot break hoisted resolution). See `ADMIN_DELETION_MANIFEST.md` §B.

### 3.3 One dead static asset
`public/brand/hero-globe.jpg` (712 KB, 729,058 bytes) — see manifest §A.

### 3.4 Duplicates / abandoned implementations
None found inside admin. Two cross-portal duplications were noted and **left alone** (outside scope, shared risk):
`redis-session.ts` is a deliberate copy of `@repo/auth`'s (documented in its own header), and `hero-globe.jpg` exists in
each portal's own `public/`.

### 3.5 Repo-level documentation clutter (NOT deleted — see §6)
`docs/audits/working-notes/` (25 files of earlier AI-generated plans/progress notes), `docs/audits/performance-2026-12/`
(9 files), `artifacts/full-platform-audit/` (16 md), `artifacts/admin-performance-audit/` (44 files, **kept**: it is the
only measured baseline for Phase 10). These are tracked and therefore reversible, but they are repo-wide and some are
cited by other documents; removing them is a documentation-policy decision, so they are listed as `NEEDS_MANUAL_REVIEW`.

## 4. Deployment risks relevant to cleanup
* `.github/workflows/security.yml` references `apps/admin-panel/src/app/login/**`, `src/proxy.ts`, a (non-existent) `src/middleware.ts` path filter,
  `npm run lint --workspace=apps/admin-panel`, and boots the admin dev server — none of these files are candidates.
* `quality.yml` runs the admin workspace in a matrix; any dependency removal must keep `npm ci` + lockfile consistent.
* `package.json` and `package-lock.json` already contain **uncommitted user changes** (`@repo/auth` dependency, `packages/pricing`). Any
  dependency edit must be surgical and verified against `npm ls`.
* Root `.env` and `apps/admin-panel/.env` point at the real database. No command in this task reads or prints them, and no DB-touching script is run.

## 5. Classification summary (admin-panel, 185 files)

| Class | Count |
|---|---|
| REQUIRED_PRODUCTION | 144 |
| REQUIRED_TESTING | 32 |
| REQUIRED_DEVELOPMENT | 3 |
| OPTIONAL_DOCUMENTATION | 2 |
| NEEDS_MANUAL_REVIEW | 3 |
| SAFE_TO_REMOVE | 1 |

## 6. Outside `apps/admin-panel` (directory-level)

| Path | Tracked? | Size | Class | Reason |
|---|---|---|---|---|
| `artifacts/admin-performance-audit/` | yes (44) | — | OPTIONAL_DOCUMENTATION (keep) | Only measured before/after data; Phase 10 compares against it |
| `artifacts/admin-ui-audit/` | **no** | 27 MB / 337 files | NEEDS_MANUAL_REVIEW | Untracked screenshots; irreversible if deleted; user's working material |
| `artifacts/live-class-e2e/` | **no** | 11 MB / 162 files | NEEDS_MANUAL_REVIEW | Not admin; untracked |
| `artifacts/student-ui-audit/before/`, `artifacts/teacher-ui-audit/` | **no** | 25 MB, 31 MB | NEEDS_MANUAL_REVIEW | Other portals; memory notes say screenshots hold production PII — never touch without asking |
| `artifacts/student-ui-redesign/` | yes (393) | — | out of scope | Student portal |
| `AUDIT_REPORTS/` | **no** | 3 MB / 70 files | NEEDS_MANUAL_REVIEW | Untracked, mixed portals |
| `internationpayemnt.md`, `docs/audits/international-payments-audit.md`, `SECURITY_REPORT.md` | no / no / ignored | ~1 MB each (block size) | NEEDS_MANUAL_REVIEW | Untracked/ignored; payment-work notes by the user |
| `docs/audits/working-notes/**`, `docs/audits/performance-2026-12/**`, `artifacts/full-platform-audit/**` | yes | — | NEEDS_MANUAL_REVIEW | Repo-wide, cross-referenced; policy decision |
| `packages/pricing/` | **no** | 15 files | REQUIRED_DEVELOPMENT (WIP) | Active international-payments work; not obsolete |
| `.claude/`, `.kilo/`, `.code-review-graph/`, `apps/*/.next`, `tsconfig.tsbuildinfo` | ignored | — | out of scope | Tool/build output, gitignored, not part of the repo |

## 7. Per-file inventory — `apps/admin-panel`

| File (relative to `apps/admin-panel`) | Classification | Dependency verification |
|---|---|---|
| `.gitignore` | REQUIRED_PRODUCTION | Build / lint / framework configuration |
| `eslint.config.mjs` | REQUIRED_PRODUCTION | Build / lint / framework configuration |
| `next.config.ts` | REQUIRED_PRODUCTION | Build / lint / framework configuration |
| `package.json` | REQUIRED_PRODUCTION | Build / lint / framework configuration |
| `postcss.config.mjs` | REQUIRED_PRODUCTION | Build / lint / framework configuration |
| `public/brand/hero-globe.jpg` | SAFE_TO_REMOVE | No reference in admin src/config/CSS; student-web and teacher-web serve their own copy from their own public/ |
| `public/brand/logo-full.png` | REQUIRED_PRODUCTION | Referenced by login-form.tsx and/or sidebar.tsx |
| `public/brand/mission-banner.png` | REQUIRED_PRODUCTION | Referenced by login-form.tsx and/or sidebar.tsx |
| `README.md` | OPTIONAL_DOCUMENTATION | Operator docs; SECURITY.md referenced by security review |
| `scripts/create-admin.mjs` | REQUIRED_DEVELOPMENT | Documented in README.md, SECURITY.md and .env.example; not wired to package.json by design |
| `scripts/perf-measure.mjs` | REQUIRED_DEVELOPMENT | Read-only perf harness described in artifacts/admin-performance-audit; reused for Phase 10 |
| `scripts/seed-dev.mjs` | REQUIRED_DEVELOPMENT | Documented in README.md, SECURITY.md and .env.example; not wired to package.json by design |
| `scripts/ui-audit-crawl.mjs` | NEEDS_MANUAL_REVIEW | Standalone UI-audit crawl tooling; no package script/CI reference; harmless, kept |
| `scripts/ui-audit-login.mjs` | NEEDS_MANUAL_REVIEW | Standalone UI-audit crawl tooling; no package script/CI reference; harmless, kept |
| `scripts/ui-audit-report.mjs` | NEEDS_MANUAL_REVIEW | Standalone UI-audit crawl tooling; no package script/CI reference; harmless, kept |
| `SECURITY.md` | OPTIONAL_DOCUMENTATION | Operator docs; SECURITY.md referenced by security review |
| `src/app/(dashboard)/admin-server-actions.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/app/(dashboard)/admin-users/actions.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/app/(dashboard)/admin-users/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/admin-users/invite-admin-panel.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/admin-users/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/analytics/error.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/analytics/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/audit-logs/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/classes/[id]/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/classes/[id]/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/classes/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/complaints/[id]/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/complaints/[id]/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/complaints/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/coupons/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/courses/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/courses/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/dashboard-client.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/finance/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/invoices/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/languages/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/languages/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/layout.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/legal/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/live/CostChart.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/live/LiveOpsClient.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/live/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/loading.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/notifications/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/payments/[id]/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/payments/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/payouts/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (4) production file(s) |
| `src/app/(dashboard)/payouts/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/recordings/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/reviews/actions.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/app/(dashboard)/reviews/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/reviews/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/security/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/settings/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/settings/change-password/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/settings/change-password/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/settings/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/settings/two-factor/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/settings/two-factor/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/settings/two-factor/two-factor-setup.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/students/[id]/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/students/[id]/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/students/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/teachers/[id]/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/(dashboard)/teachers/[id]/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/(dashboard)/teachers/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/api/admin/invoices/[id]/download/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/admin/invoices/[id]/resend/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/admin/invoices/invoices.admin.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/app/api/admin/invoices/sync/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/admin/live/costs/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/admin/live/review/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/admin/live/rooms/[sessionId]/end/route.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/app/api/admin/live/rooms/[sessionId]/end/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/admin/live/rooms/[sessionId]/kick/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/admin/live/rooms/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/admin/payments/[orderId]/invoice/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/admin/payments/[orderId]/refund/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/admin/users/[userId]/coins/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/auth/login/route.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/app/api/auth/login/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/auth/logout/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/auth/refresh/route.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/app/api/auth/refresh/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/health/route.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/app/api/health/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/payouts/[id]/receipt/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/payouts/[id]/route.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/app/api/payouts/[id]/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/payouts/export/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/teachers/[id]/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/api/teachers/[id]/status/route.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/app/api/teachers/[id]/status/route.ts` | REQUIRED_PRODUCTION | Next.js API route handler (privileged endpoint; never removed by cleanup) |
| `src/app/error.test.tsx` | REQUIRED_TESTING | vitest suite / config |
| `src/app/error.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/favicon.ico` | REQUIRED_PRODUCTION | Referenced by app/layout.tsx (font/CSS) or framework convention (favicon) |
| `src/app/fonts/fraunces-latin-italic.woff2` | REQUIRED_PRODUCTION | Referenced by app/layout.tsx (font/CSS) or framework convention (favicon) |
| `src/app/fonts/fraunces-latin.woff2` | REQUIRED_PRODUCTION | Referenced by app/layout.tsx (font/CSS) or framework convention (favicon) |
| `src/app/global-error.test.tsx` | REQUIRED_TESTING | vitest suite / config |
| `src/app/global-error.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/globals.css` | REQUIRED_PRODUCTION | Referenced by app/layout.tsx (font/CSS) or framework convention (favicon) |
| `src/app/layout.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/login/actions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (3) production file(s) |
| `src/app/login/login-form.reset.test.tsx` | REQUIRED_TESTING | vitest suite / config |
| `src/app/login/login-form.test.tsx` | REQUIRED_TESTING | vitest suite / config |
| `src/app/login/login-form.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/app/login/page.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/app/not-found.tsx` | REQUIRED_PRODUCTION | Next.js route convention file |
| `src/components/coins/CoinAdjustForm.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/coins/CoinWalletCard.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (2) production file(s) |
| `src/components/dashboard/action-queue.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/dashboard/index.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/dashboard/metric-card.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/dashboard/platform-pulse-chart.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/dashboard/platform-pulse.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/dashboard/recent-activity.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/dashboard/system-health.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/dashboard/teacher-approval-table.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (2) production file(s) |
| `src/components/dashboard/types.ts` | REQUIRED_PRODUCTION | Import graph: imported by (6) production file(s) |
| `src/components/invoices/InvoiceActions.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (2) production file(s) |
| `src/components/layout/navigation.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/layout/sidebar.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/layout/theme-provider.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/layout/top-nav.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/Pagination.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (5) production file(s) |
| `src/components/payouts/InitiatePayoutButton.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (2) production file(s) |
| `src/components/payouts/Modal.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (3) production file(s) |
| `src/components/payouts/PaymentDetailsPanel.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/payouts/PayoutRowActions.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (2) production file(s) |
| `src/components/payouts/RetryEmailsButton.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/payouts/StatusBadge.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (4) production file(s) |
| `src/components/payouts/TeacherFinancialProfile.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/components/SearchInput.test.tsx` | REQUIRED_TESTING | vitest suite / config |
| `src/components/SearchInput.tsx` | REQUIRED_PRODUCTION | Import graph: imported by (3) production file(s) |
| `src/env.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/env.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/hooks/useDebounce.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/instrumentation-client.ts` | REQUIRED_PRODUCTION | Next.js framework convention (proxy / instrumentation) |
| `src/instrumentation.ts` | REQUIRED_PRODUCTION | Next.js framework convention (proxy / instrumentation) |
| `src/lib/admin-action-input.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/admin-action-input.ts` | REQUIRED_PRODUCTION | Import graph: imported by (3) production file(s) |
| `src/lib/analytics.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/lib/api-auth.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/api-auth.ts` | REQUIRED_PRODUCTION | Import graph: imported by (16) production file(s) |
| `src/lib/audit.ts` | REQUIRED_PRODUCTION | Import graph: imported by (19) production file(s) |
| `src/lib/auth-service.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/auth-service.ts` | REQUIRED_PRODUCTION | Import graph: imported by (2) production file(s) |
| `src/lib/auth-unavailable.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/lib/auth.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/auth.ts` | REQUIRED_PRODUCTION | Import graph: imported by (5) production file(s) |
| `src/lib/coin-adjustments.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/coin-adjustments.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) |
| `src/lib/csrf.ts` | REQUIRED_PRODUCTION | Import graph: imported by (4) production file(s) |
| `src/lib/email-otp.test.ts` | REQUIRED_TESTING | vitest suite / config — UNTRACKED user work, not touched |
| `src/lib/email-otp.ts` | REQUIRED_PRODUCTION | Import graph: imported by (1) production file(s) — UNTRACKED user work, not touched |
| `src/lib/fetch-with-refresh.ts` | REQUIRED_PRODUCTION | Import graph: imported by (3) production file(s) |
| `src/lib/format.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/format.ts` | REQUIRED_PRODUCTION | Import graph: imported by (24) production file(s) |
| `src/lib/guards.ts` | REQUIRED_PRODUCTION | Import graph: imported by (40) production file(s) |
| `src/lib/password.ts` | REQUIRED_PRODUCTION | Import graph: imported by (4) production file(s) |
| `src/lib/payout-filters.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/payout-filters.ts` | REQUIRED_PRODUCTION | Import graph: imported by (2) production file(s) |
| `src/lib/permissions.ts` | REQUIRED_PRODUCTION | Import graph: imported by (5) production file(s) |
| `src/lib/rate-limit.ts` | REQUIRED_PRODUCTION | Import graph: imported by (12) production file(s) |
| `src/lib/rbac.ts` | REQUIRED_PRODUCTION | Import graph: imported by (11) production file(s) |
| `src/lib/redis-alerts.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/redis-session.ping.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/redis-session.ts` | REQUIRED_PRODUCTION | Import graph: imported by (6) production file(s) |
| `src/lib/security.ts` | REQUIRED_PRODUCTION | Import graph: imported by (2) production file(s) |
| `src/lib/session.invalidate.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/session.ts` | REQUIRED_PRODUCTION | Import graph: imported by (8) production file(s) |
| `src/lib/teacher-deactivation.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/teacher-deactivation.ts` | REQUIRED_PRODUCTION | Import graph: imported by (2) production file(s) |
| `src/lib/totp.ts` | REQUIRED_PRODUCTION | Import graph: imported by (3) production file(s) |
| `src/lib/two-factor.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/lib/two-factor.ts` | REQUIRED_PRODUCTION | Import graph: imported by (4) production file(s) |
| `src/lib/validators.ts` | REQUIRED_PRODUCTION | Import graph: imported by (6) production file(s) |
| `src/proxy.ts` | REQUIRED_PRODUCTION | Next.js framework convention (proxy / instrumentation) |
| `src/sentry.test.ts` | REQUIRED_TESTING | vitest suite / config |
| `src/sentry.ts` | REQUIRED_PRODUCTION | Import graph: imported by (2) production file(s) |
| `tsconfig.json` | REQUIRED_PRODUCTION | Build / lint / framework configuration |
| `vitest.config.mts` | REQUIRED_TESTING | vitest suite / config |
| `vitest.setup.ts` | REQUIRED_TESTING | vitest suite / config |
