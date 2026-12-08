# 01 — Repository and Architecture Map (Phase 1)

> **Re-baseline (restart requested after admin-portal changes), 2026-12-08.** Re-checked against HEAD `44b6141` (final `d5bc6ec`): backend code is unchanged since the first pass (147/147 route files identical, schema, migrations, packages and Server Actions unchanged); the admin changes are UI/performance only. Architecture and route counts stand. Admin additions: UI/perf work, one new bound `$queryRaw` in `analytics/page.tsx` (parameterised, safe). Fixes made afterwards are in doc 13.

Branch: `final-backend-audit` (from `fix/teacher-profile-price-minor-units` @ `a7597d2`)
Date: 2026-12-08
Status: **Phase 1 discovery — inventory only. No code changed.**

Evidence legend: **[V]** verified by reading source or counting files in this session. **[H]** heuristic or inferred, still to be verified in a later phase. Nothing here has been run or tested yet.

---

## 1. What the platform actually is

An npm-workspaces monorepo (`apps/*`, `packages/*`) of **three Next.js 16 web apps plus one Expo mobile app**. All of them share **one PostgreSQL database through one Prisma schema** (`packages/database/prisma/schema.prisma`).

There is **no separate backend service**. Each web app's `src/app/api/**/route.ts` handlers and (in admin) Server Actions are the backend, and each talks to Postgres directly. [V]

| Workspace | Role | Size [V] |
|---|---|---|
| `apps/teacher-web` | Teacher portal, plus public marketing site, plus registration/auth for **both** teachers and students | 75 route handlers, 48 pages |
| `apps/student-web` | Student portal | 54 route handlers, 18 pages |
| `apps/admin-panel` | Admin portal | 18 route handlers, 28 pages, 10 Server-Action files |
| `apps/student-mobile` | Expo/React Native student app. Talks to `student-web` `/api/v1/*` | 32 tracked files |

Shared packages [V]:

| Package | Purpose |
|---|---|
| `database` | Prisma client singleton, `coin-ledger.ts` (497 lines), retry and DB alerts |
| `live-classes` | Booking, settlement, Cashfree payments, webhooks, reconciliation, invoices, recordings (47 files) |
| `livekit` | LiveKit config, server client, metering, cost |
| `classroom` | Live classroom React UI and whiteboard |
| `auth` | JWT tokens, Redis session, OAuth, email/invoice email |
| `api-contracts` | Shared request/response types for auth, booking, chat, discovery, live, wallet |
| `student-portal` | Shared student screens (Dashboard, Discover, Classes, Chat, Wallet, Profile, Help), used by student-web, teacher-web and probably mobile |
| `ui`, `currency`, `languages`, `logger` | UI primitives and data hooks; currency conversion; language list; structured logging and ops alerts |

Dependency edges between apps and packages [V, from `package.json`]:
- `admin-panel` → database, live-classes, livekit, logger. It does **not** use `auth` or `api-contracts`, so it has its own auth stack (`src/lib/auth.ts`, `session.ts`, `csrf.ts`, `totp.ts`).
- `student-web` → api-contracts, classroom, currency, database, languages, live-classes, livekit, logger, student-portal, ui. It does **not** use `@repo/auth`.
- `teacher-web` → everything above plus `auth`.

No inter-portal HTTP calls were found. Portals communicate **only through the shared database** (plus the shared `live-classes` library code). [V: grep of student-web and mobile sources found no calls into teacher-web; mobile uses `API_BASE_URL` → student-web.]

## 2. Architecture diagram

