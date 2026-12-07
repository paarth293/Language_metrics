# EXECUTIVE SUMMARY — PRODUCTION PERFORMANCE AUDIT

**Application:** Language Metrics (`c:\Users\PRIYANSHU\Language_metrics`)  
**Audited Reports:** [AUDIT_STAGE_1_ARCHITECTURE.md](file:///c:/Users/PRIYANSHU/Language_metrics/AUDIT_STAGE_1_ARCHITECTURE.md) · [AUDIT_STAGE_2_PERFORMANCE.md](file:///c:/Users/PRIYANSHU/Language_metrics/AUDIT_STAGE_2_PERFORMANCE.md) · [FINAL_PRODUCTION_PERFORMANCE_AUDIT.md](file:///c:/Users/PRIYANSHU/Language_metrics/FINAL_PRODUCTION_PERFORMANCE_AUDIT.md)

---

## Application Condition at a Glance

Contrary to initial brief assumptions of a React + Vite SPA + Express backend, Language Metrics is an **npm-workspaces monorepo** consisting of **three Next.js 16 (`App Router`, React 19) web applications** (`student-web`, `teacher-web`, `admin-panel`), **one Expo/React Native app** (`student-mobile`), and **eleven shared packages**, backed by **Next.js Route Handlers/Server Actions, Prisma ORM, PostgreSQL (Supabase/PgBouncer), Redis, LiveKit WebRTC, and Cashfree**.

The codebase already includes partial optimizations in isolated paths (an in-memory SWR client store `@repo/ui/resource-cache`, `useStickyState`, deduplicated unread badge state in `student-web`, and single-CTE SQL in `TeacherService.getDashboardData`). Nevertheless, **compound bottlenecks across database connection handling, frontend module bundling, React effect sequencing, uncached Admin SSR routes, and unbounded queries** directly explain why initial loads, refreshes, navigation, revisits, and long-running usage feel sluggish.

---

## Top 5 Verified Root Causes

1. **Database Connection Serialization (`PERF-01`)** — [packages/database/src/index.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/database/src/index.ts#L11-L50) forces `connection_limit=1` in production and disables `globalThis.prismaGlobal` reuse in `NODE_ENV === "production"`, serializing every concurrent `Promise.all` batch behind a single connection.
2. **Sequential & Duplicate Admin Analytics Queries (`PERF-02`, `PERF-07`)** — [analytics/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/analytics/page.tsx#L42-L73) runs **10 sequential Prisma queries**; [analytics.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/lib/analytics.ts#L27-L45) executes a duplicate `db.payment.aggregate`; all 28 Admin `(dashboard)/*` routes use `force-dynamic` with zero client cache, re-running `requireAdmin()` and full DB queries on every navigation and revisit.
3. **Oversized Client JS Bundles via Barrel Coupling (`PERF-03`)** — Measured from `.next/diagnostics/route-bundle-stats.json`, eager imports of `@repo/student-portal` inside persistent `TopBar.tsx` force `276.8 KB` `zod` + `~215 KB` `framer-motion` onto every `/teacher/*` route (`1,192–1,215 KB` First-Load JS) and `1,152.7 KB` onto every authenticated `student-web` page (`1,799.7 KB` on `student-web` `/live/[sessionId]`).
4. **Cold-Load Effect Race & Unoptimized Brand Assets (`PERF-04`, `PERF-05`)** — `AppShell` renders `{children}` while `isLoading === true`, causing child `useJsonResource` effects to fire *before* `AuthProvider`'s `useEffect` registers `setResourceFetch(fetchWithRefresh)`. Simultaneously, `images.unoptimized: true` serves a `1,152.7 KB` PNG (`logo-full.png`) inside `32×32 px` sidebar headers (`2.6 MB` total unoptimized brand assets).
5. **Unbounded Queries Scaling Linearly With Usage (`PERF-06`)** — `/api/v1/me` loads all `CoinTransaction` rows into JS memory to sum balances instead of reading `CoinAccount`; `/api/students/dashboard`, `/api/students/classes`, `/api/teachers/schedule` (non-range), `/api/teachers/wallet`, `TeacherService.getStudents`, and Admin `/classes`, `/invoices`, `/payouts` fetch unpaginated histories.

---

## Immediate Actions vs. Architectural Work

- **Immediate Low-Risk Fixes (Phase 1–2)**: Consolidate `analytics/page.tsx` queries & fix `commissionEarned` aggregate; compress brand assets (`logo-full.png`, `hero-globe.jpg`, `mission-banner.png`); split `@repo/student-portal` subpaths + dynamically load overlays; initialize `setResourceFetch` synchronously & gate `{children}` in `AppShell`; use `useMotionValue` in `Hero.tsx`; isolate `useNow(15_000)` into leaf Join buttons; cache `importSPKI` in `teacher-web/src/proxy.ts`.
- **Structural Changes (Phase 3–5)**: Tune `packages/database` production pooling/singleton safely with PgBouncer; add singleflight coalescing & versioned Redis invalidation to `withCache`; introduce `unstable_cache` + `revalidateTag` across Admin analytics/trends; enforce pagination & `CoinAccount` reads across backend routes + safe `CONCURRENTLY` DB indexes after staging `EXPLAIN ANALYZE`; retire duplicated legacy `teacher-web/student/*` and `/admin/dashboard` routes.

---

## Unresolved Runtime Gaps (`UNKNOWN`)

Live runtime metrics—**LCP, INP, TBT, API P95 latency, PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)` timings, Redis hit ratios, and Supabase PgBouncer queue wait times**—could not be measured in this offline static audit and are explicitly marked **`UNKNOWN`**. Capturing a staging baseline via Lighthouse/Playwright + Prisma/DB profiling is the mandatory first step before Phase 1 execution.
