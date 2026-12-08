# 10 — Performance and Scalability (Phase 9)

> **Re-baseline (restart requested after admin-portal changes), 2026-12-08.** Re-checked against HEAD `44b6141` (final `d5bc6ec`): backend code is unchanged since the first pass (147/147 route files identical, schema, migrations, packages and Server Actions unchanged); the admin changes are UI/performance only. Bundle sizes are from builds that already existed on disk (no fresh production build was made in the restart: see doc 14 §5). Findings P-3..P-9 unchanged and unmeasured against a database.

Branch: `final-backend-audit` · Date: 2026-12-08

## 0. Ground rules and what could be measured

The brief forbids claiming an improvement without before/after numbers. In this environment **no API latency, query timing, CPU/memory or connection-pool measurement is possible**: the only database is production (not touched), there is no test DB, and the apps weren't started. A previous baseline in this repo (`audit/PERF_BASELINE.md`, 2026-10-20) hit the same wall and also reported API timings as *NOT VERIFIED*; I did not reuse its numbers.

| Measurement | Status |
|---|---|
| API response times / p95 | **BLOCKED** (needs DB + running apps) |
| DB query timings, `EXPLAIN`, index usage | **BLOCKED** |
| Connection-pool utilisation, error rate, request volume | **BLOCKED** (needs production telemetry) |
| AI / queue latency | **N/A** (no AI, no queue) |
| **Client JavaScript size from existing production builds** | **MEASURED** (§1) |
| Query *shape* (unbounded, N+1, over-fetch) | **Static analysis** (§2) |
| Polling load | **Arithmetic estimate**, labelled as such (§3) |

**No performance fix has been applied, so there are no before/after pairs yet.** Everything below is a baseline or a proposal.

> The admin panel's performance/observability work is being done by another agent (see `artifacts/admin-performance-audit/` and `apps/admin-panel/scripts/perf-measure.mjs`). I did not build, run or edit admin-panel. Admin numbers below are read-only observations of its existing build output; recommendations for admin are listed but deliberately left to that effort.

## 1. Measured: client bundle sizes (existing production builds)

