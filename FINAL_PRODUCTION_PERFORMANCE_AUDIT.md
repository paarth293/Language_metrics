# FINAL CONSOLIDATED PRODUCTION PERFORMANCE AUDIT

**Repository:** `c:\Users\PRIYANSHU\Language_metrics` (`language-learning-platform`)  
**Consolidates:** [AUDIT_STAGE_1_ARCHITECTURE.md](file:///c:/Users/PRIYANSHU/Language_metrics/AUDIT_STAGE_1_ARCHITECTURE.md) & [AUDIT_STAGE_2_PERFORMANCE.md](file:///c:/Users/PRIYANSHU/Language_metrics/AUDIT_STAGE_2_PERFORMANCE.md)  
**Companion Deliverables:** [EXECUTIVE_SUMMARY.md](file:///c:/Users/PRIYANSHU/Language_metrics/EXECUTIVE_SUMMARY.md) · [OPTIMIZATION_ROADMAP.md](file:///c:/Users/PRIYANSHU/Language_metrics/OPTIMIZATION_ROADMAP.md) · [PERFORMANCE_ISSUE_INVENTORY.csv](file:///c:/Users/PRIYANSHU/Language_metrics/PERFORMANCE_ISSUE_INVENTORY.csv)

---

## 1. Executive Summary

### 1.1 Overall Application Architecture
Although the initial audit brief anticipated a React + Vite SPA paired with a standalone Node.js/Express API, codebase discovery confirms an **npm-workspaces monorepo** (`package.json`) containing **four applications** and **eleven shared workspace packages**:
- **`apps/student-web`** (`next ^16.4.6`, `react 19.2.3`, port `3002`): Primary web Student Portal under `(authenticated)/*` delegating core screens to `@repo/student-portal`, mobile REST API (`/api/v1/*`), LiveKit/Cashfree webhooks, and active reconciliation cron routes (`/api/cron/reconcile-{payments,sessions}`).
- **`apps/teacher-web`** (`next ^16.4.6`, `react 19.2.3`, port `3000`): Public marketing site (`(public)/*`), unified auth/OTP/Google OAuth (`/login*`, `/register*`, `/api/auth/*`), Teacher Portal (`/teacher/*`), live classroom (`/live/[sessionId]`), **legacy Student compatibility portal** (`/student/*`), and **legacy Admin queue** (`/admin/dashboard`, `/api/admin/teachers*`). (`/api/cron/*` returns `410 Gone`.)
- **`apps/admin-panel`** (`next ^16.4.6`, `react 19.2.3`, port `3001`/`3003`): Standalone 24-permission RBAC dashboard (`(dashboard)/*` `force-dynamic` Server Components + Server Actions + 18 REST routes), TOTP 2FA, Coin Adjustments, GST Invoice/Refund operations, and LiveKit Live Ops (`/live`).
- **`apps/student-mobile`** (`expo ~57.0.26`, `react-native 0.86.3`): Mobile companion using `@repo/api-contracts` against `student-web` `/api/v1/*` + native LiveKit WebRTC (`@livekit/react-native`).
- **Backend & Data Layer**: Next.js Route Handlers and Server Actions backed by **Prisma `^5.22.0`** over **PostgreSQL (Supabase/PgBouncer)**, **Redis (`ioredis ^6.0.0`)**, **LiveKit**, **Cashfree**, **S3/Supabase Storage**, and **Zoho SMTP / Resend**. No Express server or Vite frontend exists (`vite` appears only for Vitest testing).

### 1.2 Current Technical & Performance Condition
The application shows clear evidence of **prior tactical optimizations** in isolated hot paths (`@repo/ui/resource-cache` SWR store, `@repo/ui/useStickyState`, `apps/student-web/src/lib/unread-notifications.ts` in-flight deduplication, `TeacherService.getDashboardData` single-CTE SQL statement, and `fetchLastMessages` `DISTINCT ON` SQL). However, **structural performance bottlenecks remain across every layer**:
- **Database & Connection Topology**: `packages/database/src/index.ts` forces `connection_limit=1` in production and skips `globalThis.prismaGlobal` singleton reuse in `NODE_ENV === "production"`, serializing `Promise.all` queries over 1 DB connection per serverless isolate. Unbatched sequential waterfalls (`admin-panel` `/analytics`), duplicate aggregates (`analytics.ts`), and unbounded `findMany` + wide `include` queries cause latency to worsen linearly as user bookings and ledger rows grow.
- **Frontend Bundling & Lifecycle Races**: Barrel exports from `@repo/student-portal/src/index.ts` imported eagerly inside `TopBar.tsx` force `490+ KB` of `zod` + `framer-motion` onto every Teacher route (`1,192–1,215 KB` First-Load JS) and `1,152.7 KB` onto every Student route (`1,799.7 KB` on `student-web` `/live/[sessionId]`). Unoptimized PNG/JPG brand assets (`2.6 MB` across 3 files, including a `1,152.7 KB` PNG inside `32×32 px` sidebar headers) compete with initial JS hydration. On cold load, `AppShell` mounts `{children}` before auth resolves, triggering child `useJsonResource` effects before `AuthProvider` even registers `fetchWithRefresh`.
- **Panel Split**: Problems are **both shared and panel-specific**:
  - **Shared**: Database pooling (`connection_limit=1`), uncached `withCache` stampede/missing invalidation, unoptimized `public/brand/*` assets, `@repo/student-portal` barrel coupling, and `AppShell`/`useNow(15_000)` root re-renders affect Student and Teacher identically.
  - **Admin-specific**: Every `(dashboard)/*` route is `force-dynamic` with zero client SWR cache, repeating `requireAdmin()` + uncached multi-query PostgreSQL workloads on every `<Link>` navigation.
  - **Teacher-specific**: Legacy duplication (`/student/*`, `/admin/dashboard`, `axios`, unused `recharts ^3.10.1`), `Hero.tsx` `onMouseMove` re-render storm, and uncached `importSPKI` inside `apps/teacher-web/src/proxy.ts`.

---

## 2. Panel-Wise Performance Analysis

### 2.1 Student Panel (`apps/student-web` + `packages/student-portal` + `apps/teacher-web/src/app/student/*`)
- **Slow-Loading Pages & Measured Bundles**:
  - Measured via `.next/diagnostics/route-bundle-stats.json`: every authenticated route (`/dashboard`, `/discover`, `/classes`, `/wallet`, `/chat`, and even static `/faq`, `/privacy`, `/terms`) carries **`1,152.7 KB`** First-Load uncompressed JS (`14` chunks); `/live/[sessionId]` hits **`1,799.7 KB`** (`14` chunks) because it renders inside `(authenticated)/layout.tsx` on top of `livekit-client` (`647.3 KB`).
  - Every initial page load renders `brand/logo-full.png` (`1,152.7 KB`) at `32×32 px` with `images.unoptimized: true`.
- **Unnecessary Rendering & Lifecycle**:
  - [Dashboard.tsx:79](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Dashboard.tsx#L79) and [Classes.tsx:63-94](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Classes.tsx#L63-L94) invoke `useNow(15_000)` at the page root, triggering full-tree re-renders and recomputing booking sorting/grouping every 15s.
  - [AuthProvider](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/auth-client.tsx#L174) passes an unmemoized inline `value` object on every state update.
  - [AppShell.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/AppShell.tsx#L53-L99) does not block `{children}` while `isLoading === true`, mounting `DashboardScreen`/`ClassesScreen`/`WalletScreen` before `/api/auth/me` finishes and before parent `AuthProvider`'s `useEffect` registers `setResourceFetch(fetchWithRefresh)`.
  - [Chat.tsx:57,103,136](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Chat.tsx#L57) initializes `messages` to `[]` instead of reading `getEntry`, flashing a loading state on revisit, and uses raw `fetch` (breaking >15m chat sessions on token expiry).
- **Duplicate / Wasted API Requests**:
  - Cold loads fire page APIs in parallel with `/api/auth/me` using plain `fetch` (`customResourceFetch === null`) — producing `401` errors after >15m token expiry or wasted DB calls when unauthenticated before redirect.
  - `TopBar` fires `/api/students/notifications/unread-count` after `userId` resolves (and on `focus` >15s) via `unread-notifications.ts` raw `fetch`, separate from `useJsonResource`. *(Note: `Sidebar` and `TopBar` no longer duplicate this request because `Sidebar` reads `useSharedUnreadCount`.)*
- **Navigation Issues**:
  - Client `<Link>` navigation inside `(authenticated)/*` keeps `AppShell` and `@repo/ui/resource-cache` alive, **but** [student-web/src/proxy.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/proxy.ts#L131-L133) only matches `/api/:path*`, so unauthenticated direct page hits download full HTML + `1,152.7 KB` JS + call `/api/auth/me` before client `useEffect` redirects to `/login`.
- **Caching Problems**:
  - `GET /api/students/discover` calls `db.studentProfile.findUnique` (`preferredCurrency`) **before** checking Redis/memory `withCache`, lacks in-flight singleflight coalescing, leaves per-instance `memoryCache` stale after `invalidateCache()` on multi-instance deployments, and uses an unawaited `redis.scanStream` (`apps/student-web/src/lib/api-cache.ts`).
  - `GET /api/students/dashboard` and `GET /api/students/classes` have zero server cache.
- **Database Bottlenecks**:
  - [students/dashboard/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/dashboard/route.ts#L29-L61): fetches **all** `Booking` + `ClassSession` + `Review` rows unbounded and aggregates `coinTransaction` instead of reading `CoinAccount`.
  - [students/classes/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/classes/route.ts#L56-L82), [v1/classes/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/v1/classes/route.ts#L50), [students/recordings/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/recordings/route.ts#L15), and [students/complaints/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/complaints/route.ts#L28): unpaginated `findMany`.
  - [v1/me/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/v1/me/route.ts#L38-L48): fetches **every** `CoinTransaction` row to sum balance in JS instead of reading `CoinAccount`.

### 2.2 Teacher Panel (`apps/teacher-web`)
- **Slow-Loading Pages & Measured Bundles**:
  - `/teacher/schedule`: **`1,215.1 KB`** First-Load JS (`19` chunks); `/teacher/dashboard`: **`1,192.3 KB`** (`18` chunks); `/`: **`749.9 KB`** (`15` chunks); `/student/live/[sessionId]`: **`1,780.4 KB`**.
  - [teacher-web/TopBar.tsx:9](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/TopBar.tsx#L9) imports `{ NotificationsPanel } from "@repo/student-portal"`, dragging **`276.8 KB` (`zod`) + `~215 KB` (`framer-motion`) + student portal screens** into every `/teacher/*` route even though teachers never render `NotificationsPanel`.
  - All 13 marketing sections on `/` (`features/home/components/*`) are eager `"use client"` `framer-motion` components alongside unoptimized `hero-globe.jpg` (`712.0 KB`) and `mission-banner.png` (`741.1 KB`).
- **Unnecessary Rendering & Lifecycle**:
  - [Hero.tsx:15-23](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/features/home/components/Hero.tsx#L15-L23) stores `onMouseMove` pointer coordinates in `useState`, forcing full-hero React re-renders across 22 animated greetings on every mouse movement.
  - [teacher/dashboard/page.tsx:112](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/teacher/dashboard/page.tsx#L112), [teacher/schedule/page.tsx:64](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/teacher/schedule/page.tsx#L64), and [teacher/sessions/page.tsx:52](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/teacher/sessions/page.tsx#L52) subscribe to `useNow(15_000)` at page roots.
  - Same `AppShell` unblocked `{children}` + child-before-parent `setResourceFetch` cold-load race as `student-web`, plus raw `fetch` in [teacher/chat/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/teacher/chat/page.tsx#L103,L135).
- **Duplicate API Requests**:
  - [CommandPalette.tsx:72](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/CommandPalette.tsx#L72) calls raw `fetch("/api/teachers/students")` into local state instead of sharing `useJsonResource("/api/teachers/students")` with `teacher/students/page.tsx`.
- **Navigation Issues**:
  - [teacher-web/src/proxy.ts:46-54](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/proxy.ts#L46-L54) parses PEM strings and runs `importSPKI(JWT_PUBLIC_KEY)` from scratch on **every** protected request/navigation without caching the imported `CryptoKey`.
  - Moving between `/teacher/*` and `/live/[sessionId]` or `/session/[bookingId]` exits `teacher/layout.tsx`, unmounting `AppShell` and `TopBar`.
- **Caching & Database Bottlenecks**:
  - While `TeacherService.getDashboardData` and range-mode `/api/teachers/schedule` already consolidate into single CTE SQL queries, non-range [teachers/schedule/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/api/teachers/schedule/route.ts#L94-L101), [teachers/wallet/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/api/teachers/wallet/route.ts#L17-L20), and [TeacherService.getStudents](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/features/teacher/services/teacher-service.ts#L231-L239) perform unpaginated `findMany` + nested includes. `TeacherService.getEarnings` awaits `weekEarnings` sequentially after `Promise.all`.

### 2.3 Admin Panel (`apps/admin-panel` + legacy `teacher-web/src/app/admin/dashboard`)
- **Slow-Loading Pages & Unnecessary Rendering**:
  - JS weight is lighter than Student/Teacher (`508–524 KB` across subpages, `629.3 KB` on `/` due to `121.3 KB` `framer-motion` in `PlatformPulseChart`), and [sidebar.tsx:33-42](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/components/layout/sidebar.tsx#L33-L42) marks the `1,152.7 KB` PNG logo as `priority`.
  - Unpaginated tables ([classes/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/classes/page.tsx), [invoices/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/invoices/page.tsx), [payouts/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/payouts/page.tsx)) bloat SSR HTML and DOM nodes linearly as data grows.
- **Navigation, Duplicate Queries & Caching Problems**:
  - **Every** `<Link>` navigation under `(dashboard)/*` executes `force-dynamic` RSC rendering (`DashboardLayout` `await requireAdmin()` + full page DB queries) with **zero client cache**, making both forward navigation and revisiting already-visited pages slow.
  - `getDashboardStats()` ([analytics.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/lib/analytics.ts#L7-L63)) caches for 60s via `unstable_cache`, but `revalidateTag("dashboard-stats")` is never called anywhere, and lines 27–28 run **two identical** `db.payment.aggregate` queries (reporting gross revenue as `commissionEarned`), followed by a sequential `review.aggregate`, while `DashboardPage` also fires uncached `getRevenueTrend()`, `getLatestPendingTeachers()`, and `checkDatabaseHealth()`.
- **Database Bottlenecks**:
  - [analytics/page.tsx:42-73](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/analytics/page.tsx#L42-L73) runs **10 sequential `await db.*` queries** (10 remote DB RTTs).
  - [classes/page.tsx:20-28](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/classes/page.tsx#L20-L28) loads **all** bookings with unprojected `include: { student: true, teacher: true, sessions: true }`.
  - [settings/actions.ts:20-26](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/settings/actions.ts#L20-L26) runs `db.platformSetting.upsert` in a sequential `for` loop.
  - [students/page.tsx:26,41](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/students/page.tsx#L26) & [teachers/page.tsx:41](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/teachers/page.tsx#L41) execute `ILIKE '%q%'` without trigram indexes.

### 2.4 Shared Infrastructure Analysis
- **Sidebar & Header**: `student-web` & `teacher-web` `Sidebar` cleanly avoid duplicate unread-count fetches; however, eager `TopBar` imports of `NotificationsPanel` (from `@repo/student-portal`) and `CommandPalette` inflate layout bundles everywhere.
- **Authentication**: Cookie names are isolated (`lm_teacher_*`, `lm_student_*`, `lm_admin_*`), though `teacher-web` and `student-web` share RSA keys and `issuer: "lm-auth"` / `audience: "lm-teacher-web"`. Admin security intentionally verifies `AdminUser` in PostgreSQL per request (`requireAdmin`, `requireApiAdmin`).
- **Global State & API Services**: `AuthProvider` (`auth-client.tsx`) + module-level `@repo/ui/resource-cache` (`MAX_ENTRIES = 200`) vs duplicated `apps/*/src/lib/*` helpers (`fetch-with-refresh.ts`, `api-cache.ts`, `rate-limit.ts`, `storage.ts`, `tokens.ts`).
- **Notifications & Real-Time ("WebSockets")**: **No custom WebSocket (`ws`/`socket.io`) server exists**. Live classrooms use **LiveKit WebRTC + DataChannels** (`@repo/classroom`); all other live UI features use **HTTP polling**: notifications (`60s`), chat (`30s` threads, `10s->30s` messages), admin Live Ops (`15s` calling LiveKit REST API), live class billing meter (`20s`–`30s`).
- **Shared Database Access**: `packages/database/src/index.ts` restricts production to `connection_limit=1` without `globalThis` caching, turning concurrent `Promise.all` batches into serial queues.

---

## 3. Root Cause Analysis (Answering the 9 Reported Symptoms)

1. **Why is initial application loading slow?**
   - **Frontend JS + Image Weight**: Cold visits download `750 KB–1,215 KB` (landing / portal) to `1,800 KB` (classroom) uncompressed JS due to barrel imports in [TopBar.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/TopBar.tsx#L9) -> [@repo/student-portal/src/index.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/index.ts), eager `framer-motion`/`zod` chunks, plus a `1,152.7 KB` unoptimized logo PNG (`images.unoptimized: true`).
   - **Backend/DB**: First API hits run against `connection_limit=1` ([packages/database/src/index.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/database/src/index.ts#L11-L50)) with uncached multi-query / sequential handlers (`admin/page.tsx`, `analytics/page.tsx`, `students/dashboard/route.ts`).
2. **Why is page refresh slow?**
   - Full browser reloads wipe `@repo/ui/resource-cache` (in-memory `Map`) and repeat the cold-load sequence: full JS re-hydration, `AuthProvider` `/api/auth/me`, unblocked child mounts firing APIs before `setResourceFetch(fetchWithRefresh)` ([auth-client.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/auth-client.tsx#L61-L95), [AppShell.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/AppShell.tsx#L53-L99)), and `teacher-web` `proxy.ts` re-parsing SPKI keys (`importSPKI`). On `admin-panel`, full refresh re-executes `requireAdmin()` + all uncached `force-dynamic` queries.
3. **Why is navigation between sections slow?**
   - **Admin Panel**: Every `<Link>` click triggers a Next.js `force-dynamic` RSC server round-trip executing `DashboardLayout` `requireAdmin()` + uncached DB queries (e.g., 10 sequential DB queries on [analytics/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/analytics/page.tsx#L42-L73)).
   - **Teacher / Student Panels**: Layout persists, **but** pages missing prior cache entries hit unpaginated/un-cached endpoints over `connection_limit=1`, while `teacher-web` `proxy.ts` re-runs `importSPKI` on RSC requests and navigating across `/teacher/*` <-> `/live/[sessionId]` unmounts `AppShell`.
4. **Why is returning to an already visited section slow?**
   - **Admin Panel**: Zero client SWR cache + `force-dynamic` forces a complete PostgreSQL re-fetch on **every** revisit.
   - **Student / Teacher Panels**: Revisited views with `useJsonResource` paint cached data immediately *within `30s`* (`10s` for wallet), **except**: (a) past `30s`, background revalidation still hits heavy unpaginated/uncached backend queries (`students/dashboard`, `students/classes`, `teachers/schedule` non-range); (b) [Chat.tsx:57](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Chat.tsx#L57) initializes `messages` to `[]` and forces a `fetchMessages` effect cycle even when cached in `resource-cache`; (c) Admin `/`, `/analytics`, `/classes`, `/invoices` never cache on client.
5. **Why are the same sidebar APIs being called repeatedly?**
   - *Verified Distinction*: `Sidebar` and `TopBar` in `student-web` **do not** fire duplicate unread-count requests anymore (`Sidebar` uses `useSharedUnreadCount`). **However**, repeated layout/sidebar requests *still* occur because: (a) `TopBar` re-checks `/api/students/notifications/unread-count` on mount and every tab `focus` >15s using raw `fetch` outside `useJsonResource`; (b) `CommandPalette` in `teacher-web` `TopBar` ([CommandPalette.tsx:72](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/CommandPalette.tsx#L72)) fetches `/api/teachers/students` into local state rather than sharing `useJsonResource`; (c) `teacher-web` unmounts `AppShell`/`TopBar` when navigating outside `/teacher/*` to `/live/*` and back; (d) `admin-panel` `(dashboard)/layout.tsx` re-executes `requireAdmin()` server-side on **every** route change.
6. **Why is previously fetched data being requested again?**
   - Full-page refreshes clear in-memory `resource-cache`; `admin-panel` lacks any client cache and sets `force-dynamic` on every route; [withCache](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/api-cache.ts) is only wired to `/api/auth/me` and `/api/students/discover` (missing `/students/dashboard`, `/students/classes`, `/teachers/schedule`, `admin` routes); `discover` still hits `db.studentProfile.findUnique` before checking cache; `CommandPalette` ignores `resource-cache`.
7. **Why does the application feel progressively slower?**
   - **Verified linear growth (`O(N)`) queries**: [v1/me/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/v1/me/route.ts#L38-L48) (scans all `CoinTransaction`s), [students/dashboard](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/dashboard/route.ts#L29-L61), [students/classes](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/classes/route.ts#L56-L82), [teachers/schedule](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/api/teachers/schedule/route.ts#L94-L101), [teachers/wallet](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/api/teachers/wallet/route.ts#L17-L20), [TeacherService.getStudents](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/features/teacher/services/teacher-service.ts#L231-L239), and admin tables ([classes](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/classes/page.tsx), [invoices](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/invoices/page.tsx), [payouts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/payouts/page.tsx)) load full unpaginated histories; missing composite & trigram indexes compound scans as tables grow; server `api-cache.ts` `memoryCache` grows unbounded between 5m sweeps.
8. **Are frontend rendering and backend response times both contributing?**
   - **Yes — both are directly confirmed**: Frontend contributes `1.15–1.80 MB` JS chunks, `2.6 MB` unoptimized brand images, `onMouseMove` Hero re-renders, 15s whole-page `useNow()` ticks, and cold-load `AppShell`/`AuthProvider` effect races. Backend/DB contributes `connection_limit=1` query queuing, sequential waterfalls (`analytics/page.tsx`), unpaginated DB scans, duplicate payment aggregates (`analytics.ts`), and `force-dynamic` Admin queries.
9. **Are there architectural problems that will become worse as the application grows?**
   - **Yes**: (a) `connection_limit=1` + sequential queries under rising concurrency/table size; (b) unbounded ledger/booking/invoice queries (`O(N)` memory & serialization); (c) missing composite/trigram DB indexes on hot filters/sorts; (d) cross-instance stale `memoryCache` in `api-cache.ts` as horizontal scaling increases; (e) duplicated `teacher-web` vs `student-web` codebases amplifying drift (`reschedule`, `axios`, `api-cache`, UI layouts).

---

## 4. Prioritized Bug and Performance Inventory

*(Full extended columns including recommendations, dependencies, and regression risks are exported in [PERFORMANCE_ISSUE_INVENTORY.csv](file:///c:/Users/PRIYANSHU/Language_metrics/PERFORMANCE_ISSUE_INVENTORY.csv).)*

| ID | Issue | Panel | Layer | Severity | Confidence |
|---|---|---|---|---|---|
| **PERF-01** | Production `connection_limit=1` & bypassed `globalThis.prismaGlobal` singleton serialize concurrent Prisma queries | Shared (All) | Database / Infra | Critical | Confirmed |
| **PERF-02** | Admin `/analytics` runs 10 sequential DB queries; `getDashboardStats` runs duplicate `db.payment.aggregate` + sequential `review.aggregate` | Admin | Backend / Database | Critical | Confirmed |
| **PERF-03** | Eager `@repo/student-portal` barrel import in `TopBar` forces `zod` (`276.8 KB`) & `framer-motion` onto `/teacher/*` & static pages; `/live/[sessionId]` inside `(authenticated)` loads `1,799.7 KB` JS | Student & Teacher | Frontend Bundle | Critical | Confirmed |
| **PERF-04** | `AppShell` renders `{children}` while `isLoading=true`; child `useJsonResource` effects run before `AuthProvider` registers `fetchWithRefresh` | Student & Teacher | Frontend Lifecycle | High | Confirmed |
| **PERF-05** | `images.unoptimized: true` serves `1,152.7 KB` `logo-full.png` (`32×32 px` sidebar) + `1.45 MB` landing assets (`2.6 MB` total) | Shared (All) | Frontend Assets | High | Confirmed |
| **PERF-06** | Unbounded `findMany` + wide `include` on student/teacher/admin endpoints & JS ledger scan in `/api/v1/me` (`O(N)` growth) | Student, Teacher, Admin | Backend / Database | High | Confirmed |
| **PERF-07** | All 28 Admin `(dashboard)/*` routes use `force-dynamic` with zero client/RSC sub-query caching, re-running `requireAdmin()` + full SQL on every navigation/revisit | Admin | Routing / Caching | High | Confirmed |
| **PERF-08** | `Hero.tsx` `onMouseMove` triggers full-hero React state re-renders over 22 floating elements on every pointer pixel move | Teacher (Public) | Frontend Rendering | High | Confirmed |
| **PERF-09** | `useNow(15_000)` at page roots forces full-tree re-renders & `useMemo` re-sorting every 15s (`Dashboard`, `Classes`, `Schedule`, `Sessions`) | Student & Teacher | Frontend Rendering | Medium | Confirmed |
| **PERF-10** | `teacher-web/src/proxy.ts` re-parses & runs `importSPKI(JWT_PUBLIC_KEY)` on every protected request without caching `CryptoKey` | Teacher | Backend / Edge | Medium | Confirmed |
| **PERF-11** | `withCache` lacks singleflight coalescing; `discover` queries DB before `withCache`; `invalidateCache` doesn't await Redis & leaves other instances' unbounded `memoryCache` stale | Student & Teacher | API / Caching | Medium | Confirmed |
| **PERF-12** | `ChatScreen` & `ChatPage` initialize `messages` to `[]` (flash on revisit) and use raw `fetch` instead of `fetchWithRefresh` (>15m sessions break) | Student & Teacher | Frontend Lifecycle / API | Medium | Confirmed |
| **PERF-13** | `CommandPalette` fetches `/api/teachers/students` with raw `fetch` into local state, bypassing `useJsonResource` cache | Teacher | Frontend API / Cache | Medium | Confirmed |
| **PERF-14** | `student-web/src/proxy.ts` excludes page routes (delaying unauth redirect until after hydration) & `AuthContext.Provider` value is unmemoized | Student & Teacher | Routing / Rendering | Medium | Confirmed |
| **PERF-15** | Sequential `for`-loop DB `update` / `upsert` writes in `onRoomFinished` webhook & `updatePlatformSettings` action | Shared / Admin | Backend / Database | Medium | Confirmed |
| **PERF-16** | `student-web` `TopBar` `unread-count` uses raw `fetch` (`unread-notifications.ts`); `unstable_cache` tag `"dashboard-stats"` has 0 `revalidateTag` callers | Student & Admin | API / Caching | Medium | Confirmed |
| **PERF-17** | Missing composite B-tree & `pg_trgm` GIN indexes for `/discover`, `Booking(studentId/teacherId, createdAt)`, `Payment(createdAt)`, `Invoice(createdAt)`, & `ILIKE` search | Student, Teacher, Admin | Database | Medium | Strongly suspected |
| **PERF-18** | Unused `recharts ^3.10.1`, single-use `axios ^1.19.0`, legacy `teacher-web` `/student/*` & `/admin/dashboard` duplication, unbounded `useWhiteboard` `chunkBufferRef`, HTTP polling load | Shared (All) | Architecture / Memory | Low | Confirmed |

---

## 5. Architectural Risk Assessment

1. **Duplicated API & UI Architecture**: `apps/teacher-web` and `apps/student-web` duplicate `16` student pages, `/api/students/*` handlers, `components/layout/*`, `lib/{api-cache,auth,rate-limit,redis-session,storage,tokens}.ts`, and `features/student/services/student-service.ts`, plus legacy `/admin/dashboard` + `api.ts` (`axios`). Feature parity has already drifted (`reschedule={false}` on `teacher-web`; `teacher-web` `/api/admin/teachers/[id]` lacks `AdminAuditLog`).
2. **Poor Component Boundaries & Barrel Coupling**: Eager barrel exports (`packages/student-portal/src/index.ts`) inside persistent `TopBar` couple unrelated screens (`zod`, `framer-motion`) into every Teacher/Student bundle; `useNow()` lives at page roots rather than leaf Join buttons; `NotificationsPanel` & `CommandPalette` mount hidden trees unconditionally.
3. **Inefficient Data-Fetching & Lifecycle Ordering**: Client-first auth hydration without blocking `{children}` creates effect races (`customResourceFetch === null`) and wasted `401` fetches; `admin-panel` executes uncached `force-dynamic` SQL waterfalls per navigation.
4. **Inconsistent Multi-Layer Caching**: Three disconnected patterns coexist (`@repo/ui/resource-cache`, per-isolate `withCache` + Redis, `unstable_cache` without `revalidateTag` callers), causing cross-instance invalidation gaps and repeated fetches on return visits.
5. **Tightly Coupled Shared Cryptographic Claims**: `teacher-web` and `student-web` sign cookies with identical `ISSUER = "lm-auth"` and `AUDIENCE = "lm-teacher-web"`, separating roles only by cookie name.
6. **Unnecessary Dependencies & Asset Overhead**: `recharts ^3.10.1` (`0` imports), `axios ^1.19.0` (legacy admin only), mismatched workspace versions (`bcryptjs`, `@aws-sdk/client-s3`, `@supabase/supabase-js`, `@prisma/client`), and `images.unoptimized: true` (`2.6 MB` brand images).
7. **Scalability Ceiling Under Growth**: `connection_limit=1` combined with unpaginated `findMany` calls and `O(N)` JS aggregations ensures response times and memory usage degrade steadily as tables expand.

---

## 6. Optimization Roadmap (Phased Summary)

Detailed file-by-file changes, dependencies, risks, and verification criteria are in [OPTIMIZATION_ROADMAP.md](file:///c:/Users/PRIYANSHU/Language_metrics/OPTIMIZATION_ROADMAP.md):
- **Phase 1 — Critical Fixes**: `PERF-01` (Prisma singleton + PgBouncer pool tuning), `PERF-02` (`analytics/page.tsx` CTE consolidation + fix `commissionEarned` duplicate aggregate), `PERF-03` (split `@repo/student-portal` subpaths + lazy-load `NotificationsPanel`/`CommandPalette` + decouple `student-web` `/live/[sessionId]` layout), `PERF-05` (compress brand assets & enable Next image optimization), `PERF-04` (synchronous `setResourceFetch` + block `{children}` while `isLoading=true`).
- **Phase 2 — Frontend Optimization**: `PERF-08` (`useMotionValue` in `Hero.tsx`), `PERF-09` (push `useNow()` into leaf Join buttons), `PERF-12`/`PERF-13` (Chat initial cache + `CommandPalette` `useJsonResource`), `PERF-14` (`useMemo` `AuthProvider` value + edge page protection in `student-web/src/proxy.ts`), split landing `"use client"` animations below the fold.
- **Phase 3 — API & Backend Optimization**: `PERF-10` (cache SPKI `CryptoKey` in `teacher-web/src/proxy.ts`), `PERF-11` (`withCache` singleflight + versioned Redis invalidation + cache `preferredCurrency`), `PERF-07` (`unstable_cache` + `revalidateTag` on Admin trends/stats), `PERF-16` (`fetchWithRefresh` in `unread-notifications.ts` & Chat).
- **Phase 4 — Database Optimization**: `PERF-06` (`CoinAccount` in `v1/me` & `students/dashboard` + cursor/offset pagination on all student/teacher/admin lists), `PERF-15` (batch loop writes), `PERF-17` (staging `EXPLAIN ANALYZE` + `CONCURRENTLY` composite & `pg_trgm` indexes).
- **Phase 5 — Infrastructure & Scalability**: `PERF-18` & architectural cleanup (staging telemetry/Sentry profiling, remove `recharts` & legacy `axios` / `/student/*` deprecation plan, TTL cleanup on `chunkBufferRef`, bound server `memoryCache`, evaluate SSE/push if polling metrics warrant).

---

## 7. Testing and Regression Strategy

1. **Mandatory Pre-Optimization Baseline (Before Phase 1)**:
   - Measure **production (`next build && next start`)** Lighthouse/Playwright Web Vitals (`TTFB`, `FCP`, `LCP`, `INP`, `TBT`, transfer KB) and Network HAR request counts across Student (`/dashboard`, `/discover`, `/classes`, `/live/[id]`), Teacher (`/`, `/teacher/dashboard`, `/teacher/schedule`), and Admin (`/`, `/analytics`, `/classes`, `/teachers`) on cold load, hard refresh, `<Link>` navigation, and revisit.
   - Capture PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)` plans and Prisma query counts/ms in staging for every modified query.
2. **Workflow & Regression Suites After Each Phase**:
   - **CI & Automated Gates**: Run `npm run check:structure`, `npm run typecheck`, `npm test` (Vitest unit/contract suites), `npm run lint`, `npm run test:payments`, and `npm run test:e2e` (Playwright 5 viewports).
   - **Student Workflow**: Register/login, discover with multi-currency/budget/search filters, book (`DEMO`/`HOURLY`), cancel, reschedule (`student-web`), top up wallet & download invoice PDF, send/receive chat, unlock recording, join LiveKit room (`/live/[sessionId]`).
   - **Teacher Workflow**: Login, `schedule` week paging & `AvailabilityEditor` save (verify `invalidateResource`), `students` search + `CommandPalette` Cmd+K search, `chat`, `earnings`/invoices, join live classroom, confirm `AuthService`/`TeacherService` parity.
   - **Admin Workflow & RBAC Integrity**: Verify 2FA TOTP login, `requireAdmin()` & `requirePermission()` still block unauthorized roles/suspended admins (`401`/`403`) after caching changes; test teacher approval, student status change, payout update, Cashfree refund, invoice resend, Live Ops kick/end, and verify `revalidateTag` immediately invalidates modified KPIs.
   - **Duplicate Request & Refresh/Navigation Audits**: Record HAR traces asserting: `0` requests fired before auth hydration on cold load; `0` duplicate `/api/teachers/students` calls when opening Cmd+K; `<=1` `/unread-count` check per mount; cached views render without skeleton flash on back-navigation; >15m idle tabs transparently refresh tokens (`fetchWithRefresh`) in Chat and `NotificationsPanel`.
   - **Memory Leak & Timer Audits**: Chrome DevTools Heap Snapshot comparison across 20 repeated navigations (`Dashboard <-> Discover <-> Classes <-> Chat` and LiveKit join/leave cycles) verifying stable detached-DOM & listener counts; verify zero active background polls when `document.visibilityState === "hidden"`.
   - **Database Performance**: Compare staging query counts per request and `EXPLAIN ANALYZE` buffer/time deltas pre- and post-Phase 4.

---

## 8. Final Architect's Verdict

1. **Top Five Root Causes**:
   - `PERF-01`: `connection_limit=1` + disabled prod `PrismaClient` singleton serializing multi-query workloads.
   - `PERF-03` & `PERF-05`: Monolithic `@repo/student-portal` barrel imports in `TopBar` (`1.15–1.80 MB` JS) + `2.6 MB` unoptimized brand PNG/JPG images (`images.unoptimized: true`).
   - `PERF-02` & `PERF-07`: Sequential uncached `force-dynamic` Admin queries (`10` sequential RTTs in `/analytics`; `18` queries on `/`) with zero client cache on revisits.
   - `PERF-06`: Unbounded `findMany` queries + JS `CoinTransaction` sum in `/api/v1/me` and `students/dashboard`.
   - `PERF-04`: `AppShell` mounting `{children}` before `/api/auth/me` resolves and before `AuthProvider` registers `fetchWithRefresh`.
2. **Issues That Should Be Fixed Immediately (High ROI, Low Architectural Risk)**:
   - `PERF-02`: Consolidate `analytics/page.tsx` SQL + remove duplicate aggregate in `analytics.ts`.
   - `PERF-05`: Compress `logo-full.png` (`1,152.7 KB` -> `<15 KB` icon) & hero/mission images.
   - `PERF-10`: Cache `importSPKI` key in `apps/teacher-web/src/proxy.ts`.
   - `PERF-08`: Replace `useState(mousePos)` with `useMotionValue` in `Hero.tsx`.
   - `PERF-06` (quick wins): Read `CoinAccount` in `/api/v1/me` & `/api/students/dashboard` + batch `settings/actions.ts` loop.
3. **Issues Requiring Structural / Architectural Changes**:
   - Splitting `@repo/student-portal` barrel exports cleanly and decoupling `/live/[sessionId]` from `(authenticated)/layout.tsx`.
   - Refactoring Admin `(dashboard)/*` from uncached `force-dynamic` full-page queries toward tagged `unstable_cache` / `<Suspense>` streaming.
   - Enforcing pagination/SQL projections across all historical endpoints and migrating legacy `teacher-web/student/*` & `/admin/dashboard` routes cleanly.
   - Introducing cross-instance Redis singleflight & versioned key invalidation in `api-cache.ts`.
4. **Symptoms Rather Than Root Causes**:
   - *"Returning to sections is slow"*, *"previously fetched data requested again"*, and *"progressively slower app"* are symptoms caused by `force-dynamic` Admin routes, unpaginated `O(N)` queries, broken `Chat` initial hydration, and uncached `connection_limit=1` RTT multiplication.
5. **What Should NOT Be Changed**:
   - Do **not** weaken or bypass `requireAdmin()`, `requirePermission()`, `requireAuth()`, TOTP 2FA, CSRF checks, or Cashfree/LiveKit webhook signature verifications.
   - Do **not** drop `pg_advisory_xact_lock`, `CoinAccount` atomic ledger invariants (`packages/database/src/coin-ledger.ts`), or `openDirectConnection()` for advisory locks.
   - Do **not** alter `@repo/live-classes` money/settlement state machines or remove `student-web` `teacher-web` compatibility routes before traffic migration is verified.
   - Do **not** remove `useResource` / `useStickyState` / `unread-notifications.ts` / `TeacherService.getDashboardData` CTE — build upon them.
6. **Safest Implementation Sequence**:
   - **Baseline Telemetry** -> **Phase 1 (Low-risk DB query fixes, assets, barrel/lazy splitting, AppShell auth ordering)** -> **Phase 2 (React render isolation & Chat hydration)** -> **Phase 3 (Caching & edge key cache)** -> **Phase 4 (Pagination & `CONCURRENTLY` DB indexes)** -> **Phase 5 (Legacy deprecation & infra cleanup)**.
7. **Additional Information Needed Before Making Changes**:
   - Real staging/production browser timings (LCP, INP, TBT, HAR waterfalls), PostgreSQL table row counts and `EXPLAIN (ANALYZE, BUFFERS)` plans, Supabase PgBouncer pool configuration/limits (`max_client_conn` & plan tier), and confirmation of Vercel deployment topology & traffic split between `teacher-web/student/*` vs `student-web`.