```mermaid
flowchart LR
  subgraph Clients
    TW[teacher-web UI]
    SW[student-web UI]
    AP[admin-panel UI]
    MOB[student-mobile Expo]
  end
  subgraph "Next.js 16 route handlers / Server Actions (per app)"
    TWAPI[teacher-web /api — 75]
    SWAPI[student-web /api — 54]
    APAPI[admin-panel /api + 10 action files — 18]
  end
  subgraph Shared packages
    LC[live-classes: booking, settlement, payments, webhooks, invoices]
    LK[livekit]
    DBP[database: prisma, coin-ledger]
    AUTH[auth: jwt, redis-session, oauth]
  end
  PG[(PostgreSQL via Prisma: 37 models)]
  RD[(Redis: ioredis)]
  CF[Cashfree]
  LKC[LiveKit Cloud + egress to S3-compatible bucket]
  SMTP[Zoho SMTP / Resend]
  GH[GitHub Actions cron every 10 min]

  TW --> TWAPI
  SW --> SWAPI
  MOB -->|/api/v1/*| SWAPI
  AP --> APAPI
  TWAPI & SWAPI & APAPI --> LC & DBP
  LC --> LK
  TWAPI --> AUTH
  LC & DBP --> PG
  AUTH --> RD
  LC --> CF
  CF -->|webhook| SWAPI
  CF -->|webhook| TWAPI
  LKC -->|webhook| SWAPI
  LKC -->|webhook| TWAPI
  LK --> LKC
  AUTH --> SMTP
  GH -->|/api/cron/* with CRON_SECRET| SWAPI
```

## 3. Findings so far (not yet fixed)

### 3a. Features the audit brief assumes that **do not exist** in this codebase [V]

The master prompt asks for audits of the areas below. The schema (37 models) and source contain **no implementation** of any of them:

- Courses **enrollment**, **lessons**, **assignments**, **submissions**, **assessments**, **assessment attempts**, **progress records**, **attendance**, **teacher feedback on work**.
- **AI language metrics, speaking/writing evaluation, and any AI provider**. A keyword search for openai, anthropic, gemini, whisper, deepgram, assemblyai and azure speech across `apps/` and `packages/` found nothing. "Fluency/pronunciation" hits are marketing or UI copy only.
- **Rewards**, **subscriptions**, and a **scheduled-class announcement system targeting audiences**. `NotificationTemplate` exists as a model, and the admin `notifications/page.tsx` is where it would be used (not yet read, so its delivery path is [H]).
- WebSocket or SSE channels. Real-time is **LiveKit** for classes. Chat uses **polling** (`packages/student-portal/src/chat-polling.ts`). [V file exists; polling interval and semantics not yet read.]

Consequence for scope: Phases 6 (AI pipeline), most of 2A, the assignment/assessment rows of Phase 8, and the "assessment/AI" three-way workflows will be reported as **NOT APPLICABLE — feature not implemented**, not as passing. The real product is a **1:1 live-class marketplace** with coins, wallet, bookings, LiveKit classes, Cashfree payments, invoices, payouts and complaints. The audit will be re-targeted at those flows.

`Course` and `Language` are admin-managed catalog rows only. `Course.teacherIds` is a bare `String[]` with no relation, no enrollment link, and no use in booking (`Booking` has no `courseId`). It is possibly vestigial. [V schema; usage across apps still to confirm.]

### 3b. Duplicated backend logic across portals [V counts, H severity]