Method: a script (kept outside the repo) read every `.next/static/chunks/*.js` of each app's existing production build (`BUILD_ID` present), gzip-compressed each file in memory (zlib default) and summed. For routes I used the build's own manifests (`rootMainFiles`, `page_client-reference-manifest`). **I did not run `next build`** (would overwrite `.next`, which the other agent's dev/build activity also uses).

Caveats: (a) student-web and teacher-web builds are from 2026-12-08 02:34; their latest source commits are 17:26, so sizes may differ slightly from HEAD. The admin build is from 17:57. (b) The totals are **all chunks of the app, not what any one page loads**. (c) Single run, deterministic bytes, so no variance to report.

| App | Chunks | Raw total | Gzip total |
|---|---|---|---|
| admin-panel | 30 | 1,393 KB | 448 KB |
| student-web | 35 | 2,531 KB | 744 KB |
| teacher-web | 77 | 3,403 KB | 1,020 KB |

Largest individual chunks (raw / gzip), content identified by library strings (heuristic):

| Chunk (app) | Raw | Gzip | Content / route reach |
|---|---|---|---|
| `livekit-client` (student-web, teacher-web) | 647 KB | 170 KB | Referenced **only** by the live classroom route (`(authenticated)/live/[sessionId]` in student-web). **Correctly route-split.** |
| `framer-motion` (+ app code) (student-web) | 439 KB | 109 KB | Referenced by many page manifests (68 entries); a shared cost on most student pages. teacher-web has a separate 156 KB / 42 KB framer chunk. |
| `react-dom` | 227 KB | 71 KB | In `rootMainFiles`: every page (unavoidable). |
| zod-bearing chunk (all three apps) | 544–555 KB | ~176 KB | **Not referenced by any page manifest or root file in student-web**, so it is probably not downloaded by browsers there; I could not trace where it is used (could be an edge/server-support or dynamic chunk). Inconclusive; I'm not counting it as a client cost. Needs a bundle analyzer (`next experimental-analyze`, **NOT RUN**). |

Observations (not yet fixes):
- **P-1 LOW/MEDIUM** — `framer-motion` is imported across many student pages (40 `'use client'` files, **0** `next/dynamic` imports in student-web; teacher-web has 2 dynamic imports and 93 client files). 109 KB gzip on first load of most student routes is the main avoidable JS weight I can see; options are `LazyMotion`/`m` components or dynamic import for below-the-fold animation. Needs a before/after Lighthouse or `next build` size comparison before claiming a benefit.
- **P-2 INFO** — teacher-web ships more than twice the chunk count of student-web (77 vs 35), consistent with it hosting marketing, teacher, student and admin route groups in one app (doc 01). Cost is per route, not global, but cold-start and build time scale with it.

## 2. Static analysis: data-access patterns

| ID | Sev | Where | Finding | Proposed action (not applied) |
|---|---|---|---|---|
| P-3 | MEDIUM | `student-web/.../students/classes` (and teacher-web copy) | `booking.findMany` for the student with `include: sessions` and **no `take`/cursor**. Grows with every booking a student ever makes. | Paginate (cursor), default last 20, filters already exist. |
| P-4 | MEDIUM | admin `classes`, `payouts`, `invoices`, `complaints`, `analytics` pages; `lib/analytics.ts` pulls all `SUCCESS` payments of the last 10 days into memory | unbounded lists / in-memory aggregation | **Belongs to the admin-performance effort**; reported, not touched. A SQL `GROUP BY date` aggregate is the usual fix. |
| P-5 | MEDIUM | `/api/students/discover` (student-web), `/api/v1/teachers` | For each teacher on the page it loads **every review's rating row** (`reviews: { select: { rating: true } }`) to compute an average in JS. Page size is bounded (`take: limit+1`), but per-teacher review count isn't. Teacher-web's copy already uses a `groupBy` `_avg/_count` served by the `(teacherId, rating)` index. | Use the teacher-web approach everywhere (also fixes the rounding mismatch M-4). Latent today: the `Review` table is never written (doc 07 M-5). |
| P-6 | LOW | `discover` caching | Redis-backed `withCache` (60 s) with an in-memory fallback. student-web normalises the key from **validated** params + student currency; **teacher-web's key is the raw query string**, so equivalent queries fragment the cache. The cached body varies only by currency, which is in the key, so there is **no cross-user leakage risk** I could find. | Share one implementation (F-4.1). |
| P-7 | LOW | Prisma client (`packages/database/src/index.ts`) | Sets `connection_limit=1` and `pool_timeout=20` when absent from the URL — appropriate for serverless behind a pooler, but it means each instance can run **one query at a time**; routes that `Promise.all` several queries serialize on it. Pool settings in production env are unknown (**BLOCKED**). | Measure before changing; check `DATABASE_URL` carries `pgbouncer=true` and a sensible limit. |
| P-8 | LOW | Dashboard routes | `students/dashboard`: 2 queries via `Promise.all`; teacher dashboard/students routes go through service layers (counts not visible by grep). No N+1 loops found in the handlers I read. | Verify with query logging once a DB exists. |
| P-9 | LOW | Indexes | Candidate missing indexes from doc 03 (`Payment (userId, createdAt)`, `(bookingId)`, `(status, createdAt)`; `Complaint` FKs) are **proposals pending `EXPLAIN`**. No claim of speed-up. | Needs test DB. |
| P-10 | INFO | `Cache-Control` | API responses that carry user data are `no-store`/`private` (verified on auth/me, invoices, live token/meter/status), which is correct. Static assets are Next-hashed. Nothing in the web apps sets CDN caching for public pages beyond Next defaults; marketing page caching not reviewed (homepage is frozen per project rule). | – |

## 3. Scalability: polling load (arithmetic estimate, not a measurement)

From doc 08 §E-7: active chat thread polls every 10 s (idle 30 s), notification panel every 60 s while open, teacher dashboard/schedule every 60 s, classroom status 20–30 s. Each poll is an authenticated Next route that performs at least one Postgres query behind `connection_limit=1` instances.

Illustrative only: **1,000 users simultaneously on an active chat thread ≈ 100 requests/s** to the chat route (1000 ÷ 10 s) before counting dashboards/notifications; 5,000 users with mixed pages in the tens of req/s each. Whether that is a problem depends on instance concurrency and DB capacity, **which I could not measure**. The thing to watch in production telemetry is DB connection count and p95 of `/api/students/chat/*`, `/api/*/notifications/unread-count`, `/api/live/*/status`.

Other scale notes:
- Unbounded tables with no retention (`ChatMessage`, `Notification`, `WebhookEvent`, `LoginAttempt`, `AdminAuditLog`, `SecurityEvent`): doc 03 D-10, doc 08 E-8.
- Single-region/provider assumptions: Redis for sessions, rate limits and cache; **if Redis is down**, rate limiters degrade to per-instance, caches to per-instance, but refresh-token sessions (`rt:` keys) use an in-memory fallback **only in development** (per `redis-session.ts` comments), so in production a Redis outage affects token refresh for everyone (behaviour on outage is a Phase 10 item).
- Cron: reconcile jobs are single-flight (advisory lock) and idempotent; cost grows with open sessions/orders, not with users.
- LiveKit cost guardrails exist in code (daily usage table, budget env vars): the one place the product already measures cost.

## 4. What would turn this into a real performance report
1. Test DB seeded with realistic volumes (e.g. 10k students, 500 teachers, 200k bookings, 1M chat messages).
2. Run apps in production mode; capture p50/p95 for the ~15 hot endpoints (login, me, dashboard ×2, discover, classes, book, cancel, chat GET/POST, notifications, wallet, live token/status) with `autocannon`/k6, plus `EXPLAIN (ANALYZE, BUFFERS)` for each query shape above.
3. Apply fixes P-3, P-5 and the index proposals one at a time, re-measuring each; record before/after in doc 13/14.
4. Bundle: run the analyzer, test `LazyMotion` on student routes, compare gzip first-load JS per route.
5. Production telemetry (Vercel analytics, Supabase dashboard): pool saturation, slow-query log, error rate. **BLOCKED** on access.
