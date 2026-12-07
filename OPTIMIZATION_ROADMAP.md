# OPTIMIZATION ROADMAP

**Repository:** `c:\Users\PRIYANSHU\Language_metrics`  
**Audit Basis:** [FINAL_PRODUCTION_PERFORMANCE_AUDIT.md](file:///c:/Users/PRIYANSHU/Language_metrics/FINAL_PRODUCTION_PERFORMANCE_AUDIT.md) · [PERFORMANCE_ISSUE_INVENTORY.csv](file:///c:/Users/PRIYANSHU/Language_metrics/PERFORMANCE_ISSUE_INVENTORY.csv)

> [!IMPORTANT]
> **Pre-Phase Baseline Gate**: Before modifying any source file, capture staging/local-prod (`next build && next start`) measurements for **TTFB, FCP, LCP, INP, TBT, First-Load JS transfer size, HAR API request counts, and PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)` plans**. Do not ship changes without comparing against this baseline.

---

## Phase 1: Critical Fixes (Immediate High-ROI Bottlenecks)

### 1.1 `PERF-01` — Production Prisma Client Lifecycle & Pool Sizing
- **Files Affected**:
  - [packages/database/src/index.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/database/src/index.ts#L4-L52)
- **Exact Changes Required**:
  - Persist `db` on `globalThis.prismaGlobal` in `NODE_ENV === "production"` as well as development so warm Next.js serverless isolates reuse one Prisma client engine instead of allocating new pools per evaluation.
  - Validate Supabase PgBouncer transaction-mode capacity and raise `connection_limit` cautiously (e.g., `3–5` where deployment concurrency allows) instead of forcing `connection_limit=1`, while keeping `openDirectConnection()` (`connection_limit=1`) isolated for advisory locks.
- **Dependencies**: Confirm Supabase PgBouncer `max_client_conn` & serverless concurrency ceiling.
- **Risk Level**: **Medium** (connection exhaustion if `connection_limit × max_concurrent_lambdas` exceeds pooler limits).
- **Testing Requirements**: Run `npm run test:payments`, concurrency booking integration tests, and staging load check verifying zero PgBouncer connection errors (`P1001`/`P2024`).
- **Expected Impact**: Eliminates redundant per-isolate Prisma engine creation and unlocks true query concurrency for `Promise.all` batches instead of serializing every query on 1 socket.

### 1.2 `PERF-02` — Admin `/analytics` & `getDashboardStats` Query Consolidation
- **Files Affected**:
  - [apps/admin-panel/src/app/(dashboard)/analytics/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/analytics/page.tsx#L26-L78)
  - [apps/admin-panel/src/lib/analytics.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/lib/analytics.ts#L7-L63)
- **Exact Changes Required**:
  - In `AnalyticsPage`, replace the 10 sequential `await db.*` calls with a single `db.$queryRaw` CTE returning all scalar metrics plus `Promise.all([topTeachers, popularLangs])`, wrapped in short-TTL `unstable_cache` (60s, tagged).
  - In `getDashboardStats`, remove the duplicate `db.payment.aggregate` call at line 28 (computing actual platform commission from `Booking.commissionAmount` + direct demo/registration fee sources rather than duplicating gross `totalRevenue`), move `db.review.aggregate` inside the `Promise.all` (or consolidate metrics into 1 CTE), and keep `unstable_cache`.
- **Dependencies**: Benefits from `PERF-01`; independent to deploy.
- **Risk Level**: **Low** (verify numeric formatting/rounding matches current dashboard display; confirm intended `commissionEarned` formula with stakeholders).
- **Testing Requirements**: Unit test `analytics.ts` mock aggregates; render `/analytics` and `/` in staging verifying all 8 metric cards, top teachers, and language distributions match SQL ground truth.
- **Expected Impact**: Reduces `/analytics` from **10 sequential DB round-trips** down to **1 cached CTE + 2 parallel queries** (0 DB round-trips on cache hits), and removes duplicate `Payment` table aggregation on `/`.

### 1.3 `PERF-03` — Split `@repo/student-portal` Subpaths, Lazy-Load Overlays, Decouple `/live/[sessionId]`
- **Files Affected**:
  - [packages/student-portal/package.json](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/package.json) & [packages/student-portal/src/index.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/index.ts)
  - [apps/teacher-web/src/components/layout/TopBar.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/TopBar.tsx#L8-L9,L174-L203)
  - [apps/student-web/src/components/layout/TopBar.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/TopBar.tsx#L8-L9,L188-L195)
  - [apps/student-web/src/app/(authenticated)/live/[sessionId]/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/(authenticated)/live/[sessionId]/page.tsx) (move route group outside `(authenticated)` shell)
- **Exact Changes Required**:
  - Add granular `exports` in `packages/student-portal/package.json` (`./notifications-panel`, `./config`, `./screens/*`) so `TopBar` never imports the monolithic barrel (`zod`, all portal screens).
  - Dynamically import `CommandPalette` (`ssr: false`) and `NotificationsPanel` (`ssr: false`) inside `TopBar.tsx` only when `paletteOpen` / `notificationsOpen` first becomes true (and in `teacher-web`, **only** mount the dynamic `NotificationsPanel` chunk when `user?.role === "STUDENT"`).
  - Move `student-web` `/live/[sessionId]` out of `(authenticated)/layout.tsx` (matching `teacher-web/src/app/live/[sessionId]`) so LiveKit WebRTC doesn't inherit `PortalProvider` + `framer-motion` + `zod` layout chunks.
- **Dependencies**: None.
- **Risk Level**: **Medium** (moving `/live/[sessionId]` removes the sidebar/topbar chrome inside the classroom on `student-web`, aligning with `teacher-web`; verify `exitHref` & auth handling on standalone route).
- **Testing Requirements**: `npm run typecheck`, `npm run lint`, Playwright tests for notifications drawer, Cmd+K palette, Teacher schedule/dashboard, and LiveKit classroom join; verify Next.js `.next/diagnostics/route-bundle-stats.json` delta.
- **Expected Impact**: Strips unused `276.8 KB` `zod` + `~215 KB` `framer-motion` from `/teacher/*` (`1,192–1,215 KB` baseline) and strips `~722 KB` of portal layout chunks from `student-web` `/live/[sessionId]` (`1,799.7 KB` baseline, matching `teacher-web`'s `1,077.4 KB`).

### 1.4 `PERF-04` — Fix Cold-Load `AppShell` / `AuthProvider` / `useJsonResource` Effect Race
- **Files Affected**:
  - [apps/student-web/src/lib/auth-client.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/auth-client.tsx#L61-L95) & [apps/teacher-web/src/lib/auth-client.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/lib/auth-client.tsx#L63-L97)
  - [apps/student-web/src/components/layout/AppShell.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/AppShell.tsx#L53-L99) & [apps/teacher-web/src/components/layout/AppShell.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/AppShell.tsx#L82-L128)
- **Exact Changes Required**:
  - Register `setResourceFetch(fetchWithRefresh)` synchronously at module/provider load (`typeof window !== "undefined"`), not inside parent `useEffect`.
  - Gate `{children}` inside `AppShell` behind an explicit `if (isLoading)` loading shell (or pass initial auth resolved cleanly on server/edge) so unauthenticated visitors or unresolved sessions never mount `{children}` and fire premature API GETs before redirect/hydration.
- **Dependencies**: Works cleanly alongside `PERF-14` (`student-web/src/proxy.ts` page gating).
- **Risk Level**: **Low**.
- **Testing Requirements**: Unit tests (`AppShell.parallel-auth.test.tsx`, `TopBar.notifications.test.tsx`) + Playwright tests with expired access cookie + valid refresh cookie + signed-out direct navigation.
- **Expected Impact**: Eliminates wasted unauthenticated API requests on redirect and eliminates `401` errors caused by `customResourceFetch === null` during cold-load refreshes.

### 1.5 `PERF-05` — Compress Brand Images & Re-Enable Image Optimization
- **Files Affected**:
  - `apps/{student-web,teacher-web,admin-panel}/public/brand/*`
  - `apps/{student-web,teacher-web,admin-panel}/next.config.ts`
  - [apps/admin-panel/src/components/layout/sidebar.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/components/layout/sidebar.tsx#L33-L42), [apps/student-web/src/components/layout/Sidebar.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/components/layout/Sidebar.tsx#L54)
- **Exact Changes Required**:
  - Add a dedicated appropriately sized WebP/PNG icon asset (e.g. `64×64` px for `32×32@2x` headers) alongside optimized WebP/AVIF versions of `hero-globe.jpg` and `mission-banner.png`.
  - Evaluate setting `images: { unoptimized: false }` on Vercel deployments (keep `unoptimized` only if external host restrictions require, or serve pre-sized WebP assets directly).
- **Dependencies**: None.
- **Risk Level**: **Low**.
- **Testing Requirements**: Visual check across light/dark themes and `manifest.json` / OpenGraph icon URLs.
- **Expected Impact**: Eliminates transferring `1,152.7 KB` for a `32×32 px` sidebar icon and trims the `2.6 MB` unoptimized `public/brand/*` transfer budget.

---

## Phase 2: Frontend Optimization (Rendering, Routing & Lifecycle)

### 2.1 `PERF-08` — Replace `Hero.tsx` `onMouseMove` State With `useMotionValue`
- **Files Affected**: [apps/teacher-web/src/features/home/components/Hero.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/features/home/components/Hero.tsx#L15-L47,L156-L171)
- **Exact Changes Required**: Replace `const [mousePos, setMousePos] = useState(...)` with Framer Motion `useMotionValue` + `useSpring` + `useTransform` mapped directly to `style={{ x, y, rotate }}` on the single floating proof card, eliminating React re-renders during pointer movement. Honor `useReducedMotion()`.
- **Dependencies**: None. **Risk Level**: **Low**. **Testing**: Manual pointer test + Lighthouse TBT/INP check on `/`. **Expected Impact**: Removes continuous main-thread React reconciliation across 22 floating spans on pointer move.

### 2.2 `PERF-09` — Isolate `useNow(15_000)` to Leaf Join Components
- **Files Affected**: [packages/classroom/src/join-window.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/classroom/src/join-window.ts), [Dashboard.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Dashboard.tsx), [Classes.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Classes.tsx), [teacher/dashboard/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/teacher/dashboard/page.tsx), [teacher/schedule/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/teacher/schedule/page.tsx), [teacher/sessions/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/teacher/sessions/page.tsx)
- **Exact Changes Required**: Remove `useNow()` from page-root components; create a lightweight `<SessionJoinAction>` / `<SessionCountdownBadge>` leaf component calling `useNow()`, keeping `useMemo` sorting/grouping stable across 15s intervals.
- **Dependencies**: None. **Risk Level**: **Low**. **Testing**: Unit tests verifying Join button unlocks automatically when `now >= joinOpensAt`. **Expected Impact**: Stops periodic 15s full-screen React re-renders and booking list re-sorts.

### 2.3 `PERF-12` & `PERF-13` — Hydrate Chat Messages From Cache Synchronously & Share `CommandPalette` Cache
- **Files Affected**: [packages/student-portal/src/screens/Chat.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/packages/student-portal/src/screens/Chat.tsx#L57,L103,L136), [apps/teacher-web/src/app/teacher/chat/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/teacher/chat/page.tsx#L60,L103,L135), [apps/teacher-web/src/components/layout/CommandPalette.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/components/layout/CommandPalette.tsx#L70-L80)
- **Exact Changes Required**:
  - In `ChatScreen` and `ChatPage`, initialize `messages` lazily from `getEntry<MessagesCache>(messagesKey(selected))` when sticky state already holds an open thread, and replace raw `fetch()` calls with `portalFetch` / `fetchWithRefresh`.
  - In `CommandPalette`, replace raw `fetch("/api/teachers/students")` with `useJsonResource("/api/teachers/students", { enabled: open && canSearchStudents, staleMs: 30_000 })`.
- **Dependencies**: `PERF-04`. **Risk Level**: **Low**. **Testing**: Navigate Chat <-> Dashboard back-and-forth without skeleton flash; open Cmd+K after visiting `/teacher/students` and verify 0 extra network calls in HAR.

### 2.4 `PERF-14` — Memoize `AuthContext` & Add Edge Page Gate in `student-web/src/proxy.ts`
- **Files Affected**: [apps/student-web/src/lib/auth-client.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/auth-client.tsx#L173), [apps/teacher-web/src/lib/auth-client.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/lib/auth-client.tsx#L184), [apps/student-web/src/proxy.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/proxy.ts#L131-L133)
- **Exact Changes Required**: Wrap `AuthContext.Provider` value in `useMemo`; expand `student-web/src/proxy.ts` `config.matcher` cleanly to protect authenticated page prefixes (checking `lm_student_access_token` / refreshing via `/api/auth/silent-refresh` or redirecting to `/login`) while leaving `/login` & `/api/*` logic intact.
- **Dependencies**: Test alongside `PERF-04`. **Risk Level**: **Medium** (redirect loop risk if `lm_student_refresh_token` expiry isn't handled identically to `teacher-web/src/proxy.ts`). **Testing**: `apps/student-web/src/proxy.test.ts` + Playwright login/silent-refresh tests.

---

## Phase 3: API and Backend Optimization

### 3.1 `PERF-10` — Cache Imported `CryptoKey` in `teacher-web/src/proxy.ts`
- **Files Affected**: [apps/teacher-web/src/proxy.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/proxy.ts#L46-L54)
- **Exact Changes Required**: Mirror `apps/teacher-web/src/lib/tokens.ts`: cache `{ pem, key: importSPKI(...) }` in module scope so SPKI parsing runs once per isolate instead of every protected request.
- **Dependencies**: None. **Risk Level**: **Low**. **Testing**: `apps/teacher-web/src/proxy.auth.test.ts`.

### 3.2 `PERF-11` — Upgrade `withCache` & Fix `discover` Cache Ordering
- **Files Affected**: [apps/student-web/src/lib/api-cache.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/api-cache.ts), [apps/teacher-web/src/lib/api-cache.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/lib/api-cache.ts), [apps/student-web/src/app/api/students/discover/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/discover/route.ts#L39-L65)
- **Exact Changes Required**:
  - Add per-key in-flight Promise deduplication (`inFlight.get(key)`) inside `withCache` to eliminate cache-miss stampedes.
  - Bound `memoryCache` (`MAX_ENTRIES` LRU eviction) and switch cross-instance invalidation (`invalidateCache`) to a versioned epoch key in Redis (or awaited `redis.scanStream` `DEL` + shorter per-instance memory TTL `<= 5s` backed by Redis) so multi-instance `memoryCache` never stays stale for 60s.
  - Cache `studentProfile.preferredCurrency` briefly (keyed by `userId`, invalidated on `/api/students/profile` `PUT`) or pass currency param explicitly from client to avoid hitting PostgreSQL on every `/api/students/discover` call before `withCache`.
- **Dependencies**: `PERF-01`. **Risk Level**: **Medium**. **Testing**: `api-cache.test.ts` (concurrent stampede & invalidation tests) + multi-currency `discover` integration check.

### 3.3 `PERF-07` & `PERF-16` — Admin Cache Layer & Notification `fetchWithRefresh` Consistency
- **Files Affected**: [apps/admin-panel/src/lib/analytics.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/lib/analytics.ts), [apps/admin-panel/src/app/(dashboard)/**/actions.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)), [apps/student-web/src/lib/unread-notifications.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/lib/unread-notifications.ts#L25)
- **Exact Changes Required**:
  - Wrap `getRevenueTrend` and `getPopularLanguages` in `unstable_cache` (60s) and trigger `revalidateTag("dashboard-stats")` in Admin mutation actions (`teachers`, `students`, `payments/refund`, `payouts`, `complaints`, `courses`).
  - Route `unread-notifications.ts` `fetch` through `fetchWithRefresh`.
  - Keep `requireAdmin()` & `requirePermission()` live DB enforcement intact on every Admin route/action (consider Next.js `<Suspense>` streaming around secondary panels so layout shell renders immediately).
- **Dependencies**: `PERF-02`. **Risk Level**: **Low**. **Testing**: RBAC tests ensuring suspended admins are blocked immediately (`401`/`403`) even when analytics sub-caches are warm.

---

## Phase 4: Database Optimization

### 4.1 `PERF-06` — Eliminate Unbounded `findMany` Queries & JS Ledger Scans
- **Files Affected**:
  - [apps/student-web/src/app/api/v1/me/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/v1/me/route.ts#L38-L48)
  - [apps/student-web/src/app/api/students/dashboard/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/dashboard/route.ts#L11,L29-L61)
  - [apps/student-web/src/app/api/students/classes/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/students/classes/route.ts#L56-L82) & [v1/classes/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/student-web/src/app/api/v1/classes/route.ts#L50)
  - [apps/teacher-web/src/app/api/teachers/schedule/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/api/teachers/schedule/route.ts#L94-L101), [teachers/wallet/route.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/api/teachers/wallet/route.ts#L17-L20), [teacher-service.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/features/teacher/services/teacher-service.ts#L231-L239,L298-L341)
  - [apps/admin-panel/src/app/(dashboard)/{classes,invoices,payouts}/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard))
- **Exact Changes Required**:
  - Replace `coinTransaction.findMany` + `.reduce` in `/api/v1/me` and `coinTransaction.aggregate` in `/api/students/dashboard` with `getCoinBalance(userId)` (`CoinAccount`); also enforce `"STUDENT"` role in `students/dashboard` `requireAuth(request, "STUDENT")`.
  - Rewrite `students/dashboard` using SQL/bounded queries (`COUNT`/`SUM` aggregates + `LIMIT 5` upcoming + `LIMIT 5` recent activity, mirroring `TeacherService.getDashboardData`).
  - Add pagination (`take` / `cursor` / `Pagination`) + minimal `select` projections to `students/classes`, `v1/classes`, `teachers/schedule` (non-range), `teachers/wallet` (add `take: 20` / pagination), `TeacherService.getStudents`, `admin/classes`, `admin/invoices`, and `admin/payouts`. Move `weekEarnings` inside `Promise.all` in `TeacherService.getEarnings`.
- **Dependencies**: Coordinate pagination UI (`Pagination` / "Load more") with API responses. **Risk Level**: **Medium** (API response shape compatibility with `student-mobile` `@repo/api-contracts`). **Testing**: Update/run contract & integration tests (`npm run typecheck`, mobile CI).

### 4.2 `PERF-15` — Batch Loop DB Writes
- **Files Affected**: [packages/live-classes/src/webhook.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/live-classes/src/webhook.ts#L365-L378), [apps/admin-panel/src/app/(dashboard)/settings/actions.ts](file:///c:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/src/app/(dashboard)/settings/actions.ts#L20-L26)
- **Exact Changes Required**: Replace `for` loop individual `update` calls in `onRoomFinished` with a single parameterized SQL `UPDATE` (or `db.$transaction`), and wrap `platformSetting.upsert` calls in `db.$transaction(...)`.
- **Dependencies**: None. **Risk Level**: **Low**. **Testing**: LiveKit webhook unit/integration tests (`npm run test:livekit`).

### 4.3 `PERF-17` — Staging `EXPLAIN ANALYZE` & Non-Locking Indexes
- **Files Affected**: [packages/database/prisma/schema.prisma](file:///c:/Users/PRIYANSHU/Language_metrics/packages/database/prisma/schema.prisma) + new additive Prisma migrations (`CREATE INDEX CONCURRENTLY`)
- **Exact Changes Required**: Profile staging plans for `/api/students/discover`, `Booking` history, `Payment`, `Invoice`, and `ILIKE` searches; add targeted B-tree composite indexes (`TeacherProfile(status, onboardingComplete, createdAt DESC)`, `Booking(studentId, createdAt DESC)`, `Booking(teacherId, createdAt DESC)`, `Payment(createdAt DESC)`, `Invoice(createdAt DESC)`) and `pg_trgm` GIN indexes if search sequential scans are confirmed.
- **Dependencies**: Staging `EXPLAIN ANALYZE` metrics. **Risk Level**: **Low** (when deployed `CONCURRENTLY` with rollback SQL matching existing `20261020000000_*` pattern).

---

## Phase 5: Infrastructure, Cleanup & Scalability

### 5.1 `PERF-18` — Dependency Cleanup, Legacy Route Retirement & Memory/Telemetry Hardening
- **Files Affected**: [apps/teacher-web/package.json](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/package.json), [apps/teacher-web/src/app/student/**](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/student), [apps/teacher-web/src/app/admin/dashboard/page.tsx](file:///c:/Users/PRIYANSHU/Language_metrics/apps/teacher-web/src/app/admin/dashboard/page.tsx), [packages/classroom/src/hooks/useWhiteboard.ts](file:///c:/Users/PRIYANSHU/Language_metrics/packages/classroom/src/hooks/useWhiteboard.ts#L74), `scripts/check-structure.mjs`, `.env` / Sentry config
- **Exact Changes Required**:
  - Remove unused `recharts ^3.10.1` from `apps/teacher-web/package.json` and align mismatched package versions (`bcryptjs`, `@aws-sdk/client-s3`, `@supabase/supabase-js`, `@prisma/client`).
  - Once production routing confirms `student-web` handles all student traffic cleanly, replace `teacher-web/src/app/student/*` & `admin/dashboard` with permanent redirects to `student-web` / `admin-panel` and retire legacy `src/lib/api.ts` (`axios`).
  - Add 30s TTL cleanup for incomplete entries in `useWhiteboard.ts` `chunkBufferRef`.
  - Keep staging tracing/Web Vitals telemetry enabled briefly post-rollout to validate latency reductions against pre-Phase-1 baselines.
- **Dependencies**: Phases 1–4 complete + production traffic telemetry confirming cutover readiness. **Risk Level**: **Low–Medium** (legacy route retirement must preserve bookmark redirects).