- **40 API route paths exist in both `teacher-web` and `student-web`** (`api/auth/*`, `api/students/*`, `api/payments/*`, `api/invoices/*`, cron, webhooks…). **Only 11 are byte-identical; 29 differ.** Divergent copies of auth, payment-create/verify, webhooks and class cancel are the highest-risk drift area for security and financial correctness. Next phase: diff each pair.
- Code comments say cron routes run on student-web only and teacher-web's copy answers 410. Both Cashfree and LiveKit webhooks exist on **both** apps, so which URL is registered with each provider decides which copy runs. Needs confirmation in the deployment config (BLOCKED until provider dashboards or env are visible).
- Three independent auth stacks: `admin-panel/src/lib/auth.ts`, `teacher-web` (uses `@repo/auth` plus `src/lib/*`), and `student-web/src/lib/auth.ts`. JWT audience is per app (`lm-teacher-web` in teacher-web's proxy), so cross-app token reuse should be rejected. Not yet verified for student-web and admin.

### 3c. Schema observations to verify in Phase 3 [V schema text]

- `Complaint.studentId/teacherId/bookingId/assignedTo` are bare UUID columns with **no FK relations**, so orphans are possible. Only `status` and `ticketNumber` are indexed.
- `Course.teacherIds String[]` has no FK or index (see 3a).
- `Booking→Student/Teacher`, `Payment→User/Booking`, `Payout→Teacher`, `ChatMessage→User` and `Review→*` have no explicit `onDelete`, so Prisma defaults apply (RESTRICT for required relations). Money tables (`SessionBilling`, `Invoice`, `PaymentOrder`, `CoinTransaction`) are explicitly RESTRICT. Good, pending confirmation against the migrations.
- Two credential stores: `User.passwordHash` (teachers/students) and `AdminUser.passwordHash` (admins). An admin also has a `User` row with `role=ADMIN`. Confirm that no login path accepts an ADMIN `User.passwordHash` outside the admin flow, and the reverse.
- Gateway naming debt: `Payment.gatewayOrderId` is `@map("razorpayOrderId")` and `PaymentOrder` is `@@map("RazorpayOrder")`. Cashfree is the live gateway. Cosmetic, not a defect.
- Money fields are `Int` (minor units / coins). The latest commits on this branch already touch minor-unit conversion; `packages/currency` is the single conversion point to verify.
- `User.emailVerificationToken` and `passwordResetToken` are stored on `User` (indexed). Confirm whether they are hashed (a `…TokenPrefix` column hints they are).
- `OAuthAccount.accessToken/refreshToken` are plain `String?`. Confirm whether they are encrypted at rest or even used.
- 13 migrations; `0_init` baseline. `migrate deploy` is the documented path (`db:migrate:deploy`). The user's standing rule applies: never pass `DATABASE_URL` or `DIRECT_URL` as a shadow DB.

### 3d. Auth and edge layer [V unless noted]

- Each app has `src/proxy.ts` (Next 16's replacement for middleware): admin 81 lines, student 133, teacher 301.
- **admin-panel proxy matcher excludes `/api`**, so API routes in admin must self-authenticate. The two sampled handlers do (`requireApiAdmin(request, "teachers:manage")`).
- Student routes sampled use `requireAuth(request, "STUDENT")`. A crude grep that flagged ~20 student routes as "no auth call" was a **false positive** from a name mismatch (it looked for different guard names). It is **not a finding** and will be replaced by a per-route table in Phase 4/5.
- teacher-web's proxy rate limiter is an **in-memory per-isolate `Map`**. On serverless that provides little or no real limiting across instances. Student-web and admin use a `rateLimit` helper; whether it is Redis-backed is [H]. Phase 5.
- CSRF: admin issues a `csrf_token` cookie from its proxy. Coverage of the student and teacher JSON APIs is [H].

### 3e. Deployment and operations [V unless noted]

- Only `apps/student-web/vercel.json` exists, with two **daily** Vercel crons (reconcile-sessions 00:00, reconcile-payments 00:30). Real cadence comes from **GitHub Actions every 10 min** (`reconcile-payments.yml`, `reconcile-sessions.yml`), which call student-web with `Authorization: Bearer $CRON_SECRET`. The platform's money settlement therefore depends on GitHub Actions scheduling (best effort, can be delayed or disabled after repo inactivity). Flag for Phase 10 and 12.
- No Dockerfile, no docker-compose, no IaC. Hosting appears to be Vercel (student-web URL in a workflow comment); where teacher-web and admin are deployed is unknown (BLOCKED, needs the user).
- CI (`quality.yml`): `check:structure`, `typecheck`, `test`, `lint`, `audit:web` and `test:payments`. Also `security.yml`. Not yet read in full.
- `.env` exists locally, is gitignored and untracked [V]. `.env.example` lists 50+ keys: DB, JWT RSA keys, TOTP key, Redis, Google OAuth, Cashfree, LiveKit, recording bucket, Zoho SMTP, `CRON_SECRET`, alert webhooks. Per standing project memory, the local `.env` points at **production**, so **no write or destructive test may be run against it**. All DB-backed verification must use a separate test database, which does not yet exist (BLOCKED, see §5).
- Stray committed-looking artifacts: `apps/teacher-web/.next/` build output is present on disk. Whether it is gitignored should be confirmed. Root has many prior audit docs (`AUDIT_STAGE_*`, `audit/*`, `FINAL_PRODUCTION_PERFORMANCE_AUDIT.md`…). They are **not used as evidence** here; their claims will be re-verified from code.
- `SECURITY_REPORT.md` (admin) lists `test_2fa.py` as **[FAIL]**. Not yet re-run (the Python suite needs a running admin panel and credentials). Phase 5/11.

## 4. API inventory (route files, Phase 4 will expand to the full table)

Counts [V]: admin 18, student 54, teacher 75 = **147 route handlers**, plus **10 admin Server-Action files**. The full path lists are summarised here.

**admin-panel** (`api/…`): `admin/invoices/{[id]/download,[id]/resend,sync}`, `admin/live/{costs,review,rooms,rooms/[sessionId]/end,rooms/[sessionId]/kick}`, `admin/payments/[orderId]/{invoice,refund}`, `admin/users/[userId]/coins`, `auth/{login,logout,refresh}`, `health`, `payouts/[id]`, `teachers/[id]`, `teachers/[id]/status`.
Server Actions: admin-users, classes/[id], complaints/[id], courses, languages, settings, settings/change-password, students/[id], teachers/[id], login.

**student-web**: `auth/*` (login, logout, me, refresh, silent-refresh), `coins/balance`, `cron/*` (2), `health`, `invoices*`, `live/*` (token, end, meter, recording, status), `payments/{create-order,verify-payment}`, `students/*` (chat, classes, complaints, dashboard, device-tokens, discover, me, notifications, payments/cashfree, profile, recordings, teacher/[id], wallet), `v1/*` mobile API (auth, bookings, classes, invoices, me, teachers, wallet), `webhooks/{cashfree,livekit}`.

**teacher-web**: the student-web set above (40 shared paths), plus `admin/teachers*`, `admins/me`, full `auth/*` (register student and teacher, OTP, email verify, forgot-password, Google OAuth, onboarding, upload, date-of-birth, check-email), `monitoring`, and `teachers/*` (chat, dashboard, earnings, me, notifications, profile, schedule, session/token, settings, students, wallet).

Notable: **teacher-web exposes `api/admin/teachers` and `api/admins/me`**. Admin-scoped endpoints living in the teacher app need an explicit authorization review in Phase 5.

## 5. Blocked or unavailable for this audit (so far)

| Check | Status | Why |
|---|---|---|
| Any DB-backed test (concurrency, IDOR, workflows) | **BLOCKED** | Only a production-pointing `.env` is known. A disposable test DB or Supabase branch and test accounts are needed. |
| Live HTTP tests, browser screenshots, perf measurements | **NOT RUN** | Apps not started. Possible once a safe DB exists. |
| Production deployment topology and webhook registration | **BLOCKED** | Needs access to Vercel, Cashfree, LiveKit consoles or the user's confirmation. |
| AI pipeline (Phase 6) | **NOT APPLICABLE** | No AI feature exists. |
| Assignments, assessments, enrollment (Phase 2A/8) | **NOT APPLICABLE** | Not implemented. |

## 6. Code-review-graph notes

Graph: 646 files, 3,973 nodes, 38,274 edges; functions 1,710; test nodes 1,578. `get_architecture_overview` returned **0 communities** (community detection hasn't been run) and `get_hub_nodes` errored (`NoneType … resolve`). Structural findings above therefore came from direct file inspection. Re-run `run_postprocess` before Phase 4.

## 7. Next steps (remaining Phase 1 and into Phase 2–4)

1. Diff the 29 divergent duplicate routes (teacher-web vs student-web), starting with auth, payments and webhooks.
2. Build the per-endpoint table (method, guard, role, validation, models touched, rate limit, tests) for all 147 routes plus Server Actions.
3. Read the three auth stacks and `coin-ledger.ts` in full.
4. Map writes by app per model (who creates, updates or deletes each of the 37 models) to complete the cross-portal matrix.
5. Confirm the test-database question with the user before any Phase 8 or 11 execution.
