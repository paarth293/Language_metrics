# STAGE 4: INDEPENDENT VALIDATION OF PRODUCTION PERFORMANCE AUDIT

**Repository:** `c:\Users\PRIYANSHU\Language_metrics`  
**Audit Scope:** Independent read-only source-code validation of all 18 findings (`PERF-01` through `PERF-18`) documented in [FINAL_PRODUCTION_PERFORMANCE_AUDIT.md](file:///c:/Users/PRIYANSHU/Language_metrics/FINAL_PRODUCTION_PERFORMANCE_AUDIT.md), [PERFORMANCE_ISSUE_INVENTORY.csv](file:///c:/Users/PRIYANSHU/Language_metrics/PERFORMANCE_ISSUE_INVENTORY.csv), [OPTIMIZATION_ROADMAP.md](file:///c:/Users/PRIYANSHU/Language_metrics/OPTIMIZATION_ROADMAP.md), and [EXECUTIVE_SUMMARY.md](file:///c:/Users/PRIYANSHU/Language_metrics/EXECUTIVE_SUMMARY.md).  
**Validation Method:** Direct line-by-line verification against current repository source files, workspace package exports, Prisma schema, Next.js configuration, and Vitest test suites. No application files, dependencies, schemas, or prior reports were modified.

---

## 1. Overall Validation Summary

Stage 1–3 audit reports correctly identified the major architectural bottlenecks across the monorepo (`student-web`, `teacher-web`, `admin-panel`, `@repo/student-portal`, `@repo/database`, `@repo/ui`, `@repo/live-classes`). However, independent validation uncovered **important factual inaccuracies, incomplete causal chains, broken test contracts, and financial/operational risks** in several recommended fixes:

| Validation Outcome | Count | Issue IDs |
|---|---:|---|
| **CONFIRMED** | 12 | `PERF-03`, `PERF-06`, `PERF-08`, `PERF-09`, `PERF-10`, `PERF-11`, `PERF-12`, `PERF-13`, `PERF-14`, `PERF-15`, `PERF-16`, `PERF-18` |
| **PARTIALLY CONFIRMED** | 4 | `PERF-02`, `PERF-04`, `PERF-05`, `PERF-07` |
| **REQUIRES RUNTIME VALIDATION** | 2 | `PERF-01`, `PERF-17` |
| **NOT CONFIRMED** | 0 | — |

### Key Factual Corrections & High-Risk Pitfalls Caught in Stage 4

1. **`PERF-05` (`next.config.ts` claim is false):** Stage 2/3 stated *"All next.config.ts set `images.unoptimized: true`"*. Direct inspection confirms **none** of the 3 `next.config.ts` files set `unoptimized: true`. `student-web` and `teacher-web` already configure `images.formats: ["image/avif", "image/webp"]`, and `admin-panel` uses optimized `<Image fill sizes="32px" priority />` in its sidebar. Optimization is bypassed only by **component-level `unoptimized` props** (notably both `student-web` and `teacher-web` `Sidebar.tsx`), plus the oversized `logo-full.png` (`1,152.7 KB`, `1254×1254`). Also, `hero-globe.jpg` (`712.0 KB`) and `mission-banner.png` (`741.1 KB`) are **not** loaded on the landing `/` route.
2. **`PERF-07` (`"zero client cache"` claim in `admin-panel` is overstated):** [apps/admin-panel/next.config.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/next.config.ts#L401) explicitly configures `experimental: { staleTimes: { dynamic: 15, static: 300 } }`. Next.js Client Router Cache **already caches** dynamic Admin RSC payloads for **15 seconds** across soft `<Link>` and Back/Forward transitions as a deliberate security cap against stale-revocation windows.
3. **`PERF-04` (Stage 3's `AppShell` blocking fix breaks existing tests and hurts cold-load latency):** Gating `{children}` behind `if (isLoading)` in `AppShell.tsx` directly violates [AppShell.parallel-auth.test.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/AppShell.parallel-auth.test.tsx#L40-L51), which explicitly asserts that children mount immediately while `isLoading === true` so `/api/auth/me` and page APIs execute in parallel. The real bug is `setResourceFetch(fetchWithRefresh)` running inside `AuthProvider`'s `useEffect` (after child `useEffect`s). Fix registration timing cleanly without introducing an auth waterfall.
4. **`PERF-02` (Blind `commissionEarned` SQL risks a 100× currency/unit error):** `Payment.amount` is stored in **INR paise**, whereas `Booking.commissionAmount` is computed from `COMMISSION_PCT = 20` (hardcoded in `booking.ts:36` vs seeded `"30"` in `seed.mjs:26`) over **coins** (`DEMO_CLASS_COINS = 29` in `demo.ts:12`), while `admin-panel` UI code divides `commissionAmount / 100` as `"INR"` (`classes/[id]/page.tsx:143`) and mixes it directly with `payment.amount` (`payments/page.tsx:89`). Any SQL aggregation for `commissionEarned` must wait until coin-vs-paise accounting is reconciled.
5. **`PERF-01` & `PERF-17` (Unsafe to alter DB pooling or add GIN/B-tree indexes blindly):** `connection_limit=1` is intentional for serverless concurrency behind Supabase PgBouncer transaction mode (`pool_timeout=20`), and `db` is instantiated **once per Node isolate module load** (not per HTTP request). Raising `connection_limit` without Supabase `max_client_conn` & Vercel concurrency telemetry risks exhausting PgBouncer slots. Similarly, `pg_trgm` / composite indexes require staging `EXPLAIN (ANALYZE, BUFFERS)` verification (`Payout` already has `@@index([createdAt])`).
6. **`PERF-03` & `PERF-14` (Hidden dependencies & unit-test conflicts):**
   - Exporting `@repo/student-portal/notifications-panel` fixes `teacher-web`, **but** `student-web/(authenticated)/layout.tsx:4` still imports `PortalProvider` from `@repo/student-portal`, which pulls `MotionConfig` from `framer-motion` onto `/faq`, `/terms`, `/privacy`, and `/live/[sessionId]`.
   - Moving `student-web`'s `/live/[sessionId]` out of `(authenticated)/layout.tsx` removes `AppShell`'s unauthenticated client redirect, creating an unlisted hard dependency on `PERF-14` (edge route gating).
   - Expanding `student-web/src/proxy.ts` `config.matcher` immediately fails [proxy.test.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/proxy.test.ts#L19), which asserts `expect(config.matcher).toEqual(["/api/:path*"])`.
7. **New Stage 4 Discovery (`PERF-11` dead code):** [reschedule/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/classes/%5Bid%5D/reschedule/route.ts#L37) and [book/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/teacher/%5Bid%5D/book/route.ts#L70) call `invalidateCache("dashboard:")`, which is a **no-op** because dashboard API routes do not use `withCache`.

---

## 2. Validation Summary Table (`PERF-01` – `PERF-18`)

| ID | Original Severity | Validation Status | Corrected Severity | Implementation Readiness |
|---|---|---|---|---|
| **PERF-01** | Critical | `REQUIRES RUNTIME VALIDATION` | **High** (SQL query count: High; pool size: Unverified) | **Split:** Consolidate multi-query pages safely; **DO NOT** tune `connection_limit` until PgBouncer telemetry collected. |
| **PERF-02** | Critical | `PARTIALLY CONFIRMED` | **High** (Perf) / **Critical** (Accounting bug) | **Split:** Parallelize/cache `analytics/page.tsx` & remove duplicate aggregate safely; **DO NOT** change `commissionEarned` formula until coin/paise unit contract is resolved. |
| **PERF-03** | Critical | `CONFIRMED` | **Critical** | **Ready with revised scope:** Must also decouple `MotionConfig`/`PortalProvider` in `student-web` & resolve `/live/[sessionId]` auth guard dependency (`PERF-14`). |
| **PERF-04** | High | `PARTIALLY CONFIRMED` | **High** | **Revise fix before implementing:** Register `setResourceFetch` synchronously with SSR/test hygiene; **DO NOT** gate `{children}` behind `isLoading`. |
| **PERF-05** | High | `PARTIALLY CONFIRMED` | **Medium** | **Ready (scoped to actual causes):** Remove `unoptimized` props in `Sidebar.tsx` / avatars & shrink `logo-full.png`. Ignore false `next.config.ts` claim. |
| **PERF-06** | High | `CONFIRMED` | **High** | **Gated:** Verify `db:backfill-coins` run in prod before switching balance reads to `CoinAccount`; keep `BookingListResponseSchema` optional/backward-compatible. |
| **PERF-07** | High | `PARTIALLY CONFIRMED` | **Medium** | **Ready (low-risk parts):** `staleTimes.dynamic = 15` already caches soft navs; safely tag/cache aggregate trends while keeping `requireAdmin()` & sensitive views uncached. |
| **PERF-08** | High | `CONFIRMED` | **Medium** | **Ready:** Low-risk quick win (`useMotionValue` + `useSpring`). |
| **PERF-09** | Medium | `CONFIRMED` | **Medium** | **Ready:** Move `useNow()` to leaf status/join components; keep date-rollover handling for `dayStamp` / `greeting`. |
| **PERF-10** | Medium | `CONFIRMED` | **Medium** | **Ready:** Low-risk module-level `CryptoKey` cache keyed by PEM string. |
| **PERF-11** | Medium | `CONFIRMED` | **Medium** | **Ready with architecture fix:** Add singleflight, await Redis version bump / `DEL`, bound or drop multi-instance L1 cache; fix dead `dashboard:` invalidations if needed. |
| **PERF-12** | Medium | `CONFIRMED` | **Medium** | **Ready:** Initialize `messages` from `getEntry(...)`; use `portalFetch` (not raw `fetch`) inside `Chat.tsx`. |
| **PERF-13** | Medium | `CONFIRMED` | **Medium** | **Ready (depends on `PERF-04`):** Switch to `useJsonResource` once `setResourceFetch` ordering is fixed. |
| **PERF-14** | Medium | `CONFIRMED` | **Medium** | **High test/loop risk:** Cache `importSPKI`, carefully scope excluded paths (`/login`, `/api/auth/silent-refresh`, static assets), update `proxy.test.ts`; `useMemo` on `AuthProvider` is trivial & safe now. |
| **PERF-15** | Medium | `CONFIRMED` | **Low–Medium** | **Technical revision needed:** `settings/actions.ts` `$transaction` is trivial; `webhook.ts` cannot use Prisma `updateMany` and requires parameterized raw SQL inside settlement-safe transaction. |
| **PERF-16** | Medium | `CONFIRMED` | **Medium** | **Ready:** Use `fetchWithRefresh` in `unread-notifications.ts`; wire `revalidateTag("dashboard-stats")` (verify Next 16 arg signature) on mutations. |
| **PERF-17** | Medium | `REQUIRES RUNTIME VALIDATION` | **Medium** | **DO NOT IMPLEMENT YET:** Capture production/staging `EXPLAIN (ANALYZE, BUFFERS)` first; deploy approved indexes via `CREATE INDEX CONCURRENTLY`. |
| **PERF-18** | Low | `CONFIRMED` | **Low** | **Split:** Removing unused `recharts` & bounding `chunkBufferRef` are safe; **DO NOT** delete `/student/*` or `/admin/dashboard` until access logs confirm zero traffic. |

---

## 3. Detailed Issue-by-Issue Validation (`PERF-01` – `PERF-18`)

---

### PERF-01: Production `connection_limit=1` and Disabled `PrismaClient` `globalThis` Singleton

1. **Original Finding & Severity:** *"Production `connection_limit=1` and disabled `PrismaClient` `globalThis` singleton serialize concurrent DB queries"* — **Critical** ([packages/database/src/index.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/database/src/index.ts)).
2. **Code Existence:** **Yes**, exact mechanism exists.
3. **Exact Source-Code Evidence:**
   - [packages/database/src/index.ts:11-21](file:///c:/Users/PRIYANSHU/Language_metrics/packages/database/src/index.ts#L11-L21): `getPooledDatasourceUrl()` appends `connection_limit=1` and `pool_timeout=20` in `NODE_ENV === "production"` whenever the parameters are missing from `DATABASE_URL`.
   - [packages/database/src/index.ts:47-50](file:///c:/Users/PRIYANSHU/Language_metrics/packages/database/src/index.ts#L47-L50): `export const db = globalThis.prismaGlobal ?? prismaClientSingleton();` followed by `if (process.env.NODE_ENV !== "production") globalThis.prismaGlobal = db;`.
4. **Validation Status:** **`REQUIRES RUNTIME VALIDATION`**
5. **Technical Correctness of Proposed Solution:**
   - **Clarification of `globalThis` misconception:** `prismaClientSingleton()` is evaluated **once when `@repo/database` loads in a Node.js module registry**, NOT on every HTTP request. In standard production ESM/CommonJS bundling inside a single isolate, `db` is already cached by the module loader; `globalThis` guards primarily against multi-bundle duplication (e.g., Next.js dev HMR or isolated webpack/turbopack server chunks loading separate copies of `@repo/database`). Caching `globalThis.prismaGlobal` in production is low-risk and defensive, **not** a silver bullet.
   - **`connection_limit=1` & Supabase PgBouncer:** Setting `connection_limit=1` is a deliberate serverless safeguard for **Supabase Transaction Pooler (`PgBouncer`, port 6543)**. It DOES serialize `Promise.all` Prisma queries inside a single lambda (`1` socket per `PrismaClient` instance), which explains high tail latencies when endpoints issue 10–14 concurrent Prisma calls over WAN. However, raising `connection_limit` to `3–5` without knowing Supabase `max_client_conn` and peak concurrent serverless lambdas (`apps/student-web` + `apps/teacher-web` + `apps/admin-panel` all sharing one DB) can cause immediate **`FATAL: Max client connections reached`** outages.
   - **Query consolidation vs. pool sizing:** Replacing 10-query `Promise.all` blocks with single SQL CTE / batched queries resolves the serialization cost **without** multiplying open PgBouncer connections.
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Availability / Connection Exhaustion:** Increasing `connection_limit` from `1` to `5` multiplies worst-case connection demand by 5× across 3 independent Next.js apps + serverless workers.
   - **PgBouncer Transaction Mode Constraint:** Prepared statements must stay disabled (`?pgbouncer=true`) in `DATABASE_URL`; raw SQL fixes must avoid session-level state (advisory session locks, `SET` statements outside transactions — note existing `pg_advisory_xact_lock` in `demo.ts` / `booking.ts` is transaction-scoped, which is PgBouncer-safe).
7. **Required Tests Before Implementation:**
   - Measure actual PgBouncer active/waiting client counts, `DATABASE_URL` pooler params, and max serverless lambda concurrency across all 3 apps.
   - Load-test candidate `connection_limit` values against staging PgBouncer with concurrent SSR/API traffic before changing defaults.
8. **Corrected Severity & Priority:** **High** (architectural query-count multiplier) — **Split implementation**: proceed immediately with query consolidation (`PERF-02`, `PERF-06`), keep `connection_limit` unchanged until runtime pooler metrics are captured.

---

### PERF-02: Admin `/analytics` Sequential Queries & `getDashboardStats` Duplicate/Wrong Commission Aggregate

1. **Original Finding & Severity:** *"Admin `/analytics` executes 10 sequential DB queries; `getDashboardStats` executes duplicate payment aggregate and sequential review aggregate"* — **Critical** ([apps/admin-panel/src/app/(dashboard)/analytics/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/%28dashboard%29/analytics/page.tsx), [apps/admin-panel/src/lib/analytics.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/lib/analytics.ts)).
2. **Code Existence:** **Yes**, exact sequential & duplicate query patterns exist.
3. **Exact Source-Code Evidence:**
   - [analytics/page.tsx:42-73](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/%28dashboard%29/analytics/page.tsx#L42-L73): 10 sequential `await db.*` calls (`classSession.count`, `booking.count`, `payment.aggregate`, 3× profile/course counts, `review.aggregate`, `teacherProfile.findMany`, `language.findMany`).
   - [analytics.ts:27-28](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/lib/analytics.ts#L27-L28): Identical `db.payment.aggregate({ where: { status: "SUCCESS" }, _sum: { amount: true } })` executed twice concurrently into `totalRevenue` and `commissionEarned` (`L52-L53`).
   - [analytics.ts:45](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/lib/analytics.ts#L45): `await db.review.aggregate(...)` awaits sequentially *after* the 13-query `Promise.all` finishes.
4. **Validation Status:** **`PARTIALLY CONFIRMED`** (Performance bottleneck confirmed; Stage 3's commission calculation proposal is unsafe without resolving schema unit discrepancies).
5. **Technical Correctness of Proposed Solution:**
   - Consolidating `analytics/page.tsx` counts/aggregates into 1 parameterized CTE query (or `Promise.all` + `unstable_cache` with `requireAdmin()` kept outside the cache wrapper) is technically sound and eliminates 9 DB round-trips. Merging `review.aggregate` into `Promise.all` (or the CTE) and deleting the duplicate `db.payment.aggregate` in `analytics.ts` is also sound.
   - **CRITICAL BUSINESS-FORMULA FLAW:** Stage 3 recommends computing `"true commissionEarned"` from SQL (`Booking.commissionAmount` or platform `%`), but direct source inspection reveals an **unresolved unit mismatch across the codebase**:
     - `Payment.amount` is in **INR paise** ([analytics.ts:4-5](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/lib/analytics.ts#L4-L5): *"Money values are in paise throughout the schema"*).
     - Yet [booking.ts:36,282,298](file:///c:/Users/PRIYANSHU/Language_metrics/packages/live-classes/src/booking.ts#L36) hardcodes `COMMISSION_PCT = 20` on `price` (**coins**, where [demo.ts:12](file:///c:/Users/PRIYANSHU/Language_metrics/packages/live-classes/src/demo.ts#L12) sets `DEMO_CLASS_COINS = 29` — vs [seed.mjs:26](file:///c:/Users/PRIYANSHU/Language_metrics/packages/database/prisma/seed.mjs#L26) setting `COMMISSION_PCT = "30"`, `COIN_TO_INR_RATE = "1"`, `DEMO_CLASS_FEE = "2900"`), and [settlement.ts:361-370](file:///c:/Users/PRIYANSHU/Language_metrics/packages/live-classes/src/settlement.ts#L361-L370) updates `Booking.commissionAmount` from `chargedCoins` (`coins`, NOT paise).
     - Meanwhile, [classes/[id]/page.tsx:143](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/%28dashboard%29/classes/%5Bid%5D/page.tsx#L143) displays `(booking.commissionAmount / 100).toFixed(2) INR`, and [payments/page.tsx:89](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/%28dashboard%29/payments/page.tsx#L89) treats `payment.booking.commissionAmount` on the same scale as `payment.amount` (paise).
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Financial Integrity Risk:** Blindly summing `Booking.commissionAmount` (mixing 29-coin rows and 2900-paise legacy rows or dividing coins by 100 as INR) yields incorrect revenue/commission figures (off by up to 100× or conflicting with `PlatformSetting.COMMISSION_PCT`).
   - **Authorization Risk:** Never place `requireAdmin()` *inside* `unstable_cache` (it already wraps calls in `AnalyticsPage` at `L27`, must remain outside).
   - **Cache Freshness:** Note `totalRev` vs `avgRating` partial error degradation (`analytics/page.tsx:29-77`) is one `try/catch`, so a single SQL CTE behaves identically on failures.
7. **Required Tests Before Implementation:**
   - Unit test verifying SQL CTE output matches Prisma count/avg queries against seeded test data (handling `NULL` / empty-table `0` defaults).
   - Product/DB audit confirming whether `Booking.commissionAmount` in production stores coins (`×100` needed for paise) or paise, and whether `COMMISSION_PCT` comes from `PlatformSetting` (`30%`) or `booking.ts` (`20%`).
8. **Corrected Severity & Priority:** **High** (Performance) / **Critical** (Financial reporting integrity on `commissionEarned`) — Parallelize/CTE `analytics` now; **block** changing `commissionEarned` calculation pending business unit sign-off.

---

### PERF-03: `@repo/student-portal` Barrel Import in `TopBar` & `student-web` Live Classroom Layout

1. **Original Finding & Severity:** *"Eager `@repo/student-portal` barrel import in `TopBar` forces `zod` and `framer-motion` into Teacher and static Student bundles; live classroom sits inside authenticated layout"* — **Critical** ([TopBar.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/TopBar.tsx#L9), [teacher-web TopBar.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/TopBar.tsx#L9), [packages/student-portal/package.json](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/package.json), [live/[sessionId]/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/%28authenticated%29/live/%5BsessionId%5D/page.tsx)).
2. **Code Existence:** **Yes**, all imports, barrel structure, and layout nesting exist.
3. **Exact Source-Code Evidence:**
   - [student-web/src/components/layout/TopBar.tsx:9](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/TopBar.tsx#L9) and [teacher-web/src/components/layout/TopBar.tsx:9](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/TopBar.tsx#L9) both import `{ NotificationsPanel } from "@repo/student-portal"`.
   - [packages/student-portal/package.json:5-8](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/package.json#L5-L8) exposes only `"."` (`./src/index.ts`) and `"./chat-polling"`.
   - [packages/student-portal/src/index.ts:1-9](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/index.ts#L1-L9) exports all 8 screens + `NotificationsPanel` + `PortalProvider`.
   - [packages/student-portal/src/config.tsx:4,52](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/config.tsx#L4) imports `{ MotionConfig } from "framer-motion"` inside `PortalProvider`, which [student-web/(authenticated)/layout.tsx:4,41](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/%28authenticated%29/layout.tsx#L4) mounts for **all** `(authenticated)` routes (`/faq`, `/privacy`, `/terms`, `/live/[sessionId]`, etc.).
   - [apps/student-web/src/app/(authenticated)/live/[sessionId]/page.tsx:1-23](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/%28authenticated%29/live/%5BsessionId%5D/page.tsx#L1-L23) renders inside `(authenticated)/layout.tsx` (inheriting `AppShell`, `Sidebar`, `TopBar`, and `PortalProvider`).
   - *Evidence caveat:* Specific KB measurements (`1,215.1 KB`, `1,152.7 KB`, `1,799.7 KB`, `276.8 KB`, `215 KB`) come from Stage 2/3 `.next/diagnostics/route-bundle-stats.json` output, not freshly re-run in Stage 4.
4. **Validation Status:** **`CONFIRMED`** (with two important architectural omissions in Stage 3's fix).
5. **Technical Correctness of Proposed Solution:**
   - **Omission 1 (`PortalProvider` in `student-web`):** Creating `@repo/student-portal/notifications-panel` alone fixes `teacher-web`'s `/teacher/*` routes (because `teacher-web`'s `AppShell`/`TopBar` does not mount `PortalProvider`), **but will NOT remove `framer-motion` from `student-web`'s `/faq`, `/terms`, `/privacy`, or dashboard layouts** while `(authenticated)/layout.tsx:4` imports `PortalProvider` from `@repo/student-portal` and `config.tsx:4` statically imports `MotionConfig` from `framer-motion` (also requiring `./provider` subpath or lazy `MotionConfig`, and moving truly public/static legal/FAQ pages out of `(authenticated)` if desired).
   - **Omission 2 (`Dependencies: None` is WRONG for `/live/[sessionId]`):** Stage 3 claimed `Dependencies: None`, yet [student-web/src/app/layout.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/layout.tsx) only mounts `<AuthProvider>` (not `<AppShell>`), and `student-web/src/proxy.ts` does not gate page routes yet (`PERF-14`). Moving `/live/[sessionId]` out of `(authenticated)/layout.tsx` drops `<AppShell>`'s unauthenticated redirect to `/login` unless `PERF-14` edge gating (for `/live/*`) or a lightweight auth guard wraps it.
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Unauthenticated Route Exposure:** Moving `/live/[sessionId]` out of `(authenticated)` without `PERF-14` leaves unauthenticated visitors sitting on the classroom shell until token fetch fails with 401 instead of redirecting to `/login`.
   - **Accessibility Regression:** Removing `MotionConfig reducedMotion="user"` accidentally would break reduced-motion preferences unless kept cleanly for animated routes.
   - **Workspace Package Exports:** Adding subpath exports (`"./notifications-panel"`, `"./provider"`) must update `packages/student-portal/package.json` `exports` cleanly and satisfy TypeScript (`moduleResolution: "bundler"`).
7. **Required Tests Before Implementation:**
   - Full `tsc --noEmit`, `pnpm build` bundle stats before/after comparison across `student-web` and `teacher-web`.
   - Auth/redirect E2E or component check verifying unauthenticated `/live/[sessionId]` still redirects cleanly to `/login`.
8. **Corrected Severity & Priority:** **Critical** — Split into: (a) Safe now: `teacher-web` & `student-web` `NotificationsPanel` + `CommandPalette` dynamic import & subpath export (`No dependency`); (b) Sequenced after `PERF-14`: relocate `/live/[sessionId]` outside `(authenticated)/layout.tsx`.

---

### PERF-04: `AppShell` Mounts Children Before `AuthProvider` Registers `fetchWithRefresh`

1. **Original Finding & Severity:** *"`AppShell` mounts children before auth resolves and before parent `AuthProvider` registers `fetchWithRefresh`"* — **High** ([student-web AppShell.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/AppShell.tsx), [auth-client.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/auth-client.tsx), [useResource.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/ui/src/useResource.ts)).
2. **Code Existence:** **Yes**, exact effect ordering exists.
3. **Exact Source-Code Evidence:**
   - [student-web/src/lib/auth-client.tsx:61-63](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/auth-client.tsx#L61-L63) & [teacher-web/src/lib/auth-client.tsx:63-65](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/lib/auth-client.tsx#L63-L65): `useEffect(() => { setResourceFetch(fetchWithRefresh); }, []);`.
   - [packages/ui/src/useResource.ts:117-120,218,224-242](file:///c:/Users/PRIYANSHU/Language_metrics/packages/ui/src/useResource.ts#L218-L242): `customResourceFetch` defaults to `null`; child `useJsonResource` runs `useEffect` (`L117`) **before** parent `AuthProvider` `useEffect` (`L61`), hitting `customResourceFetch ?? fetch` (`L237`) on initial mount when `AppShell` (`student-web/AppShell.tsx:53-64`, `teacher-web/AppShell.tsx:82-95`) intentionally lets `{children}` mount while `isLoading === true`.
   - **Critical Counter-Evidence:** [apps/student-web/src/components/layout/AppShell.parallel-auth.test.tsx:40-51](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/AppShell.parallel-auth.test.tsx#L40-L51) **explicitly tests** *"renders shell and children immediately while auth is in-flight (`isLoading = true`)"* and *"Full screen spinner must NOT block children"* (`"Children must mount immediately so parallel data fetching can begin"`).
4. **Validation Status:** **`PARTIALLY CONFIRMED`** (`setResourceFetch` ordering bug is confirmed; blocking `{children}` behind `isLoading` is incorrect and breaks existing tests).
5. **Technical Correctness of Proposed Solution:**
   - **Correct part:** Register `setResourceFetch(fetchWithRefresh)` synchronously (guarded by `typeof window !== "undefined"` at module scope, or idempotently during initial `AuthProvider` render/initializer before effects run — note `AppShell.parallel-auth.test.tsx` and `useResource` tests may expect isolated global state, so initializing idempotently inside `AuthProvider` + keeping cleanup hooks in tests avoids surprising module-import side effects).
   - **Incorrect part:** Blocking `{children}` inside `AppShell` while `isLoading === true` **directly contradicts** the parallel-auth architecture tested by `AppShell.parallel-auth.test.tsx`, re-introduces a serial waterfall (`auth/me` -> child fetches), and hurts LCP/TTI on every cold load. Unauthenticated redirects on page navigation belong at Edge `proxy.ts` (`PERF-14`), NOT inside a client `isLoading` blocker. *(Note: On `teacher-web`, `proxy.ts` already gates `/teacher/*` & `/student/*`, so an unauthenticated cold hit never reaches `AppShell`; on `student-web`, `PERF-14` closes that gap without serializing authenticated loads.)*
6. **Security, Auth, Financial & Compatibility Risks:**
   - **SSR / Test Pollution:** Calling `setResourceFetch` unconditionally at top-level module evaluation during SSR could bind browser-oriented `fetchWithRefresh` on the server or persist across Vitest test files if not scoped cleanly (`typeof window !== "undefined"`) and reset in `afterEach`.
   - **Silent 401 Race on Expired Cookie:** Until `setResourceFetch` is fixed synchronously, `useJsonResource` requests fired on cold reload with an expired 15m access token (while refresh token is valid) fail with `401` instead of auto-refreshing!
7. **Required Tests Before Implementation:**
   - Run `AppShell.parallel-auth.test.tsx` (must stay green without weakening assertions).
   - Add a cold-mount unit test asserting `useJsonResource` calls `fetchWithRefresh` (not global `fetch`) on the very first mount effect when parent is `AuthProvider`.
8. **Corrected Severity & Priority:** **High** — Fix synchronous `setResourceFetch` registration immediately (keep `{children}` unblocked).

---

### PERF-05: Unoptimized Brand Assets & `next.config.ts` Image Configuration

1. **Original Finding & Severity:** *"Unoptimized brand assets (`2.6 MB` across 3 files) serve a `1,152.7 KB` PNG inside `32×32 px` sidebar headers"* — **High** ([apps/*/next.config.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/next.config.ts#L92-L100), [student-web Sidebar.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/Sidebar.tsx#L54), `public/brand/*`).
2. **Code Existence:** **Mixed — file sizes & `unoptimized` `<Image>` props exist; the `next.config.ts` claim does NOT exist.**
3. **Exact Source-Code Evidence:**
   - **Refutation of Stage 3 `next.config.ts` claim:**
     - [apps/student-web/next.config.ts:92-100](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/next.config.ts#L92-L100): Explicitly enables Next.js optimization (`formats: ["image/avif", "image/webp"]`); **no `unoptimized: true`**.
     - `apps/teacher-web/next.config.ts`: Same (`formats: ["image/avif", "image/webp"]`); **no `unoptimized: true`**.
     - [apps/admin-panel/next.config.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/next.config.ts): No `images` key (Next.js optimization enabled by default), and [admin-panel/src/components/layout/sidebar.tsx:33-42](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/components/layout/sidebar.tsx#L33-L42) uses `<Image src="/brand/logo-full.png" fill sizes="32px" priority />` **without** `unoptimized`.
   - **Actual root cause of oversized sidebar image:**
     - [apps/student-web/src/components/layout/Sidebar.tsx:54](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/Sidebar.tsx#L54): `<Image unoptimized width={96} height={96} src="/brand/logo-full.png" ... />` bypasses Next.js `/_next/image` resizing and serves the raw `1254×1254` `1,152.7 KB` (`1,180,317` bytes) PNG inside a `32×32` (`h-8 w-8`) box!
     - [apps/teacher-web/src/components/layout/Sidebar.tsx:52](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/Sidebar.tsx#L52): Identical `unoptimized width={96} height={96}` on `/brand/logo-full.png`.
     - Other banners: `hero-globe.jpg` (`1024×1024`, `712.0 KB`) is only used in `AuthLayout.tsx` (not landing `/`); `mission-banner.png` (`741.1 KB`) is used on `Mission.tsx`, `coming-soon`, and admin login (not landing `/`).
4. **Validation Status:** **`PARTIALLY CONFIRMED`** (Stage 2/3 misattributed the optimization bypass to `next.config.ts`).
5. **Technical Correctness of Proposed Solution:**
   - Exporting a dedicated `64×64` / `96×96` WebP/PNG icon (or SVG) for sidebars **and** removing `unoptimized` from `Sidebar.tsx` (`student-web` & `teacher-web`) works well. Converting `hero-globe.jpg` & `mission-banner.png` to compressed WebP/AVIF reduces auth/marketing payload without altering `next.config.ts`. Keep `unoptimized` only for dynamic/unlisted external URLs not covered by `remotePatterns` (e.g., arbitrary uploaded `avatarUrl` if needed).
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Low risk.** Removing `unoptimized` from arbitrary user-supplied `avatarUrl` (`<Avatar>`) **without** verifying `remotePatterns` in `next.config.ts` would throw runtime Next.js `Invalid src prop` errors if avatars are hosted outside Supabase/Google/GitHub/FlagCDN/Pravatar! Only remove `unoptimized` on local `/brand/*` assets or allowlisted hosts.
7. **Required Tests Before Implementation:**
   - Visual check across `student-web`, `teacher-web`, and `admin-panel` sidebars (`object-[50%_5%]` crop alignment if icon dimensions change) + build/runtime verification on `/_next/image` responses.
8. **Corrected Severity & Priority:** **Medium** (downgraded from High: `admin-panel`, `<Logo />`, and landing `/` were NOT serving raw `1.15 MB` `logo-full.png`—only `student-web` & `teacher-web` sidebars did, and browsers cache the static file after first load).

---

### PERF-06: Unbounded `findMany`, Wide Includes & Full JS Ledger Scan

1. **Original Finding & Severity:** *"Unbounded `findMany` queries with wide includes and full JS ledger scan degrade performance linearly with growth"* — **High** (`v1/me`, `students/dashboard`, `students/classes`, `v1/classes`, `teachers/schedule`, `teachers/wallet`, `teacher-service.ts`, Admin `classes`/`invoices`/`payouts`).
2. **Code Existence:** **Yes**, all referenced unbounded scans exist.
3. **Exact Source-Code Evidence:**
   - [apps/student-web/src/app/api/v1/me/route.ts:38-48](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/v1/me/route.ts#L38-L48): `db.coinTransaction.findMany({ where: { userId }, select: { amount: true } })` summed via `transactions.reduce(...)`.
   - `apps/student-web/src/app/api/students/dashboard/route.ts` & [apps/teacher-web/src/app/api/students/dashboard/route.ts:59-60](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/api/students/dashboard/route.ts#L59-L60): run `coinTransaction.aggregate` and unbounded `booking.findMany` (whereas [apps/student-web/src/app/api/students/wallet/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/wallet/route.ts) already uses `getCoinBalance(userId)` + `take: 50`).
   - Direct grep confirmation (`packages/database/src/coin-ledger.ts`): **only** `coin-ledger.ts` writes `coinTransaction.create`, keeping `CoinAccount` and `CoinTransaction` synchronized inside mutations.
   - [packages/database/src/coin-ledger.ts:94](file:///c:/Users/PRIYANSHU/Language_metrics/packages/database/src/coin-ledger.ts#L94): `getCoinBalance(userId)` returns `ZERO` (`available: 0, held: 0`) if no `CoinAccount` row exists!
   - [packages/api-contracts/src/booking.ts:32-35](file:///c:/Users/PRIYANSHU/Language_metrics/packages/api-contracts/src/booking.ts#L32-L35): `BookingListResponseSchema` defines `{ bookings: z.array(...), total: z.number() }` with **no** pagination metadata (`nextCursor` / `hasMore`).
4. **Validation Status:** **`CONFIRMED`** (with **critical backfill & API contract prerequisites**).
5. **Technical Correctness of Proposed Solution:**
   - Reading `CoinAccount` via `getCoinBalance()` and adding `take`/`cursor` + `select` projections is technically right, **subject to two mandatory constraints**:
     1. **`CoinAccount` Backfill Prerequisite:** Because `getCoinBalance()` returns `0` when `!account` (instead of falling back to `coinTransaction`), legacy accounts created before `CoinAccount` was introduced **will display `0` coins** if `packages/database/scripts/backfill-coins.ts` (`db:backfill-coins`) has not been run on production!
     2. **Mobile API Contract Compatibility (`/api/v1/classes`):** Changing `/api/v1/classes` response shape or forcing a tiny default page breaks `apps/student-mobile` if `BookingListResponseSchema` rejects unknown/missing fields or mobile assumes all bookings arrive. Must make `limit`/`cursor` **optional query parameters** (preserving `BookingListResponseSchema` `{ bookings, total }`, adding optional `nextCursor?: string` only if contracts + mobile are updated together), OR paginate strictly when requested.
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Financial Display / Spend Risk:** Stale or missing `CoinAccount` row returning `0` on `/api/v1/me` or dashboard while `coinTransaction` holds positive balance breaks student UX and mobile sync (though spend/hold checks in `coin-ledger.ts` already consult `CoinAccount`).
   - **Backward-Compatibility Break (`student-mobile`):** Schema parsing in `BookingListResponseSchema` / `WalletHistoryResponseSchema` (`packages/api-contracts/src/wallet.ts:44-47`) will fail mobile clients if required fields change or pagination truncates expected lists silently.
   - **Admin Pagination UX:** Adding `take` on Admin `/classes`, `/invoices`, `/payouts` requires implementing URL searchParams pagination UI (`?page=...` + `Prev`/`Next`), otherwise admins silently lose access to older rows.
7. **Required Tests Before Implementation:**
   - Verify production/staging row count parity: `SELECT COUNT(*) FROM "User" u WHERE NOT EXISTS (SELECT 1 FROM "CoinAccount" c WHERE c."userId" = u.id)` (plus balance reconciliation against `SUM(coin_transactions.amount)`).
   - Contract tests for `StudentMeResponseSchema` and `BookingListResponseSchema` with `student-mobile`.
8. **Corrected Severity & Priority:** **High** — Add pagination + SQL balance first on web admin/student endpoints with UI controls; gate `CoinAccount` switch on backfill verification.

---

### PERF-07: Admin `force-dynamic` Pages & `DashboardLayout` Re-execution

1. **Original Finding & Severity:** *"Admin `force-dynamic` pages and `DashboardLayout` re-execute `requireAdmin()` and uncached SQL queries on every navigation and revisit"* — **High** ([apps/admin-panel/src/app/(dashboard)/layout.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/%28dashboard%29/layout.tsx), `(dashboard)/**/page.tsx`, [apps/admin-panel/next.config.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/next.config.ts)).
2. **Code Existence:** **Partially — `force-dynamic` & `requireAdmin()` exist, BUT `"zero client SWR caching"` is FALSE.**
3. **Exact Source-Code Evidence:**
   - `dynamic = "force-dynamic"` is exported on `(dashboard)` pages (e.g., [analytics/page.tsx:6](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/%28dashboard%29/analytics/page.tsx#L6)), and `DashboardLayout` calls `requireAdmin()`.
   - **Refutation of Stage 3 `"zero client cache / every revisit"` claim:** [apps/admin-panel/next.config.ts:393-401](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/next.config.ts#L401) sets `experimental: { staleTimes: { dynamic: 15, static: 300 } }`, explicitly caching dynamic RSC router payloads on the client for **15 seconds** across soft `<Link>` and Back/Forward navigations (the inline comment explains 15s was intentionally chosen so revoked admins do not retain access indefinitely).
4. **Validation Status:** **`PARTIALLY CONFIRMED`** (Server re-runs occur on cold load, hard refresh, `router.refresh()`, or >15s revisits — NOT on every rapid navigation).
5. **Technical Correctness of Proposed Solution:**
   - Keeping `requireAdmin()` uncached per server render while moving heavy aggregate/trend reads into `unstable_cache` (with `revalidateTag` on mutations) + `Suspense` streaming is **technically sound**, provided strictly **non-user-scoped aggregate metrics** are cached and **PII/RBAC-restricted tables** or audit logs remain uncached (or strictly keyed cleanly after permission check). Note also `requireAdmin()` per layout + page invokes React `cache()` only if wrapped with `react`'s `cache()` — otherwise each route hits DB/session verify twice (`layout.tsx` + `page.tsx`) if `requireAdmin()` reads DB/session uncached!
6. **Security, Auth, Financial & Compatibility Risks:**
   - **CRITICAL AUTH RISK:** Never cache `requireAdmin()`, session verification, or permission-filtered RSC output inside `unstable_cache` (shared across requests/users). Any cached helper (`getDashboardStats`, `getRevenueTrend`) must only be invoked *after* `await requireAdmin()` / `await requirePermission(...)` completes.
   - **Stale Sensitive Data Risk:** Do NOT cache admin operational queues (pending payouts, open complaints, live session ops, audit logs) for long TTLs without guaranteed cross-route tag invalidation (`PERF-16`), or admins may act on already-settled payouts/tickets.
7. **Required Tests Before Implementation:**
   - RBAC security test verifying non-admin or revoked-admin sessions still receive 401/403 redirect on Server Component render even when `unstable_cache` is warm.
   - Integration test confirming mutations invalidate affected aggregate tags.
8. **Corrected Severity & Priority:** **Medium** (downgraded from High because 15s Client Router Cache already shields soft intra-panel back-and-forth navigation, and `Suspense` + `PERF-02`/`PERF-16` cover the heavy SQL part).

---

### PERF-08: Landing `Hero` Continuous `mousemove` `useState` Re-renders

1. **Original Finding & Severity:** *"Landing `Hero` stores continuous `onMouseMove` pointer coordinates in React state re-rendering 22 floating nodes on every pixel"* — **High** ([apps/teacher-web/src/features/home/components/Hero.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/features/home/components/Hero.tsx#L15-L27)).
2. **Code Existence:** **Yes**.
3. **Exact Source-Code Evidence:**
   - [Hero.tsx:15-27,45](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/features/home/components/Hero.tsx#L15-L27): `const [mousePos, setMousePos] = useState({ x: 0, y: 0 });` updated via `handleMouseMove` attached to the `<section onMouseMove={handleMouseMove}>` (`L45`) covering `min-h-[100dvh]`.
4. **Validation Status:** **`CONFIRMED`**
5. **Technical Correctness of Proposed Solution:**
   - Replacing `useState` with Framer Motion `useMotionValue` + `useTransform` / `useSpring` eliminates React reconciliation completely on pointer move and uses compositor transforms cleanly (`framer-motion` is already imported on `L5`). Also gate or skip work cleanly on coarse/touch pointers (`matchMedia('(pointer: fine)')`) and `prefers-reduced-motion`.
6. **Security, Auth, Financial & Compatibility Risks:**
   - **None** (purely visual marketing section). Ensure `useMotionValue` cleanup/initial `{ x: 0, y: 0 }` on `onMouseLeave` doesn't leave offset transforms stuck.
7. **Required Tests Before Implementation:**
   - Visual smoke check on desktop mousemove + reduced-motion browser setting.
8. **Corrected Severity & Priority:** **Medium** (affects pointer interaction smoothness on desktop `/` landing, not initial load/TTFB or authenticated panels).

---

### PERF-09: Root-Level `useNow(15_000)` Timer Re-renders Whole Pages & Sorting Memos

1. **Original Finding & Severity:** *"Root-level `useNow(15_000)` timer re-renders entire Student and Teacher screens and recomputes memoized sorting every 15s"* — **Medium** ([join-window.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/classroom/src/join-window.ts), [Classes.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Classes.tsx#L63-L94), [teacher/dashboard/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/teacher/dashboard/page.tsx#L112-L140), `schedule/page.tsx`, `sessions/page.tsx`, `Dashboard.tsx`).
2. **Code Existence:** **Yes**.
3. **Exact Source-Code Evidence:**
   - [Classes.tsx:63,75-94](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Classes.tsx#L63-L94): `const now = useNow();` at component root, and `groups` `useMemo` includes `[data, tab, now]` (`L94`), causing full booking array sort and `toLocaleDateString` grouping every 15s even when booking order cannot change (and `"Today"`/`"Tomorrow"` labels only change at midnight!).
   - [teacher/dashboard/page.tsx:112,117-140](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/teacher/dashboard/page.tsx#L112-L140): `now = useNow()` at root feeds `todayDate`, `greeting`, and `derived` `useMemo` (computing `weekSessions` status tones every 15s).
4. **Validation Status:** **`CONFIRMED`**
5. **Technical Correctness of Proposed Solution:**
   - Scoping `useNow()` down to leaf `<SessionCard>` / `<JoinButton>` / `<RelativeCountdown>` components is **sound** — *except* note that `dayLabel(d, now)` (`Classes.tsx:87`) and `dayStamp` / `greeting()` (`teacher/dashboard/page.tsx:117`) depend on the calendar date/hour, so those root memos still need a lightweight daily/hourly trigger (e.g., midnight `dayKey` or `useNow(60_000)` only for header/date grouping, OR deriving `dayStamp` inside leaf/minute-level hook) so an open tab overnight rolls `"Today"` -> `"Tomorrow"` cleanly.
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Join-Window UX Risk:** Classroom `ENTER_EARLY_MS` / join button enablement **must** still fire within 15s of class start; keep `useNow(15_000)` inside the leaf Join/Status component.
7. **Required Tests Before Implementation:**
   - Unit test verifying Join button activates automatically when `now` crosses the join threshold and `dayLabel` updates when day rolls over.
8. **Corrected Severity & Priority:** **Medium** — Safe, localized refactor.

---

### PERF-10: `teacher-web` Edge Proxy Calls `importSPKI` on Every Protected Request

1. **Original Finding & Severity:** *"`teacher-web` Edge Proxy re-parses and runs `importSPKI` on `JWT_PUBLIC_KEY` on every protected request"* — **Medium** ([apps/teacher-web/src/proxy.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/proxy.ts#L46-L54)).
2. **Code Existence:** **Yes**.
3. **Exact Source-Code Evidence:**
   - [apps/teacher-web/src/proxy.ts:46-54,181](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/proxy.ts#L46-L54): `getPublicKey()` reads `process.env.JWT_PUBLIC_KEY` and calls `await importSPKI(pem.replace(/\\n/g, "\n"), "RS256")` unconditionally on every request hitting protected prefixes.
4. **Validation Status:** **`CONFIRMED`**
5. **Technical Correctness of Proposed Solution:**
   - Caching the imported `CryptoKey` **promise** (keyed by raw `pem` string so env/key rotation invalidates cleanly, and clearing cache on rejection so transient failure isn't poisoned) is completely sound and removes redundant WebCrypto ASN.1/SPKI parsing on every edge invocation.
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Key Rotation Risk:** If cached blindly without checking `cachedPem === pem`, rotating `JWT_PUBLIC_KEY` in hot/reused workers would break verification; key the cache by `pem`. Do NOT cache failed (`null`) promises permanently.
7. **Required Tests Before Implementation:**
   - Unit test on `proxy.ts` verifying repeated requests reuse cached `CryptoKey` and a changed `JWT_PUBLIC_KEY` triggers re-import.
8. **Corrected Severity & Priority:** **Medium** — Quick win, low risk.

---

### PERF-11: `withCache` Singleflight, Pre-Cache DB Query in `discover`, and Broken Multi-Instance Invalidation

1. **Original Finding & Severity:** *"`withCache` lacks singleflight coalescing; `discover` queries DB before checking cache; `invalidateCache` leaves multi-instance `memoryCache` stale"* — **Medium** ([student-web/src/lib/api-cache.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/api-cache.ts#L101-L160), [teacher-web/src/lib/api-cache.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/lib/api-cache.ts), [discover/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/discover/route.ts#L39-L43)).
2. **Code Existence:** **Yes**, **plus a newly discovered bug in `invalidateCache` callers**.
3. **Exact Source-Code Evidence:**
   - [discover/route.ts:39-43](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/discover/route.ts#L39-L43): Awaits `db.studentProfile.findUnique({ select: { preferredCurrency: true } })` *before* calling `withCache(...)` so currency is included in the cache key (`L36`).
   - [api-cache.ts:102-105](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/api-cache.ts#L102-L105): Unbounded `memoryCache` `Map` without LRU eviction or singleflight in-flight `Promise` coalescing.
   - [api-cache.ts:138-160](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/api-cache.ts#L138-L160): `invalidateCache(prefix)` deletes only from local `memoryCache` (stale on all other Vercel serverless instances!) and starts `redis.scanStream(...)` with an un-awaited `void pipeline.exec()` inside `'data'`, returning before Redis keys are even scanned or deleted!
   - **Additional Stage 4 Finding (Dead Code):** [reschedule/route.ts:37](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/classes/%5Bid%5D/reschedule/route.ts#L37) and [book/route.ts:70](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/teacher/%5Bid%5D/book/route.ts#L70) call `invalidateCache("dashboard:")`, yet **neither** `/api/students/dashboard` nor `/api/teachers/dashboard` calls `withCache` (only `/api/auth/me` and `/api/students/discover` use `withCache`).
4. **Validation Status:** **`CONFIRMED`**
5. **Technical Correctness of Proposed Solution:**
   - **Redis Invalidation Across Serverless Instances:** Even awaiting `scanStream` + `DEL` in Redis **still leaves per-isolate `memoryCache` stale** in multi-instance serverless deployments until `ttlMs` expires! Either:
     1. Replace shared-state L1 `memoryCache` with a **namespace version epoch stored in Redis** (`cache:ns:discover` integer bumped via `INCR` on `invalidateCache("discover:")`, awaited cleanly with short timeout, and used inside keys `v${epoch}:...`, keeping L1 only for ultra-short micro-bursts <= 2–5s or omitting L1 when Redis is active), **OR**
     2. Put `memoryCache` behind an explicit max-entry LRU cap + ~3–5s soft ceiling when Redis is reachable.
   - **Singleflight Safety:** Only coalesce **identical `(key)`** requests after auth + query validation + currency resolution so one user's headers/cookies/currency never bleed into another user's response (never coalesce mutable/unkeyed `Set-Cookie` responses!).
   - **`discover` Currency Lookup:** Cache `preferredCurrency` briefly per `userId` (or pass in signed claim / short Redis hash invalidated on `/api/students/profile` PATCH) rather than omitting `currency` from the cache key!
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Cross-User Data Leak / Currency Bleed Risk:** As noted in `discover/route.ts:35-38`, sharing `withCache` keys without `preferredCurrency` (or storing per-user private fields on `/api/auth/me` under a shared key) leaks user data or wrong prices! Keying `/api/auth/me` strictly by `userId` and `discover` by `currency` + query params must be preserved.
   - **Missing Cache Invalidations:** Verify `profile` currency updates and teacher approval/rate edits invalidate `discover:`. Remove or repurpose dead `invalidateCache("dashboard:")` calls cleanly.
7. **Required Tests Before Implementation:**
   - Multi-isolate simulation test verifying `invalidateCache` + version epoch immediately misses on Instance B after Instance A mutates, and falls back safely without hanging >500ms if Redis times out.
   - Concurrent stampede unit test asserting 10 parallel requests to `withCache` invoke `handler` once and return fresh independent `Response` clones to each caller.
8. **Corrected Severity & Priority:** **Medium** — Important correctness & stampede fix before scaling traffic.

---

### PERF-12: Chat Screens Flash Empty State on Revisit & Use Raw `fetch`

1. **Original Finding & Severity:** *"Chat screens flash empty state on revisit and use raw `fetch` instead of `fetchWithRefresh`"* — **Medium** ([packages/student-portal/src/screens/Chat.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Chat.tsx#L52-L136), [teacher/chat/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/teacher/chat/page.tsx)).
2. **Code Existence:** **Yes**.
3. **Exact Source-Code Evidence:**
   - [Chat.tsx:53,57](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Chat.tsx#L53-L57): `threads` initializes lazily from `getEntry<ThreadsCache>(THREADS_KEY)`, whereas `messages` initializes to `useState<ChatMessage[]>([])` (`L57`), flashing empty before `useEffect` hydrates from `getEntry(messagesKey(...))` (`L128`).
   - [Chat.tsx:52,103,136](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Chat.tsx#L103): Destructures `fetch: portalFetch` from `usePortal()` (`L52`), yet calls global `fetch("/api/students/chat", ...)` (`L103`) and `fetch(base, ...)` (`L136`) instead of `portalFetch(...)`!
4. **Validation Status:** **`CONFIRMED`**
5. **Technical Correctness of Proposed Solution:**
   - Initializing `useState<ChatMessage[]>` lazily from `selectedTeacher ? (getEntry<MessagesCache>(messagesKey(selectedTeacher)).data?.messages ?? []) : []` matches `threads` (`L53`).
   - **Implementation Detail Refinement:** Inside `@repo/student-portal/src/screens/Chat.tsx`, call **`portalFetch(...)`** (which both `student-web` and `teacher-web` already bind to `fetchWithRefresh` via `<PortalProvider fetchImpl={portalFetch}>`), rather than importing `@/lib/fetch-with-refresh` inside the shared package! Wait: in `teacher/chat/page.tsx`, use `fetchWithRefresh` directly. Keep `messagesRef` synchronized on initial lazy state as well (`const messagesRef = useRef(messages)`).
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Cross-Account Cache Leak Guard:** Relies on `AuthProvider` calling `setCacheOwner(userId)` / `clearCache()` on logout/account switch (already verified in `auth-client.tsx`).
7. **Required Tests Before Implementation:**
   - Component test verifying revisit renders cached messages on first frame with zero skeleton flicker and retries cleanly once via `portalFetch` on HTTP `401`.
8. **Corrected Severity & Priority:** **Medium** — Clean, low-risk fix.

---

### PERF-13: `CommandPalette` Uses Raw `fetch` Bypassing Shared Cache & Token Refresh

1. **Original Finding & Severity:** *"`CommandPalette` fetches `/api/teachers/students` directly with raw `fetch` bypassing shared resource cache"* — **Medium** ([apps/teacher-web/src/components/layout/CommandPalette.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/CommandPalette.tsx#L70-L80)).
2. **Code Existence:** **Yes**.
3. **Exact Source-Code Evidence:**
   - [CommandPalette.tsx:70-80](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/CommandPalette.tsx#L70-L80): Inside `useEffect`, calls `fetch("/api/teachers/students", { credentials: "include" })` directly and saves into local `useState`.
4. **Validation Status:** **`CONFIRMED`**
5. **Technical Correctness of Proposed Solution:**
   - Replacing raw `fetch` + local `students` state with `useJsonResource<{ students: Student[] }>("/api/teachers/students", { enabled: open && canSearchStudents, staleMs: 30_000 })` is sound, deduplicates requests with `/teacher/students`, and auto-clears via `clearCache()` on logout.
   - **Dependency:** Depends on `PERF-04` (`setResourceFetch(fetchWithRefresh)`) being active synchronously so `useJsonResource` refreshes expired 15m tokens cleanly. Note also handling empty/error fallback gracefully (`students = data?.students ?? []`).
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Low risk:** `canSearchStudents` prevents non-teachers from querying the endpoint; `clearCache()` clears entries on logout.
7. **Required Tests Before Implementation:**
   - Unit test verifying `CommandPalette` does not fetch when `open === false` or `!canSearchStudents`, and uses `useJsonResource` cache on reopen within 30s.
8. **Corrected Severity & Priority:** **Medium** — Implement directly after `PERF-04`.

---

### PERF-14: `student-web` Proxy Skips Page Routes; `AuthProvider` Recreates Context Object Literal

1. **Original Finding & Severity:** *"`student-web` proxy skips page routes delaying unauth redirects; `AuthContext.Provider` allocates inline value object"* — **Medium** ([apps/student-web/src/proxy.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/proxy.ts#L131-L133), [student-web auth-client.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/auth-client.tsx#L174), [teacher-web auth-client.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/lib/auth-client.tsx#L184)).
2. **Code Existence:** **Yes**.
3. **Exact Source-Code Evidence:**
   - [apps/student-web/src/proxy.ts:131-133](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/proxy.ts#L131-L133): `export const config = { matcher: ["/api/:path*"] };` — page requests bypass `proxy()`.
   - [apps/student-web/src/proxy.test.ts:19](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/proxy.test.ts#L19): Explicitly asserts `expect(config.matcher).toEqual(["/api/:path*"])`.
   - [student-web/src/lib/auth-client.tsx:174](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/auth-client.tsx#L174) & [teacher-web/src/lib/auth-client.tsx:184](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/lib/auth-client.tsx#L184): `<AuthContext.Provider value={{ user, isLoading, authError, login, logout, refreshUser }}>`.
   - [apps/student-web/src/app/api/auth/silent-refresh/route.ts:77-81,121](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/auth/silent-refresh/route.ts#L77-L81): `silent-refresh` rotates token, enforces `user.role === "STUDENT"`, and clears student cookies on rejection (`L79-80`), returning `503` without clearing cookies only on unexpected DB outage (`L121`).
4. **Validation Status:** **`CONFIRMED`** (with **high regression & redirect-loop sensitivity** on `proxy.ts`).
5. **Technical Correctness of Proposed Solution:**
   - **Part A (`AuthProvider` `useMemo`):** Trivial, 100% safe, zero risk. Wrap `value` in `useMemo(..., [user, isLoading, authError, login, logout, refreshUser])` in both apps.
   - **Part B (`student-web` edge page auth gate):** Mechanically viable (mirroring `teacher-web/src/proxy.ts`), **but high risk if misconfigured**:
     1. Expanding `config.matcher` immediately breaks [proxy.test.ts:19](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/proxy.test.ts#L19) unless the test is intentionally updated alongside new page-gate tests.
     2. **DO NOT copy `teacher-web`'s uncached `getPublicKey()` (`PERF-10`)** — cache `importSPKI` keyed by PEM string from day one.
     3. **Public vs Protected Route Audit Required:** Currently `(authenticated)` contains `/dashboard`, `/discover`, `/classes`, `/recordings`, `/chat`, `/wallet`, `/profile`, `/support`, `/onboarding`, `/live/*`, plus `/faq`, `/terms`, `/privacy`. If public marketing/auth routes (`/`, `/login`, `/register`, `/verify-email`, `/forgot-password`, `/api/auth/silent-refresh`, `/brand/*`, `/_next/*`) are accidentally swept into protected checks, a **redirect loop** occurs.
     4. **Refresh Redirect Loop Edge Case:** Look at `silent-refresh/route.ts:121`: if an unauthenticated/expired browser has `lm_student_refresh_token` while DB returns 503 (`transient outage`), redirecting `/dashboard -> /api/auth/silent-refresh -> /dashboard` would loop or stall on HTTP 503. Ensure `silent-refresh` `next` validation rejects external URLs (open-redirect prevention) and handles 503 gracefully (e.g., redirect to `/login?error=unavailable`), and mirror `AppShell`'s `emailVerified` / role `STUDENT` enforcement cleanly.
6. **Security, Auth, Financial & Compatibility Risks:**
   - **API CORS/CSRF Isolation:** Ensure `rejectCrossOriginWrite` and `/api/v1/*` CORS handling in `student-web/src/proxy.ts` still run identically on `/api/*` and **never** break `/api/webhooks/*` or mobile Bearer requests!
   - **Open Redirect / Redirect Loop:** Verify `next` query param is strictly same-origin relative path (`/dashboard` etc., never `//evil.com`).
7. **Required Tests Before Implementation:**
   - Update and expand [proxy.test.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/proxy.test.ts) covering: unauth protected page -> `/login?next=...`; expired access + valid refresh cookie -> `/api/auth/silent-refresh`; invalid/non-STUDENT role; open-redirect check on `next`; public routes (`/`, `/login`, `/api/webhooks/*`, `/api/v1/*` CORS) untouched.
8. **Corrected Severity & Priority:** **Medium** — Apply `AuthProvider` `useMemo` immediately; implement `student-web/src/proxy.ts` page gate cleanly **before** moving `/live/[sessionId]` (`PERF-03`).

---

### PERF-15: Sequential DB Writes in LiveKit Webhook & Admin Settings Server Action

1. **Original Finding & Severity:** *"Sequential DB writes inside `for`-loops in LiveKit webhook and Admin settings Server Action"* — **Medium** ([packages/live-classes/src/webhook.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/live-classes/src/webhook.ts#L365-L378), [apps/admin-panel/src/app/(dashboard)/settings/actions.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/%28dashboard%29/settings/actions.ts#L20-L26)).
2. **Code Existence:** **Yes**.
3. **Exact Source-Code Evidence:**
   - [webhook.ts:365-378,387](file:///c:/Users/PRIYANSHU/Language_metrics/packages/live-classes/src/webhook.ts#L365-L387): Fetches `open` rows (`where: { classSessionId, leftAt: null }`), iterates `for (const row of open)` running `await db.liveParticipantSession.update(...)` calculating `leftAt = occurredAt > row.joinedAt ? occurredAt : row.joinedAt`, `durationSeconds`, and `disconnectReason: row.disconnectReason ?? "ROOM_FINISHED"`; then calls `settleClassSession(...)` (`L380`) and `recordDailyUsage({ ..., participantSessions: open.length })` (`L387`).
   - [settings/actions.ts:20-26](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/%28dashboard%29/settings/actions.ts#L20-L26): Loops `for (const setting of settingsToUpdate)` running 3 sequential `await db.platformSetting.upsert(...)`.
4. **Validation Status:** **`CONFIRMED`** (note Prisma `updateMany` CANNOT be used for `webhook.ts`).
5. **Technical Correctness of Proposed Solution:**
   - **`settings/actions.ts`:** Wrapping the 3 upserts in `await db.$transaction(settingsToUpdate.map((s) => db.platformSetting.upsert(...)))` is simple, atomic, and cuts round-trips from 3 to 1.
   - **`webhook.ts` (`onRoomFinished`) Critical Nuance:** Prisma's `.updateMany()` **cannot** compute per-row `GREATEST($1, "joinedAt")`, `ROUND(EXTRACT(EPOCH FROM ...))`, or `COALESCE("disconnectReason", 'ROOM_FINISHED')`. Batching requires a single parameterized `db.$queryRaw` `UPDATE "LiveParticipantSession" ... WHERE "classSessionId" = ${classSessionId} AND "leftAt" IS NULL RETURNING id` (providing `open.length` for `recordDailyUsage`), **or** wrapping the presence close + `settleClassSession` inside one transaction (`db.$transaction(async (tx) => ...)` — check `settleClassSession` lines 408-411 `inTransaction` helper? Wait: `settleClassSession` at `settlement.ts:360-405` calls `db.$transaction` directly without accepting `tx`, so either pass `tx` or close presence right before `settleClassSession` as currently structured). Wait: note locking order! Because `onParticipantLeft` and `onRoomFinished` can arrive concurrently from LiveKit, doing `UPDATE ... WHERE "classSessionId" = $1 AND "leftAt" IS NULL` atomically closes whatever rows are still open without holding uncommitted row locks across multiple JS round-trips! Keep `settleClassSession` running **after** the closure commits (or pass `tx` cleanly inside one transaction while keeping `recordDailyUsage` outside in its own `try/catch` per comment `L382`: *"Telemetry must never fail a webhook that has already moved money"*!).
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Financial Integrity (`settlement.ts`):** `settleClassSession` reads `liveParticipantSession.findMany` to compute billable minutes (`window.connectionSeconds`) and releases/transfers student `CoinAccount` holds -> teacher earnings. Any SQL `UPDATE` rounding error vs `Math.round((leftAt.getTime() - joinedAt.getTime()) / 1000)` (`EXTRACT(EPOCH ...)` vs JS ms rounding at `.5`) or null `joinedAt` handling must match existing TS math exactly, and `recordDailyUsage` MUST stay non-fatal outside the financial commit!
   - Also check `onRoomFinished` webhook tests: raw SQL breaks Prisma query mocks if unit tests mock `db.liveParticipantSession.update` instead of running against Postgres!
7. **Required Tests Before Implementation:**
   - Run existing `@repo/live-classes` webhook & settlement integration tests + verify edge cases (`occurredAt < joinedAt`, `disconnectReason !== null`, concurrent `participant_left` + `room_finished`, `.5s` duration rounding).
8. **Corrected Severity & Priority:** **Low–Medium** (a room usually has only 2 open participants — 1 student + 1 teacher — so loop savings are ~2 queries per class end; `settings/actions.ts` is rare admin write). Fix `settings/actions.ts` anytime; defer `webhook.ts` SQL rewrite until integration tests confirm Postgres vs mocked test compatibility.

---

### PERF-16: `student-web` `unread-notifications` Raw `fetch`; Missing `revalidateTag("dashboard-stats")`

1. **Original Finding & Severity:** *"`student-web` TopBar `unread-count` uses raw `fetch`; Admin `unstable_cache` tag `dashboard-stats` is never revalidated"* — **Medium** ([apps/student-web/src/lib/unread-notifications.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/unread-notifications.ts#L25), [apps/admin-panel/src/lib/analytics.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/lib/analytics.ts#L63)).
2. **Code Existence:** **Yes**.
3. **Exact Source-Code Evidence:**
   - [unread-notifications.ts:25](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/unread-notifications.ts#L25): Calls raw `fetch("/api/students/notifications/unread-count", { credentials: "include", signal })` instead of `fetchWithRefresh(...)`. Also module-level `currentCount` lacks per-user reset if logout doesn't reload page.
   - [analytics.ts:63](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/lib/analytics.ts#L63): Configures `{ tags: ["dashboard-stats"], revalidate: 60 }`. Grep across `apps/admin-panel/src` shows **zero** `revalidateTag` calls (so `dashboard-stats` only expires after 60s TTL, even after admin mutations).
4. **Validation Status:** **`CONFIRMED`**
5. **Technical Correctness of Proposed Solution:**
   - Using `fetchWithRefresh` in `unread-notifications.ts` is straightforward and ensures 401 token refresh works silently without losing `unreadCount` updates after 15 minutes. (Also reset `currentCount = 0` when unauthenticated/logging out.)
   - Calling `revalidateTag("dashboard-stats")` in Admin mutation actions (teacher approve/reject, payout action, complaint update, course publish/unpublish) reduces stale KPI windows below 60s. Note: verify **Next.js `16.4.6`** `revalidateTag` function signature (`revalidateTag(tag, profile)` vs single-arg deprecation in Next 16) before editing!
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Low risk:** Ensure `unread-notifications` resets state cleanly across user logout/switch. Note `revalidateTag` only affects Admin's own cache (`dashboard-stats` is strictly in `admin-panel`).
7. **Required Tests Before Implementation:**
   - Unit test verifying `fetchUnreadCount` retries on 401 via `fetchWithRefresh`.
   - `tsc --noEmit` + integration check confirming `revalidateTag` compiles cleanly in Next 16.4.6.
8. **Corrected Severity & Priority:** **Medium** — Clean, low-risk fix.

---

### PERF-17: Missing Composite B-tree & `pg_trgm` GIN Indexes

1. **Original Finding & Severity:** *"Missing composite B-tree and `pg_trgm` GIN indexes for teacher discovery, user booking history, payments, invoices, and `ILIKE` search"* — **Medium** ([packages/database/prisma/schema.prisma](file:///c:/Users/PRIYANSHU/Language_metrics/packages/database/prisma/schema.prisma), [discover-query.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/discover-query.ts)).
2. **Code Existence:** **Partially — several missing indexes exist, EXCEPT `Payout` already has `createdAt` indexed.**
3. **Exact Source-Code Evidence:**
   - Verified in `packages/database/prisma/schema.prisma`:
     - `TeacherProfile`: has `@@index([status])` and `@@index([language, status])` (lacks `onboardingComplete`, `createdAt`, and GIN trigram indexes for `mode: "insensitive"` substring filters).
     - `StudentProfile`: primary key `@id userId` only (no index on `name` for `contains`/`insensitive` search).
     - `Booking`: has `@@index([studentId, status])`, `@@index([teacherId, status])`, `@@index([status])` (lacks `(studentId, createdAt)`, `(teacherId, createdAt)`, or `(studentId, status, createdAt)` for `orderBy: { createdAt: "desc" }`).
     - `Payment`: has `@@index([status])` and unique gateway IDs (lacks `createdAt` / `(status, createdAt)` for admin payments sorting & revenue trend queries).
     - `Invoice`: has `@@index([userId, createdAt])`, `@@index([status])`, `@@index([emailStatus])` (lacks standalone `createdAt` for admin `/invoices` `orderBy: { createdAt: "desc" }`).
     - **`Payout` Correction:** Already declares `@@index([status])` **and** `@@index([createdAt])` (do **not** add duplicate index).
4. **Validation Status:** **`REQUIRES RUNTIME VALIDATION`**
5. **Technical Correctness of Proposed Solution:**
   - Matching query filters + sort direction (e.g., `Booking(studentId, status, createdAt DESC)` and `Booking(teacherId, createdAt DESC)`) is theoretically sound, **however**:
     - `Booking.status` filter in `/api/students/classes` uses `IN (...)` / `NOT` combined with `ClassSession.scheduledStart` ordering in some paths — an index on `Booking` alone may not cover joins/filters cleanly if Postgres prefers another plan.
     - `pg_trgm` GIN indexes require `CREATE EXTENSION IF NOT EXISTS pg_trgm;` (must verify Supabase extension permissions) and **hurt write amplification** while small tables (<10k rows) are often faster via Seq Scan in Postgres anyway.
     - Running non-`CONCURRENTLY` Prisma DDL on busy `Booking`/`Payment` tables acquires `ACCESS EXCLUSIVE` / `SHARE` write-blocking locks!
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Production Downtime / Lock Risk:** Standard `prisma migrate deploy` wraps migrations in a transaction, making `CREATE INDEX CONCURRENTLY` fail inside Prisma's default transaction wrapper unless placed in a separate manual/non-transactional SQL step or deployed during maintenance.
   - **Write Penalty:** Unneeded GIN indexes slow `User` / `TeacherProfile` / `StudentProfile` updates.
7. **Required Tests Before Implementation:**
   - Capture `EXPLAIN (ANALYZE, BUFFERS)` + `pg_stat_statements` on staging/production copy for `/api/students/discover`, `/api/students/classes`, `/admin/payments`, `/admin/invoices`, `/admin/students`, `/admin/teachers`.
   - Verify whether leading-wildcard `ILIKE '%q%'` actually shows >10ms sequential scans at current row counts.
8. **Corrected Severity & Priority:** **Medium** — **DO NOT IMPLEMENT YET** until query plans prove index benefit; avoid adding duplicate `Payout(createdAt)` index.

---

### PERF-18: Unused `recharts`, Legacy `axios` & Student Routes on `teacher-web`, `chunkBufferRef`, Polling

1. **Original Finding & Severity:** *"Unused `recharts` dependency, legacy `axios` and duplicated student routes on `teacher-web`, unbounded whiteboard `chunkBufferRef`, and HTTP polling traffic"* — **Low** ([apps/teacher-web/package.json](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/package.json#L36-L51), `apps/teacher-web/src/app/student/**`, [useWhiteboard.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/classroom/src/hooks/useWhiteboard.ts)).
2. **Code Existence:** **Yes**.
3. **Exact Source-Code Evidence:**
   - [apps/teacher-web/package.json:36,51](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/package.json#L36-L51): Declares `"axios": "^1.19.0"` and `"recharts": "^3.10.1"`. Stage 1–3 greps confirmed 0 imports of `recharts`; `axios` is used only by legacy admin dashboard (`apps/teacher-web/src/lib/api.ts` / `admin/dashboard`).
   - `packages/classroom/src/hooks/useWhiteboard.ts`: Buffers incoming `sync-chunk` fragments in `chunkBufferRef`; deleted upon completion, without TTL/size eviction if chunks are lost in transit.
4. **Validation Status:** **`CONFIRMED`** (deletion of legacy routes requires traffic verification first).
5. **Technical Correctness of Proposed Solution:**
   - Removing unused `recharts` and adding a TTL / max-buffer bound to `chunkBufferRef` in `useWhiteboard.ts` are completely safe.
   - **HOWEVER**, deleting `apps/teacher-web/src/app/student/**` (`16` pages) or `admin/dashboard` without verifying production routing/traffic telemetry is **risky** — notice `packages/student-portal/src/config.tsx:7-8` explicitly documents *"The student portal is served by two apps: student-web at `/dashboard` and teacher-web at `/student/dashboard`"*, and [teacher-web/src/proxy.ts:207](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/proxy.ts#L207) actively redirects students to `/student/dashboard`!
6. **Security, Auth, Financial & Compatibility Risks:**
   - **Production 404 / Cutover Breakage:** Deleting `/student/*` on `teacher-web` before DNS/redirects or confirming zero student logins on `teacher-web` breaks live student logins cleanly routed there (`proxy.ts:207`).
   - **Whiteboard Packet Ordering:** Any TTL eviction on `chunkBufferRef` must wait conservatively (e.g., 30–60s) and allow clean fallback (`sync-request` re-request) if a snapshot chunk actually dropped.
7. **Required Tests Before Implementation:**
   - Production access log audit of requests to `teacher-web/student/*` and `teacher-web/admin/*` over 14–30 days before removing legacy routes (or replace with permanent HTTP redirects to `student-web` / `admin-panel`).
   - `useWhiteboard` unit test simulating dropped `sync-chunk` confirming eventual eviction without unbounded Map growth.
8. **Corrected Severity & Priority:** **Low** — Safe micro-cleanups first (`recharts`, `chunkBufferRef`); keep legacy `/student/*` routes until cutover telemetry confirms zero reliance.

---

## 4. Corrected Issue Priorities

Re-ordered by **validated production impact × safety**:

| Priority Tier | Issues | Rationale |
|---|---|---|
| **P0 — Immediate High-Impact, High-Confidence** | **`PERF-03` (Part A)**, **`PERF-04` (sync registration only)**, **`PERF-10`**, **`PERF-14` (`AuthProvider` `useMemo`)**, **`PERF-16`** | Eliminates heavy `zod`/`framer-motion` from `teacher-web`, fixes 401 refresh race on cold load (`useJsonResource` & unread count), caches Edge `importSPKI`, stabilizes context identities, and revalidates admin dashboard stats. |
| **P1 — High-Impact Backend/API/UX Fixes (With Guardrails)** | **`PERF-02` (SQL CTE / dedupe only)**, **`PERF-11`**, **`PERF-12`**, **`PERF-13`**, **`PERF-06` (Pagination + UI)** | Cuts admin `/analytics` from 10 to 1 round-trip, fixes multi-instance Redis invalidation & stampedes, removes chat flash + 401 failure, integrates `CommandPalette` into shared cache, bounds unbounded queries with `take`. |
| **P2 — Edge Auth & Classroom Bundle Isolation** | **`PERF-14` (edge page matcher)** -> **`PERF-03` (Part B: decouple `/live/[sessionId]` & `PortalProvider`)** | `PERF-14` must ship **before or alongside** moving `/live/[sessionId]` out of `student-web/(authenticated)/layout.tsx` so classroom stays auth-protected while cutting ~700 KB+ layout overhead. |
| **P3 — Asset, Render & Transaction Cleanup** | **`PERF-05` (`unoptimized` props & asset compression)**, **`PERF-07` (selective `unstable_cache` + `Suspense`)**, **`PERF-08`**, **`PERF-09`**, **`PERF-15`**, **`PERF-18` (Part A: `recharts` + `chunkBufferRef`)** | Smooths desktop Hero pointer interactions, scopes `useNow` to leaves, optimizes sidebar logos, batches admin settings transaction. |
| **Gated / Blocked Pending Validation or Audit** | **`PERF-01` (pool tuning)**, **`PERF-02` (`commissionEarned` formula)**, **`PERF-06` (`CoinAccount` cutover)**, **`PERF-17`**, **`PERF-18` (`/student/*` deletion)** | Require PgBouncer capacity metrics, financial coin-vs-paise sign-off, `db:backfill-coins` verification, `EXPLAIN ANALYZE`, and live traffic logs respectively. |

---

## 5. Findings That Must Not Be Implemented Yet

Do **not** implement the following recommendations as originally written until their prerequisites are satisfied:

1. **`PERF-01` (`connection_limit` increase in `packages/database/src/index.ts`):** Raising `connection_limit` above `1` without Supabase `max_client_conn` headroom & Vercel concurrency math risks database connection exhaustion across all 3 apps.
2. **`PERF-02` (`commissionEarned` formula rewrite in `analytics.ts`):** Summing `Booking.commissionAmount` directly alongside `Payment.amount` (paise) or applying an arbitrary percentage conflicts between `COMMISSION_PCT = 20` (`booking.ts`), `30` (`seed.mjs`), and mixed coin-vs-paise values (`demo.ts` `29` vs `seed.mjs` `2900` vs `classes/[id]/page.tsx` `/ 100`).
3. **`PERF-04` (Stage 3 recommendation to gate `{children}` behind `if (isLoading)`):** Directly breaks `AppShell.parallel-auth.test.tsx` and re-introduces serial auth-then-data waterfalls. Only implement synchronous `setResourceFetch` registration.
4. **`PERF-06` (`CoinAccount` balance cutover on `/api/v1/me` & `/api/students/dashboard`):** Must not deploy until `packages/database/scripts/backfill-coins.ts` (`db:backfill-coins`) is verified 100% applied in production (`getCoinBalance` returns `0` if a user lacks a `CoinAccount` row).
5. **`PERF-06` (Changing `/api/v1/classes` response contract):** Must not alter `BookingListResponseSchema` required shape without coordinated `student-mobile` compatibility.
6. **`PERF-17` (Adding composite B-tree and `pg_trgm` GIN indexes):** Must wait for staging/prod `EXPLAIN (ANALYZE, BUFFERS)` proving seq-scan latency, and must exclude `Payout(createdAt)` which is already indexed.
7. **`PERF-18` (Deleting `apps/teacher-web/src/app/student/**` & `/admin/dashboard`):** Must wait until production request logs confirm zero live student/admin traffic relies on those `teacher-web` routes.

---

## 6. Missing Runtime Evidence

The codebase alone cannot answer these empirical questions — collect them before tuning infra or deploying schema changes:

1. **Supabase PgBouncer Telemetry (`PERF-01`):** Active/waiting client connections, `max_client_conn`, actual transaction hold times, and peak concurrent serverless function invocations per app.
2. **Database Query Execution Plans (`PERF-17`):** `EXPLAIN (ANALYZE, BUFFERS)` + `pg_stat_statements` top queries on realistic production row counts (`Booking`, `TeacherProfile`, `StudentProfile`, `Payment`, `Invoice`, `CoinTransaction`) and verification of `pg_trgm` extension availability.
3. **Database Coin vs. Paise Audit (`PERF-02`, `PERF-06`):**
   - Count of users missing a `CoinAccount` row and parity check (`CoinAccount.available + held` vs `SUM(CoinTransaction.amount)`).
   - Historical distribution of `Booking.commissionAmount` values (detecting coins vs paise legacy rows).
4. **Bundle & Real-User Web Vitals (`PERF-03`, `PERF-05`, `PERF-08`):** Re-verify `.next/diagnostics/route-bundle-stats.json` & Sentry/Vercel Speed Insights LCP/INP/TTFB metrics before & after each rollout.
5. **Production Traffic Logs (`PERF-11`, `PERF-18`):** Request volume hitting `teacher-web/student/*` and `teacher-web/admin/dashboard`, plus Redis cache hit/miss/timeout rates in serverless production.

---

## 7. Recommended Implementation Order

Execute in isolated, reversible PR batches with tests green between each step:

1. **Batch 1 — Zero-Risk Quick Wins:**
   - `PERF-10`: Cache `CryptoKey` by PEM string in `apps/teacher-web/src/proxy.ts`.
   - `PERF-04` (Part A): Register `setResourceFetch(fetchWithRefresh)` synchronously (browser-guarded + Vitest isolation clean) **without** changing `AppShell` `isLoading` rendering.
   - `PERF-14` (Part A): Memoize `AuthContext.Provider` `value` with `useMemo` in `student-web` & `teacher-web`.
   - `PERF-16`: Switch `unread-notifications.ts` to `fetchWithRefresh` (reset on logout); wire `revalidateTag("dashboard-stats")` (verified against Next 16 signature) in admin mutations.
   - `PERF-12` & `PERF-13`: Hydrate `Chat.tsx` messages from `getEntry(...)`, use `portalFetch` in `Chat.tsx`, convert `CommandPalette.tsx` to `useJsonResource`.
   - `PERF-18` (Part A): Remove unused `recharts` dependency; add conservative TTL eviction to `useWhiteboard.ts` `chunkBufferRef`.
2. **Batch 2 — Bundle Splitting (`PERF-03` Part A) & Frontend Render Optimization:**
   - Add `./notifications-panel` subpath export to `@repo/student-portal`; dynamic-import `NotificationsPanel` & `CommandPalette` in `student-web` and `teacher-web`.
   - `PERF-08`: Replace `useState(mousePos)` in `Hero.tsx` with `useMotionValue` + `useSpring`.
   - `PERF-09`: Scope `useNow()` to leaf join/status components cleanly while preserving daily/midnight label updates.
   - `PERF-05`: Generate sized WebP/SVG logo icon, remove `unoptimized` on brand `<Image>` tags in `student-web` & `teacher-web` `Sidebar.tsx`, convert `hero-globe.jpg` & `mission-banner.png`.
3. **Batch 3 — Admin SQL Consolidation & Multi-Instance Cache Correctness:**
   - `PERF-02` (SQL part): Deduplicate `db.payment.aggregate` in `analytics.ts`, merge `review.aggregate`, convert `analytics/page.tsx` counts to 1 SQL CTE wrapped cleanly *behind* `await requireAdmin()`. Keep `commissionEarned` formula unchanged until unit audit completes.
   - `PERF-07`: Wrap non-PII admin chart/KPI helpers in `unstable_cache` + `<Suspense>` streaming (retaining uncached `requireAdmin()` & sensitive operational queues).
   - `PERF-11`: Add Redis namespace epoch versioning (`INCR`) + singleflight + bounded LRU (or short L1 TTL) in `api-cache.ts`; clean up dead `invalidateCache("dashboard:")` calls; short-cache currency lookup inside `discover`.
   - `PERF-15` (Admin part): Wrap `settings/actions.ts` upserts in `db.$transaction`.
4. **Batch 4 — Student Proxy Gate (`PERF-14` Part B) & Classroom Route Isolation (`PERF-03` Part B):**
   - Implement & thoroughly test `student-web/src/proxy.ts` page auth matcher (cached `importSPKI`, strict exclusion of public/auth/static/webhook paths, safe `silent-refresh` loop guards, updated `proxy.test.ts`).
   - Once gated, relocate `student-web`'s `/live/[sessionId]` (and optionally static `/faq`, `/terms`, `/privacy`) outside `(authenticated)/layout.tsx`, and split `PortalProvider`'s `MotionConfig` import cleanly so `student-web` reduces bundle size without losing reduced-motion support.
5. **Batch 5 — Data-Backed DB & Pagination Rollout (Post Runtime Verification):**
   - After confirming `db:backfill-coins` in prod: switch `v1/me` & `students/dashboard` to `getCoinBalance()`, add admin table pagination UI + `take`/`cursor` (`PERF-06`) keeping `/api/v1/classes` contract backward-compatible.
   - After `EXPLAIN (ANALYZE, BUFFERS)`: deploy approved `PERF-17` indexes via `CREATE INDEX CONCURRENTLY`.
   - After PgBouncer & webhook tests: tune `connection_limit` if metrics justify (`PERF-01`) and batch `webhook.ts` participant closure (`PERF-15`).
   - After traffic audit: retire legacy `teacher-web` `/student/*` and `/admin/dashboard` + `axios` (`PERF-18`).

---

## 8. Regression & Security Concerns

| Area | Specific Risk to Guard Against | Mandatory Safeguard |
|---|---|---|
| **Auth / RBAC Bypass (`PERF-07`, `PERF-14`)** | Caching RSC payload or `unstable_cache` across admin/non-admin roles; wrong route exclusions in `student-web/src/proxy.ts` breaking `/api/webhooks/*` or exposing private routes. | Always execute `requireAdmin()` / `requireAuth()` *outside* `unstable_cache`. Never cache user-scoped operational tables across roles. Exhaustively test `proxy.ts` against public, protected, `/api/v1/*` CORS, `/api/webhooks/*`, and `silent-refresh`. |
| **Redirect Loops (`PERF-14`)** | `proxy.ts` redirecting `/api/auth/silent-refresh` or `/login`, or looping on DB `503` when `lm_student_refresh_token` remains set. | Explicitly bypass `/login`, `/register`, `/api/auth/*`, `/_next/*`, `/brand/*`; enforce relative same-origin `next` paths; redirect `503` refresh failures to an error state/login rather than back to protected path. |
| **Cold-Load Auth Waterfall & Test Breakage (`PERF-04`)** | Blocking `{children}` on `isLoading` breaks `AppShell.parallel-auth.test.tsx` and slows authenticated page loads. | Keep children unmounted-guard-free while `isLoading === true`; fix only synchronous `setResourceFetch` registration. |
| **Financial & Ledger Integrity (`PERF-02`, `PERF-06`, `PERF-15`)** | 100× coin-vs-paise discrepancy in `commissionEarned`; `CoinAccount` reading `0` for un-backfilled users; Prisma `updateMany` breaking LiveKit per-row duration/reason settlement math. | Reconcile coin-vs-paise accounting before changing `commissionEarned`; verify production `db:backfill-coins` parity before switching balance reads; keep `webhook.ts` `durationSeconds` math exact and telemetry (`recordDailyUsage`) non-fatal outside settlement transaction. |
| **Cross-Tenant Cache Leaks (`PERF-11`)** | Singleflight or `withCache` returning one student's `preferredCurrency` prices or `/api/auth/me` user payload to another user; stale serverless `memoryCache` surviving `invalidateCache`. | Keep `userId` / `currency` / role strictly inside `withCache` keys; use awaited Redis version epochs for cross-instance invalidation; ensure logout always triggers `setCacheOwner(null)` + `clearCache()`. |
| **Mobile Contract Breakage (`PERF-06`)** | Changing `/api/v1/classes` payload breaks `BookingListResponseSchema` parsing on `student-mobile`. | Preserve `{ bookings, total }` contract and make cursor/limit extensions strictly optional and additive. |
| **Production DB Outages (`PERF-01`, `PERF-17`)** | Connection exhaustion from higher `connection_limit`; write-blocking table locks from non-concurrent index creation. | Validate PgBouncer headroom before raising `connection_limit`; run `CREATE INDEX CONCURRENTLY` outside Prisma's transactional migration lock on high-traffic tables. |
