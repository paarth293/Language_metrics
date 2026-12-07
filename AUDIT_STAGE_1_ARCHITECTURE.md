# STAGE 1: COMPLETE APPLICATION ARCHITECTURE & CODEBASE DISCOVERY

**Repository:** `c:\Users\PRIYANSHU\Language_metrics` (`language-learning-platform`)  
**Discovery Scope:** Read-only full-stack architectural audit across frontend apps, backend API route handlers / Server Actions, shared packages, database schema & migrations, auth/RBAC, real-time/webhook/cron infrastructure, dependencies, and build/CI pipelines.

---

## 1. Application Architecture Overview

### 1.1 Technology Stack & Prompt-vs-Codebase Discrepancy

> [!IMPORTANT]
> The Stage 1 brief mentions **Frontend: React + Vite** and **Backend: Node.js + Express**. That does **not** match the actual codebase:
> - There is **no Vite frontend** (`vite` and `@vitejs/plugin-react` exist solely in `package.json` `devDependencies` / `overrides` for **Vitest** unit tests).
> - There is **no Node.js/Express server**.
> - The actual codebase is an **npm-workspaces monorepo** built on **Next.js 16 (`^16.4.6`) App Router + React 19 (`19.2.3`) + TypeScript + Tailwind CSS 4**, plus an **Expo (`~57.0.26`) / React Native (`0.86.3`)** mobile client, backed by **Next.js Route Handlers & Server Actions**, **Prisma ORM (`^5.22.0`)**, and **PostgreSQL (Supabase)**.

| Layer | Actual Implementation |
|---|---|
| Web Frontend & SSR | Next.js `^16.4.6` (App Router, React Server Components + Client Components), React `19.2.3`, Tailwind CSS `^4` |
| Mobile App | Expo `~57.0.26`, React Native `0.86.3`, `react-native-web ^0.21.2`, `@livekit/react-native ^2.7.6` |
| Backend / API | Next.js Route Handlers (`src/app/api/**/route.ts`) & Next.js Server Actions (`"use server"` in `admin-panel`) |
| Database & ORM | PostgreSQL (Supabase + PgBouncer pooled `DATABASE_URL` + unpooled `DIRECT_URL`), Prisma `^5.22.0` (`packages/database`) |
| Cache / Sessions / Locks | Redis via `ioredis ^6.0.0` (refresh sessions, rate limits, OTPs, login lockouts, response cache, cron locks) |
| Real-Time Audio/Video | LiveKit (`livekit-client ^2.22.0`, `livekit-server-sdk ^2.19.0`, `@livekit/components-react ^2.9.3`) |
| Payments & Invoices | Cashfree PG REST API (`2023-08-01`), Cashfree JS SDK (`@repo/ui/cashfree`), `pdf-lib ^1.17.1` GST invoice generator |

### 1.2 System Topology (`4` Applications + `11` Shared Packages)

1. **`apps/teacher-web` (dev port `3000`)** — Public marketing/legal pages, unified Auth UI (login, registration with OTP, Google OAuth, forgot password, verify email, onboarding), **Teacher Portal** (`/teacher/*`), legacy **Student Compatibility Portal** (`/student/*`), legacy `/admin/dashboard` + `/api/admin/teachers*`, live classroom `/live/[sessionId]`, and `/api/teachers/*`, `/api/students/*`, `/api/auth/*`, `/api/live/*`, `/api/payments/*`, `/api/invoices/*`, `/api/webhooks/*`, `/api/monitoring`, `/api/health`.
2. **`apps/student-web` (dev port `3002`)** — Dedicated **Student Portal** (`(authenticated)/*` delegating core screens to `@repo/student-portal`), `/login`, `/api/students/*`, `/api/coins/balance`, `/api/payments/*`, `/api/invoices/*`, `/api/live/*`, **Mobile REST API** (`/api/v1/*`), **active reconciliation cron endpoints** (`/api/cron/reconcile-payments`, `/api/cron/reconcile-sessions`), and Cashfree/LiveKit webhooks.
3. **`apps/admin-panel` (dev port `3001`, `.env.example` also lists `NEXT_PUBLIC_ADMIN_URL` at `3003`)** — RBAC-protected **Admin Panel** built primarily with `force-dynamic` Server Components, Server Actions (`actions.ts`), and 18 API routes (`/api/admin/*`, `/api/auth/*`, `/api/payouts/[id]`, `/api/teachers/[id]*`, `/api/health`).
4. **`apps/student-mobile`** — Native iOS/Android/Web student companion authenticating against `student-web` `/api/v1/*` via RS256 Bearer JWTs (`@repo/api-contracts` Zod schemas) and linking out to `student-web` / `teacher-web` (`WebLinks`) for registration, password reset, wallet top-ups, and legal/support pages.

### 1.3 Cross-Panel Architecture & Data Flow

- **Shared Database, Independent Deployments**: `teacher-web`, `student-web`, and `admin-panel` connect to the same PostgreSQL database via `@repo/database` (`db`) and the same Redis instance (`REDIS_URL`).
- **Cookie Isolation vs Shared Cryptographic Keys**:
  - Each web app uses isolated `httpOnly` cookie names (`lm_teacher_access_token` / `lm_teacher_refresh_token`, `lm_student_access_token` / `lm_student_refresh_token`, `lm_admin_access_token` / `lm_admin_refresh_token` + `lm_trusted_device`).
  - However, `teacher-web` and `student-web` share the same RSA keypair (`JWT_PRIVATE_KEY` / `JWT_PUBLIC_KEY`) and **both** use `issuer: "lm-auth"` and `audience: "lm-teacher-web"` (`apps/teacher-web/src/lib/tokens.ts`, `apps/student-web/src/lib/tokens.ts`). `admin-panel` uses `issuer: "lm-admin-panel"` and `audience: "lm-admin"` (`apps/admin-panel/src/lib/auth.ts`).
- **Student <-> Teacher Shared Underlying Data**:
  - Bookings (`Booking`), scheduled/live sessions (`ClassSession`), teacher availability/rates (`AvailabilitySlot`, `TeacherRate`), participant telemetry (`LiveParticipantSession`), billing/settlement (`SessionBilling`), coins (`CoinAccount`, `CoinTransaction`), chat (`ChatMessage`), and reviews (`Review`) are shared directly across panels.
  - Both panels share real-time video/whiteboard rooms via `@repo/classroom` and settlement/access/billing/booking handlers via `@repo/live-classes`.
- **Admin Operations Impacting Student & Teacher Panels**:
  - Teacher approval/rejection/suspension (`TeacherProfile.status`) in `admin-panel` controls student discovery (`/api/students/discover`) and teacher login/access.
  - Student status updates (`StudentProfile.status`) gate student access.
  - `PlatformSetting` updates (`COMMISSION_PCT`, `DEMO_CLASS_FEE`, `TEACHER_REGISTRATION_FEE`, `RECORDING_EXPIRY_DAYS`, `OUTREACH_MESSAGE_COIN_COST`, `COIN_TO_INR_RATE`) immediately change live pricing, settlement splits, and wallet economics across panels.
  - Admin manual coin adjustments (`POST /api/admin/users/[userId]/coins` -> `applyCoinAdjustment`) mutate `CoinAccount` and append `CoinTransaction` (`ADJUSTMENT`).
  - Admin Live Ops (`/live`, `POST /api/admin/live/rooms/[sessionId]/end` and `/kick`) directly terminate active LiveKit rooms or disconnect participants mid-class and trigger settlement.
  - Admin refunds (`POST /api/admin/payments/[orderId]/refund`) debit/refund via Cashfree and `@repo/live-classes`; GST invoice sync/resend/generation writes `Invoice` rows visible in student and teacher portals.
- **Global Data Fetching Across Modules**:
  - Client shells (`apps/teacher-web/src/lib/auth-client.tsx`, `apps/student-web/src/lib/auth-client.tsx`) wrap apps in `<AuthProvider>` calling `GET /api/auth/me` (and falling back to `/api/auth/refresh` via `fetchWithRefresh`).
  - `TopBar` polls `unread-count` independently on an interval, while `@repo/student-portal` (`NotificationsPanel`) and `AppShell` deduplicate unread-count state on `student-web` via `apps/student-web/src/lib/unread-notifications.ts`.
  - Portal screens fetch independently via `@repo/ui/useResource` + `@repo/ui/resource-cache` (`localStorage`/memory stale-while-revalidate caching) and `@repo/ui/useStickyState`.

---

## 2. Complete Monorepo Folder Structure

```text
Language_metrics/
├── .env.example                           # Documented env var keys (DB, Redis, JWT, OAuth, Cashfree, LiveKit, SMTP, Resend, S3, Sentry)
├── package.json                           # Root npm workspace ("apps/*", "packages/*") + scripts + overrides.vite
├── playwright.config.ts                   # Playwright E2E config targeting STUDENT_WEB_URL (default localhost:3002)
├── scripts/
│   └── check-structure.mjs                # CI guard blocking deprecated/duplicate files (PrismaClient, razorpay, etc.)
├── tooling/
│   ├── eslint/shared.mjs                  # Shared ESLint flat config (next + typescript + security + no-secrets)
│   └── typescript/next.json               # Shared Next.js TS compiler base config
├── .github/workflows/
│   ├── quality.yml                        # Workspace quality: prisma generate, check:structure, typecheck, test, lint, audit:web, test:payments
│   ├── security.yml                       # Gitleaks, Semgrep SAST, npm audit + OSV-scanner
│   ├── mobile-ci.yml                      # Typechecks @repo/api-contracts & student-mobile + validates app.json
│   ├── reconcile-payments.yml             # Scheduled cron every 10m -> student-web /api/cron/reconcile-payments
│   └── reconcile-sessions.yml             # Scheduled cron every 5m -> student-web /api/cron/reconcile-sessions
├── docs/
│   ├── architecture.md
│   └── repository-structure.md
├── apps/
│   ├── teacher-web/                       # Next.js 16 (:3000) — Public site, Auth, Teacher portal, legacy Student & Admin routes
│   │   ├── next.config.ts
│   │   └── src/
│   │       ├── app/                       # (public)/, teacher/, student/, admin/, live/, session/, login/, register/, api/ (75 routes)
│   │       ├── components/                # layout/, live/, schedule/, dashboard/, auth/, ui/, Analytics.tsx, ThemeProvider.tsx
│   │       ├── features/                  # auth/, home/, student/, teacher/, admin/ services & validators
│   │       ├── hooks/use-auth.ts
│   │       ├── lib/                       # auth, tokens, redis-session, api-cache, rate-limit, oauth, otp, email, storage, chat-*, sentry, api.ts
│   │       └── proxy.ts                   # Edge proxy: request-id, teacher/student/admin cookie routing, CSRF/CSP helpers
│   ├── student-web/                       # Next.js 16 (:3002) — Dedicated Student Portal + Mobile /api/v1 + Active Crons
│   │   ├── next.config.ts
│   │   ├── vercel.json                    # Daily fallback cron triggers (reconcile-sessions 00:00, reconcile-payments 00:05 UTC)
│   │   └── src/
│   │       ├── app/                       # (authenticated)/, login/, page.tsx, api/ (54 routes incl. /api/v1/* & /api/cron/*)
│   │       ├── components/                # layout/, live/, ui/, Analytics.tsx, ThemeProvider.tsx
│   │       ├── features/student/services/
│   │       ├── lib/                       # auth, auth-mobile, tokens, coin-service, discover-query, idempotency, redis-*, storage, unread-notifications, validation
│   │       ├── csp.ts                     # Content-Security-Policy directives (Report-Only)
│   │       └── proxy.ts                   # Matches /api/:path* — CORS & x-request-id
│   ├── admin-panel/                       # Next.js 16 (:3001 / :3003) — Standalone Admin & Live Ops Portal
│   │   ├── next.config.ts
│   │   └── src/
│   │       ├── app/                       # login/, (dashboard)/ (29 page/error/loading/layout files + 9 actions.ts), api/ (18 routes)
│   │       ├── components/                # coins/, dashboard/, invoices/, layout/, payouts/, Pagination.tsx, SearchInput.tsx
│   │       ├── hooks/useDebounce.ts
│   │       └── lib/                       # analytics, api-auth, audit, auth, auth-service, coin-adjustments, csrf, guards, password, permissions, rate-limit, rbac, redis-session, security, session, totp, validators
│   └── student-mobile/                    # Expo ~57 / React Native 0.86.3 student mobile client
│       ├── App.tsx
│       ├── app.json
│       ├── eas.json
│       └── src/                           # auth/, components/, config/, lib/, live/, screens/, theme/
└── packages/
    ├── api-contracts/                     # Shared Zod schemas & DTOs (auth, booking, chat, discovery, live, wallet)
    ├── auth/                              # Shared auth email, OAuth, JWT helpers, Redis session store, invoice email
    ├── classroom/                         # Shared LiveClassroom UI + Prejoin + Whiteboard (DataChannel) + LiveKit Shell
    ├── currency/                          # Static fallback + live Frankfurter FX rates & formatting
    ├── database/                          # Prisma schema (37 models), migrations, seed.mjs, db singleton, coin-ledger, db-alerts
    ├── languages/                         # 24 supported languages + CEFR levels metadata
    ├── live-classes/                      # Core business domain: booking, access, billing/settlement, LiveKit & Cashfree webhooks, refunds, recordings, invoices, cron locks
    ├── livekit/                           # LiveKit server/client wrappers, cost calculation, participant metering
    ├── logger/                            # Structured secret-redacting logger + ops alerts
    ├── student-portal/                    # Shared Student UI screens & config (`Dashboard`, `Discover`, `Classes`, `Chat`, `Wallet`, `Profile`, `Help`)
    └── ui/                                # Shared UI primitives + `useResource`, `resource-cache`, `useStickyState`, `cashfree`, `chat-send-error`, `StaleDataNotice`
```

---

## 3. Student Panel Module Inventory

### 3.1 Dedicated Web Student Panel (`apps/student-web`)
- **Shell & Auth State**: `apps/student-web/src/app/layout.tsx` wraps `<AuthProvider>` (`apps/student-web/src/lib/auth-client.tsx`) and `<ThemeProvider>`. Authenticated routes live under `apps/student-web/src/app/(authenticated)/layout.tsx`, configuring `@repo/student-portal` with `basePath=""` and `capabilities.reschedule = true` inside `apps/student-web/src/components/layout/AppShell.tsx`.
- **Shared Portal Screens (`@repo/student-portal`)**: `dashboard`, `discover`, `classes` (with rescheduling enabled), `chat`, `wallet` (Cashfree coin top-ups via `TopUpDialog` + GST invoice list/download), `profile` (currency preference, password change, deletion request), `faq`, `support` (complaints), `privacy`, `terms`.
- **App-Specific Pages**:
  - `apps/student-web/src/app/login/page.tsx`: Student login UI + Google OAuth entry.
  - `apps/student-web/src/app/(authenticated)/onboarding/page.tsx`: Student language/proficiency onboarding.
  - `apps/student-web/src/app/(authenticated)/notifications/page.tsx`: Notification inbox & read marking.
  - `apps/student-web/src/app/(authenticated)/recordings/page.tsx`: Class recording viewer & ₹99 recording unlock checkout via `@repo/ui/cashfree`.
  - `apps/student-web/src/app/(authenticated)/teacher/[id]/page.tsx`: Public-to-student tutor profile, rates (`@repo/currency`), reviews, and availability.
  - `apps/student-web/src/app/(authenticated)/teacher/[id]/book/page.tsx`: Slot & booking creation (`DEMO` / `HOURLY` / `COURSE`).
  - `apps/student-web/src/app/(authenticated)/live/[sessionId]/page.tsx`: Server wrapper rendering `apps/student-web/src/components/live/LiveClassroom.tsx` -> `@repo/classroom`.
- **Student Feature Service**: `apps/student-web/src/features/student/services/student-service.ts` (`StudentService.getProfile`).

### 3.2 Legacy Compatibility Student Portal (`apps/teacher-web/src/app/student/*`)
- Documented in `docs/repository-structure.md` as operational compatibility routes during migration to `student-web`.
- **Key Difference**: `apps/teacher-web/src/app/student/layout.tsx` configures `@repo/student-portal` with `basePath="/student"` and `reschedule={false}` (because `teacher-web` lacks `/api/students/classes/[id]/reschedule`).
- `apps/teacher-web/src/features/student/services/student-service.ts` is duplicated verbatim from `student-web`.

### 3.3 Mobile Student Client (`apps/student-mobile`)
- **Entry & Navigation**: `apps/student-mobile/App.tsx` renders `SafeAreaProvider` -> `ThemeProvider` -> `AuthProvider` (`apps/student-mobile/src/auth/AuthProvider.tsx`) -> state-driven `RootNavigator` (`restoring`, `offline`, `signed-out` `LoginScreen`, `signed-in` `MainScreen`).
- **Tabs (`MainScreen.tsx`)**:
  - `DiscoverScreen`: Paginated teacher browsing (`MobileApiClient.discoverTeachers`) + modal `BookingSheet` (hourly coin booking).
  - `ClassesScreen`: Upcoming/past sessions (`MobileApiClient.listClasses`) + native LiveKit join modal (`LiveClassScreen`) or external web fallback (`WebLinks.classroom`).
  - `WalletScreen`: Coin balance & transaction history (`MobileApiClient.getWalletBalance`) + GST invoices (`listInvoices`, `downloadInvoicePdf`) + external web top-up (`WebLinks.wallet`).
  - `ProfileScreen`: Read-only profile summary, theme toggle, external web links (`WebLinks.faq`, `support`, `terms`, `privacy`), and logout.
- **Native Live Classroom**: `apps/student-mobile/src/live/LiveClassScreen.tsx` dynamically `require()`s `@livekit/react-native` & `@livekit/react-native-webrtc` (graceful fallback in Expo Go / Web), joins room via `POST /api/v1/classes/[id]/token`, and polls `GET /api/v1/classes/[id]/meter`.

---

## 4. Teacher Panel Module Inventory (`apps/teacher-web`)

- **Public & Shared Entry Modules**:
  - `(public)/page.tsx` + `features/home/components/*` (14 animated Framer Motion marketing sections: `Hero`, `StatsBar`, `LanguageMarquee`, `HowItWorks`, `LiveClassExperience`, `TeacherTrust`, `Features`, `TeacherSpotlight`, `Pricing`, `CoinSystem`, `CTASection`, `VisionSection`, `FAQSection`, `Mission`).
  - Informational pages: `/about`, `/contact`, `/cookies`, `/faq`, `/privacy`, `/terms`, `/thank-you`, `/waitlist`, `/coming-soon`.
  - Auth & Verification flows: `/login` (+ `/login/teacher`, `/login/student`), `/register` (+ `/register/teacher` 4-step signup with document `FileUpload`, `/register/student`), `/forgot-password`, `/verify-email`, `/onboarding`, `/profile`.
- **Teacher Portal (`/teacher/*`, layout: `apps/teacher-web/src/app/teacher/layout.tsx` using `AppShell`)**:
  - `dashboard/page.tsx`: Metrics (`MetricCard`), upcoming schedule (`SessionRow`), quick session join (`@/lib/class-join`).
  - `schedule/page.tsx`: Interactive weekly calendar (`WeekGrid`), list view (`ListView`), availability manager (`AvailabilityEditor` — 491L), agenda sidebar (`ScheduleSidebar`).
  - `sessions/page.tsx`: Full session list, session details, live classroom join triggers.
  - `students/page.tsx`: Roster of students who booked classes with the teacher.
  - `chat/page.tsx`: Multi-thread student messaging UI with adaptive polling (`@/lib/chat-polling` -> `@repo/ui` / `@repo/student-portal` pattern), attachments (`@/components/ui/FileUpload` -> `/api/auth/upload`), persisted cache (`useStickyState`, `resource-cache`).
  - `earnings/page.tsx`: Payouts, net/gross earnings, coin wallet summary (`/api/teachers/earnings`, `/api/teachers/wallet`), and GST invoice listing/download (`/api/invoices`).
  - `profile/page.tsx`: Editable tutor profile, languages, rates by `BookingType` in `TeacherRate` (`@repo/currency`), verification status display.
  - `notifications/page.tsx`: Teacher notifications + mark-read (`PUT /api/teachers/notifications`).
  - `wallet/page.tsx`: Dedicated wallet/coin view/redirect wrapper.
  - `/live/[sessionId]/page.tsx`: Server page (`force-dynamic`) mounting `@/components/live/LiveClassroom` (`@repo/classroom`).
  - `/session/[bookingId]/page.tsx`: Resolves `ClassSession` by `bookingId` server-side via `db` and redirects to `/teacher/sessions`.
- **Teacher Backend Service Layer**:
  - `apps/teacher-web/src/features/teacher/services/teacher-service.ts` (`TeacherService`): profile updates, availability slots, rates, dashboard aggregations, students list, earnings, and legacy admin teacher verification methods.
  - `apps/teacher-web/src/features/auth/services/auth-service.ts` (`AuthService`): credential authentication, student/teacher registration transactions, document records, OTP tokens.

---

## 5. Admin Panel Module Inventory

### 5.1 Primary Standalone Admin Panel (`apps/admin-panel`)
- **Shell & Navigation (`apps/admin-panel/src/app/(dashboard)/layout.tsx`)**:
  - Server layout enforces `requireAdmin()`, then renders client `dashboard-client.tsx` comprising `PrimaryRail`, `ContextualNav`, `Sidebar`, `TopNav`, and `ThemeProvider`.
  - Navigation modules (`apps/admin-panel/src/components/layout/navigation.ts`) dynamically filter links by user permissions (`visibleModules`, `visibleContextLinks`).
- **RBAC & Security (`src/lib/permissions.ts`, `src/lib/rbac.ts`, `src/lib/guards.ts`, `src/lib/api-auth.ts`)**:
  - **`24` granular permissions** (`dashboard:view`, `teachers:view/manage`, `students:view/manage`, `languages:manage`, `courses:manage`, `classes:manage`, `payments:view/refund`, `coins:adjust`, `invoices:manage`, `payouts:manage`, `recordings:manage`, `complaints:manage`, `reviews:view/manage`, `coupons:manage`, `notifications:send`, `cms:manage`, `analytics:view`, `settings:manage`, `admin-users:manage`, `audit:view`).
  - **`5` role presets** (`SUPER_ADMIN`, `FINANCE_ADMIN`, `TEACHER_ADMIN`, `SUPPORT_ADMIN`, `CONTENT_ADMIN`).
- **Operational Modules (`(dashboard)/*`, all `force-dynamic` Server Components unless marked client)**:
  - **Dashboard (`/`)**: KPIs (`MetricCard`), 10-day revenue/activity SVG chart (`PlatformPulse` -> `PlatformPulseChart` using `framer-motion`), `ActionQueue`, `RecentActivity`, `SystemHealth` (`analytics.ts` with 60s `unstable_cache`).
  - **Teachers (`/teachers`, `/teachers/[id]`)**: Approval queue (`TeacherApprovalTable`), document approve/reject (`markDocumentStatus`), teacher status changes (`updateTeacherStatus` Server Action or `PATCH /api/teachers/[id]`, `POST /api/teachers/[id]/status`), payout creation (`createPayout`), wallet adjustment (`CoinWalletCard` + `CoinAdjustForm`), payout management (`TeacherPayoutCard`).
  - **Students (`/students`, `/students/[id]`)**: Paginated directory (`SearchInput`, `Pagination`), status toggling (`updateStudentStatus`), `CoinWalletCard` + `CoinAdjustForm`.
  - **Live Ops (`/live`, `LiveOpsClient.tsx`)**: Active LiveKit rooms monitor (`GET /api/admin/live/rooms`), forced room termination (`/end`), participant eviction (`/kick`), flagged session review queue (`/api/admin/live/review`), LiveKit egress/bandwidth cost summary (`/api/admin/live/costs`), 15s polling.
  - **Classes & Recordings (`/classes`, `/classes/[id]`, `/recordings`)**: Session inspector, status updates (`updateSessionStatus` Server Action), class recordings log.
  - **Payments, Invoices & Payouts (`/payments`, `/payments/[id]`, `/invoices`, `/payouts`)**: Order/payment ledger, Cashfree refunds (`POST /api/admin/payments/[orderId]/refund`), GST invoice sync/generate/resend/download (`InvoiceActions.tsx` -> `/api/admin/invoices/*` & `/api/admin/payments/[orderId]/invoice`), teacher payouts (`PATCH /api/payouts/[id]` + inline server action on `/payouts`).
  - **Platform Catalog & Content (`/languages`, `/courses`, `/coupons`, `/legal`, `/notifications`)**: Language/course CRUD Server Actions, coupons list, legal docs viewer, broadcast notification viewer.
  - **Moderation, Analytics & Governance (`/complaints`, `/complaints/[id]`, `/reviews`, `/analytics`, `/admin-users`, `/audit-logs`, `/security`, `/settings`, `/settings/change-password`)**: Complaint triage (`updateComplaintStatus`), review moderation, 6-card analytics metrics (`analytics/page.tsx`), admin invite + TOTP setup (`invite-admin-panel`), audit trail, `LoginAttempt`/`SecurityEvent` viewer, `PlatformSetting` updates (`updatePlatformSettings`), forced password change (`changePasswordAction`).

### 5.2 Legacy Admin Route (`apps/teacher-web`)
- `apps/teacher-web/src/app/admin/layout.tsx` + `apps/teacher-web/src/app/admin/dashboard/page.tsx` (`"use client"`, calls `authApi`, `teacherApi`, `adminApi` from `apps/teacher-web/src/lib/api.ts` using `axios` to hit `/api/admin/teachers` and `/api/admin/teachers/[id]`). Thin server service: `apps/teacher-web/src/features/admin/services/admin-service.ts`.

---

## 6. Complete Frontend Route Inventory

> **Note on Lazy Loading**: Across the entire codebase, **only one file** uses `next/dynamic` (`apps/teacher-web/src/components/layout/AppShell.tsx` lazily imports `CommandPalette`). All page components across `student-web`, `teacher-web`, and `admin-panel` are eagerly bundled with `hasLazy = false`.

### 6.1 `apps/student-web` Routes (18 Pages + Root Redirect + 3 Boundaries)

| Route Path | User Role | Page / File | Parent Layout | Components Used | API Dependencies | Lazy Loaded | Shared State |
|---|---|---|---|---|---|---|---|
| `/` | Public | `app/page.tsx` | `app/layout.tsx` | Server `redirect("/dashboard")` or `redirect("/login")` (reads `lm_student_access_token`) | Cookie verification (`@/lib/tokens`) | No | No |
| `/login` | Public | `app/login/page.tsx` | `app/layout.tsx` | `lucide-react`, `@repo/ui/PasswordInput` | `useAuth().login` -> `/api/auth/login` | No | `AuthProvider` (`useAuth`) |
| `/dashboard` | `STUDENT` | `app/(authenticated)/dashboard/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/student-portal` (`DashboardScreen`) | `/api/students/dashboard`, `/api/students/wallet` | No | `AuthProvider`, `@repo/ui/resource-cache` |
| `/discover` | `STUDENT` | `app/(authenticated)/discover/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/student-portal` (`DiscoverScreen`) | `/api/students/discover` | No | `AuthProvider`, `@repo/ui/resource-cache` |
| `/classes` | `STUDENT` | `app/(authenticated)/classes/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/student-portal` (`ClassesScreen`, `reschedule: true`) | `/api/students/classes`, `/cancel`, `/reschedule`, `/livekit-token` | No | `AuthProvider`, `@repo/ui/resource-cache` |
| `/chat` | `STUDENT` | `app/(authenticated)/chat/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/student-portal` (`ChatScreen`) | `/api/students/chat`, `/api/students/chat/[teacherId]` | No | `AuthProvider`, `@repo/ui/useStickyState` |
| `/wallet` | `STUDENT` | `app/(authenticated)/wallet/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/student-portal` (`WalletScreen`, `TopUpDialog`) | `/api/students/wallet`, `/api/students/payments/cashfree/*`, `/api/invoices*` | No | `AuthProvider`, `@repo/ui/resource-cache` |
| `/profile` | `STUDENT` | `app/(authenticated)/profile/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/student-portal` (`ProfileScreen`) | `/api/students/profile`, `/change-password`, `/request-deletion` | No | `AuthProvider`, `@repo/ui/resource-cache` |
| `/faq` | `STUDENT` | `app/(authenticated)/faq/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/student-portal` (`HelpScreen`) | None (static FAQ) | No | `AuthProvider` |
| `/support` | `STUDENT` | `app/(authenticated)/support/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/student-portal` (`SupportScreen`) | `/api/students/complaints` | No | `AuthProvider` |
| `/privacy` | `STUDENT` | `app/(authenticated)/privacy/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/student-portal` (`LegalScreen`) | None | No | `AuthProvider` |
| `/terms` | `STUDENT` | `app/(authenticated)/terms/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/student-portal` (`LegalScreen`) | None | No | `AuthProvider` |
| `/notifications` | `STUDENT` | `app/(authenticated)/notifications/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `Card`, `Button`, `StaleDataNotice` | `/api/students/notifications` | No | `AuthProvider`, `useResource`, `useStickyState` |
| `/onboarding` | `STUDENT` | `app/(authenticated)/onboarding/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `framer-motion`, `lucide-react`, `@/lib/languages` | `/api/students/profile` | No | `AuthProvider` (`useAuth`), `resource-cache` |
| `/recordings` | `STUDENT` | `app/(authenticated)/recordings/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `framer-motion`, `@repo/ui/cashfree`, `Button`, `Badge`, `StaleDataNotice` | `/api/students/recordings`, `/api/students/payments/cashfree/*`, `/api/students/wallet` | No | `AuthProvider`, `useResource`, `useStickyState`, `resource-cache` |
| `/teacher/[id]` | `STUDENT` | `app/(authenticated)/teacher/[id]/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/currency`, `StaleDataNotice` | `/api/students/teacher/[id]` | No | `AuthProvider`, `useResource` |
| `/teacher/[id]/book` | `STUDENT` | `app/(authenticated)/teacher/[id]/book/page.tsx` | `(authenticated)/layout.tsx` (`AppShell`) | `@repo/currency` | `/api/students/teacher/[id]`, `/api/students/wallet`, `/api/students/teacher/[id]/book` | No | `AuthProvider`, `useResource`, `resource-cache` |
| `/live/[sessionId]` | `STUDENT` | `app/(authenticated)/live/[sessionId]/page.tsx` (`force-dynamic`) | `(authenticated)/layout.tsx` (`AppShell`) | `@/components/live/LiveClassroom` (`@repo/classroom`) | `/api/live/token`, `/api/live/[sessionId]/{status,meter,end,recording}` | No | LiveKit Room Context |
| Error / Loading Boundaries | All | `loading.tsx`, `error.tsx`, `global-error.tsx`, `(authenticated)/loading.tsx` | — | — | None | No | No |

### 6.2 `apps/teacher-web` Routes (53 Pages + 4 Layouts + 3 Error/Loading Boundaries)

#### A. Public & Shared Auth Pages
| Route Path | User Role | Page / File | Parent Layout | Components Used | API Dependencies | Lazy Loaded | Shared State |
|---|---|---|---|---|---|---|---|
| `/` | Public | `(public)/page.tsx` | `(public)/layout.tsx` (`Navbar`, `Footer`) | 13 home `features/home/components/*` sections (`framer-motion`) | None | No | `ThemeProvider`, `CookieConsent` |
| `/about`, `/cookies`, `/privacy`, `/terms`, `/thank-you` | Public | `{about,cookies,privacy,terms,thank-you}/page.tsx` | Root `layout.tsx` | Static Server Components (`lucide-react`) | None | No | `ThemeProvider` |
| `/contact`, `/faq`, `/waitlist` | Public | `{contact,faq,waitlist}/page.tsx` | Root `layout.tsx` | Client interactive forms/accordions (`lucide-react`) | None verified | No | `ThemeProvider` |
| `/coming-soon` | Public / Auth | `coming-soon/page.tsx` | Root `layout.tsx` | `framer-motion`, `Logo` | `useAuth` -> `/api/auth/me` | No | `AuthProvider` |
| `/login` | Public | `login/page.tsx` | Root `layout.tsx` | `AuthLayout`, `framer-motion` | Role chooser links (`/login/student`, `/login/teacher`) | No | `AuthProvider` |
| `/login/student`, `/login/teacher` | Public | `login/{student,teacher}/page.tsx` | Root `layout.tsx` | `AuthLayout`, `OAuthErrorAlert`, `Input`, `PasswordInput`, `Button` | `useAuth().login` -> `/api/auth/login`, `/api/auth/oauth/google` | No | `AuthProvider` |
| `/register` | Public | `register/page.tsx` | Root `layout.tsx` | `AuthLayout`, `framer-motion` | Role chooser links | No | `AuthProvider` |
| `/register/student` | Public | `register/student/page.tsx` | Root `layout.tsx` | `AuthLayout`, `OAuthErrorAlert`, `Input`, `PasswordInput`, `Button` | `/api/auth/send-registration-otp`, `/verify-registration-otp`, `/register/student` | No | `AuthProvider` |
| `/register/teacher` | Public | `register/teacher/page.tsx` | Root `layout.tsx` | `AuthLayout`, `OAuthErrorAlert`, `FileUpload`, `Input`, `PasswordInput`, `Button` | `/api/auth/send-registration-otp`, `/verify-registration-otp`, `/auth/upload`, `/register/teacher` | No | `AuthProvider` |
| `/forgot-password` | Public | `forgot-password/page.tsx` | Root `layout.tsx` | `AuthLayout`, `Input`, `PasswordInput`, `Button` | `/api/auth/forgot-password/{send-otp,verify-otp,reset}` | No | `AuthProvider` |
| `/verify-email` | Public / Unverified | `verify-email/page.tsx` | Root `layout.tsx` | `AuthLayout`, `framer-motion`, `Input`, `Button` | `/api/auth/resend-verification`, `/api/auth/verify-email` | No | `AuthProvider` |
| `/onboarding` | `STUDENT` / `TEACHER` | `onboarding/page.tsx` | Root `layout.tsx` | `AuthLayout`, `FileUpload`, `framer-motion` | `/api/auth/me`, `/api/auth/onboarding` | No | `AuthProvider` |
| `/profile` | `STUDENT` / `TEACHER` | `profile/page.tsx` | Root `layout.tsx` | `Button`, `Input`, `framer-motion`, `@/lib/languages` | `/api/auth/profile` | No | `AuthProvider` |

#### B. Teacher Portal & Live Classroom (`/teacher/*`, `/live/*`, `/session/*`)
| Route Path | User Role | Page / File | Parent Layout | Components Used | API Dependencies | Lazy Loaded | Shared State |
|---|---|---|---|---|---|---|---|
| `/teacher/dashboard` | `TEACHER` | `teacher/dashboard/page.tsx` | `teacher/layout.tsx` (`AppShell`) | `MetricCard`, `SessionRow`, `StaleDataNotice`, `Button` | `/api/teachers/dashboard` (via `useResource`) | AppShell lazy-loads `CommandPalette` only | `AuthProvider`, `useResource` |
| `/teacher/schedule` | `TEACHER` | `teacher/schedule/page.tsx` | `teacher/layout.tsx` (`AppShell`) | `WeekGrid`, `ListView`, `AvailabilityEditor`, `ScheduleSidebar` | `/api/teachers/schedule`, `/api/teachers/settings` | No | `AuthProvider`, `useResource`, `useStickyState`, `resource-cache` |
| `/teacher/sessions` | `TEACHER` | `teacher/sessions/page.tsx` | `teacher/layout.tsx` (`AppShell`) | `Card`, `Button`, `Avatar`, `Badge`, `StaleDataNotice` | `/api/teachers/schedule` | No | `AuthProvider`, `useResource`, `useStickyState` |
| `/teacher/students` | `TEACHER` | `teacher/students/page.tsx` | `teacher/layout.tsx` (`AppShell`) | `Card`, `Button`, `Avatar`, `Badge`, `DashboardSkeleton`, `StaleDataNotice` | `/api/teachers/students` | No | `AuthProvider`, `useResource`, `useStickyState` |
| `/teacher/chat` | `TEACHER` | `teacher/chat/page.tsx` | `teacher/layout.tsx` (`AppShell`) | `framer-motion`, `Button`, `@repo/ui/chat-send-error`, `@/lib/chat-polling` | `/api/teachers/chat`, `/api/teachers/chat/[studentId]`, `/api/auth/upload` | No | `AuthProvider`, `useStickyState`, `resource-cache` |
| `/teacher/earnings` | `TEACHER` | `teacher/earnings/page.tsx` | `teacher/layout.tsx` (`AppShell`) | `Card`, `Badge`, `Button`, `DashboardSkeleton`, `StaleDataNotice` | `/api/teachers/earnings`, `/api/teachers/wallet`, `/api/invoices`, `/api/invoices/[id]/download` | No | `AuthProvider`, `useResource`, `useStickyState` |
| `/teacher/profile` | `TEACHER` | `teacher/profile/page.tsx` | `teacher/layout.tsx` (`AppShell`) | `Card`, `Button`, `Input`, `Badge`, `DashboardSkeleton`, `@repo/currency` | `/api/teachers/profile`, `/api/teachers/settings` | No | `AuthProvider`, `useResource`, `resource-cache` |
| `/teacher/notifications` | `TEACHER` | `teacher/notifications/page.tsx` | `teacher/layout.tsx` (`AppShell`) | `Card`, `Button`, `StaleDataNotice` | `/api/teachers/notifications` | No | `AuthProvider`, `useResource`, `useStickyState` |
| `/teacher/wallet` | `TEACHER` | `teacher/wallet/page.tsx` | `teacher/layout.tsx` (`AppShell`) | Wallet redirect/summary client page | Redirect / `/api/teachers/wallet` | No | `AuthProvider` |
| `/live/[sessionId]` | `TEACHER` / `STUDENT` | `live/[sessionId]/page.tsx` (`force-dynamic`) | Root `layout.tsx` | `@/components/live/LiveClassroom` (`@repo/classroom`) | `/api/live/token`, `/api/live/[sessionId]/{status,meter,end,recording}` | No | LiveKit Room Context |
| `/session/[bookingId]` | `TEACHER` / `STUDENT` | `session/[bookingId]/page.tsx` (`force-dynamic`) | Root `layout.tsx` | Server DB lookup -> `redirect("/teacher/sessions")` | Direct Prisma (`db`) | No | No |

#### C. Legacy Student & Legacy Admin Routes on `teacher-web`
- **Legacy Student Portal (`/student/*`)**: Mirror of `student-web`'s 16 authenticated routes under `apps/teacher-web/src/app/student/` (`dashboard`, `discover`, `classes` [`reschedule: false`], `chat`, `wallet`, `profile`, `faq`, `support`, `privacy`, `terms`, `notifications`, `onboarding`, `recordings`, `teacher/[id]`, `teacher/[id]/book`, `live/[sessionId]`). Layout: `student/layout.tsx` (`AppShell` + `@repo/student-portal` with `basePath="/student"`).
- **Legacy Admin Dashboard (`/admin/dashboard`)**: `apps/teacher-web/src/app/admin/dashboard/page.tsx` (`"use client"`, parent `admin/layout.tsx`) using `framer-motion`, `StatusBadge`, `useAuth()`, and `@/lib/api` (`adminApi`, `teacherApi`, `authApi` via `axios`) -> `/api/admin/teachers`, `/api/admin/teachers/[id]`.

### 6.3 `apps/admin-panel` Routes (29 Pages/Boundaries, Zero Lazy Loading)

| Route Path | User Role / Permission | Page / File | Parent Layout | Components Used | API / Server Action Dependencies | Lazy Loaded | Shared State |
|---|---|---|---|---|---|---|---|
| `/login` | Public | `app/login/page.tsx` | Root `app/layout.tsx` (`ThemeProvider`) | `login-form.tsx` | `loginAction`, `logoutAction` (`login/actions.ts`), `/api/auth/login` | No | CSRF cookie (`lm_csrf`) |
| `/` | `dashboard:view` | `(dashboard)/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` (`dashboard-client`) | `MetricCard`, `PlatformPulse` (`PlatformPulseChart`), `ActionQueue`, `RecentActivity`, `SystemHealth` | Direct Prisma via `analytics.ts` (`unstable_cache` 60s) | No | Server layout admin context |
| `/analytics` | `analytics:view` | `(dashboard)/analytics/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Metric summary cards (`lucide-react`) | Direct Prisma queries | No | — |
| `/teachers` | `teachers:view` | `(dashboard)/teachers/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | `SearchInput`, `Pagination`, `TeacherApprovalTable` | Direct Prisma (`teacherProfile`) | No | — |
| `/teachers/[id]` | `teachers:view` | `(dashboard)/teachers/[id]/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | `CoinWalletCard` (`CoinAdjustForm`), `TeacherPayoutCard` | Server Actions (`updateTeacherStatus`, `markDocumentStatus`, `createPayout`), `/api/admin/users/[userId]/coins`, `/api/payouts/[id]` | No | — |
| `/students` | `students:view` | `(dashboard)/students/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | `SearchInput`, `Pagination` | Direct Prisma (`studentProfile`) | No | — |
| `/students/[id]` | `students:view` | `(dashboard)/students/[id]/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | `CoinWalletCard` (`CoinAdjustForm`) | Server Action (`updateStudentStatus`), `/api/admin/users/[userId]/coins` | No | — |
| `/classes` | `classes:manage` | `(dashboard)/classes/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Server table | Direct Prisma (`classSession`) | No | — |
| `/classes/[id]` | `classes:manage` | `(dashboard)/classes/[id]/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Detail view | Server Action (`updateSessionStatus`) | No | — |
| `/live` | `classes:manage` | `(dashboard)/live/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | `LiveOpsClient.tsx` (`"use client"`) | `/api/admin/live/rooms`, `/end`, `/kick`, `/review`, `/costs` (15s poll) | No | Client state in `LiveOpsClient` |
| `/recordings` | `recordings:manage` | `(dashboard)/recordings/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Server list | Direct Prisma (`classSession`) | No | — |
| `/payments` | `payments:view` | `(dashboard)/payments/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | `Pagination` | Direct Prisma (`payment`, `paymentOrder`) | No | — |
| `/payments/[id]` | `payments:view` | `(dashboard)/payments/[id]/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | `InvoiceActions` (`PaymentInvoiceCard`) | `/api/admin/payments/[orderId]/invoice`, `/refund`, `/api/admin/invoices/*` | No | — |
| `/invoices` | `invoices:manage` | `(dashboard)/invoices/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | `InvoiceActions` (`SyncInvoicesButton`, `InvoiceRowActions`) | `/api/admin/invoices/sync`, `/[id]/resend`, `/[id]/download` | No | — |
| `/payouts` | `payouts:manage` | `(dashboard)/payouts/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Payout table + inline form | Inline `"use server"` `db.payout.update` (no `/api/payouts/[id]` call) | No | — |
| `/complaints` | `complaints:manage` | `(dashboard)/complaints/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | `SearchInput`, `Pagination` | Direct Prisma (`complaint`) | No | — |
| `/complaints/[id]` | `complaints:manage` | `(dashboard)/complaints/[id]/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Complaint detail form | Server Action (`updateComplaintStatus`) | No | — |
| `/reviews` | `reviews:view` | `(dashboard)/reviews/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Server list | Direct Prisma (`review`) | No | — |
| `/languages` | `languages:manage` | `(dashboard)/languages/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Language form/list | Server Actions (`addLanguage`, `toggleLanguageStatus`) | No | — |
| `/courses` | `courses:manage` | `(dashboard)/courses/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Course form/list | Server Actions (`addCourse`, `toggleCourseStatus`) | No | — |
| `/coupons` | `coupons:manage` | `(dashboard)/coupons/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Server list | Direct Prisma (`coupon`) | No | — |
| `/notifications` | `notifications:send` | `(dashboard)/notifications/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Server list | Direct Prisma (`notification`) | No | — |
| `/legal` | `cms:manage` | `(dashboard)/legal/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Static/CMS view | `requireAdmin` / `requirePermission` | No | — |
| `/admin-users` | `admin-users:manage` | `(dashboard)/admin-users/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | `invite-admin-panel.tsx` | Server Action (`inviteAdminAction`) | No | — |
| `/audit-logs` | `audit:view` | `(dashboard)/audit-logs/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Server log table | Direct Prisma (`adminAuditLog`) | No | — |
| `/security` | `audit:view` / Admin | `(dashboard)/security/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Server tables | Direct Prisma (`loginAttempt`, `securityEvent`) | No | — |
| `/settings` | `settings:manage` | `(dashboard)/settings/page.tsx` (`force-dynamic`) | `(dashboard)/layout.tsx` | Key-value form | Server Action (`updatePlatformSettings`) | No | — |
| `/settings/change-password` | Active Admin | `(dashboard)/settings/change-password/page.tsx` (`"use client"`) | `(dashboard)/layout.tsx` | Password change form | Server Action (`changePasswordAction`) | No | — |
| Boundaries | All | `loading.tsx`, `error.tsx`, `global-error.tsx`, `not-found.tsx`, `analytics/error.tsx` | — | — | None | No | — |

### 6.4 `apps/student-mobile` Views (`App.tsx` + `MainScreen.tsx`)

- **State Views (`App.tsx`)**: `RestoringScreen`, `OfflineScreen`, `LoginScreen` (calls `AuthProvider.signIn` -> `POST /api/v1/auth/mobile/login`; external links `WebLinks.forgotPassword`, `WebLinks.register`), `MainScreen`.
- **Authenticated Tabs (`MainScreen.tsx`, `STUDENT` role)**: `DiscoverScreen` (`GET /api/v1/teachers` + modal `BookingSheet` -> `POST /api/v1/bookings`), `ClassesScreen` (`GET /api/v1/classes` + `LiveClassScreen` -> `POST /api/v1/classes/[id]/token`, `GET /api/v1/classes/[id]/meter`), `WalletScreen` (`GET /api/v1/wallet/balance`, `GET /api/v1/invoices`, `GET /api/v1/invoices/[id]/download`, external `WebLinks.wallet`), `ProfileScreen` (`GET /api/v1/me`, `POST /api/v1/auth/mobile/logout`, external `WebLinks.{faq,support,terms,privacy}`). Lazy loaded: No (`LiveClassScreen` uses runtime `require()` for native LiveKit module). Shared state: `AuthProvider` (`SecureStore` tokens), `ThemeProvider`.

---

## 7. Backend API & Server Action Inventory

### 7.1 `apps/student-web` API Routes (`54` Route Files)

#### A. Mobile Bearer API (`/api/v1/*`)
| Method | Endpoint | Handler File | Shared Services / Helpers | DB Models Accessed | Expected Role / Auth | Main Purpose |
|---|---|---|---|---|---|---|
| `POST` | `/api/v1/auth/mobile/login` | `api/v1/auth/mobile/login/route.ts` | `@/lib/tokens`, `@/lib/redis-session`, `@/lib/rate-limit`, `bcryptjs`, `@repo/api-contracts` | `User` | Public (`STUDENT` enforced) | Authenticate mobile student, issue RS256 access + refresh JWTs |
| `POST` | `/api/v1/auth/mobile/refresh` | `api/v1/auth/mobile/refresh/route.ts` | `@/lib/tokens`, `@/lib/redis-session`, `@/lib/rate-limit`, `@repo/api-contracts` | `User` | Refresh token (`STUDENT`) | Strict refresh rotation (no 15s grace window) |
| `POST` | `/api/v1/auth/mobile/logout` | `api/v1/auth/mobile/logout/route.ts` | `@/lib/tokens`, `@/lib/redis-session`, `@repo/api-contracts` | None (Redis) | Refresh token | Revoke Redis refresh session |
| `GET` | `/api/v1/me` | `api/v1/me/route.ts` | `@/lib/auth-mobile`, `@repo/api-contracts` | `User`, `StudentProfile`, `CoinTransaction` | `STUDENT` (`requireMobileAuth`) | Student profile + summed coin balance |
| `GET` | `/api/v1/teachers` | `api/v1/teachers/route.ts` | `@repo/api-contracts` | `TeacherProfile` | Public / Optional Bearer | Paginated teacher discovery list |
| `POST` | `/api/v1/bookings` | `api/v1/bookings/route.ts` | `@/lib/auth-mobile`, `@repo/live-classes`, `@/lib/rate-limit`, `@repo/api-contracts` | `TeacherProfile`, `Booking`, `ClassSession` (+ `CoinAccount`/`CoinTransaction` via `@repo/live-classes`) | `STUDENT` (`requireMobileAuth`) | Create booking with coin hold |
| `GET` | `/api/v1/classes` | `api/v1/classes/route.ts` | `@/lib/auth-mobile`, `@repo/api-contracts` | `Booking` | `STUDENT` (`requireMobileAuth`) | List student upcoming/past classes |
| `POST` | `/api/v1/classes/[id]/token` | `api/v1/classes/[id]/token/route.ts` | `@/lib/auth-mobile`, `@repo/live-classes` (`handleTokenRequest`), `@repo/api-contracts` | Via `@repo/live-classes` | `STUDENT` (`requireMobileAuth`) | Mint LiveKit room token |
| `GET` | `/api/v1/classes/[id]/meter` | `api/v1/classes/[id]/meter/route.ts` | `@/lib/auth-mobile`, `@repo/live-classes` (`handleMeter`) | Via `@repo/live-classes` | `STUDENT` (`requireMobileAuth`) | Live session metering/billing status |
| `GET` | `/api/v1/wallet/balance` | `api/v1/wallet/balance/route.ts` | `@/lib/auth-mobile`, `@/lib/coin-service`, `@repo/api-contracts` | `CoinAccount` | `STUDENT` (`requireMobileAuth`) | Student spendable/held coin balance |
| `GET` | `/api/v1/invoices` | `api/v1/invoices/route.ts` | `@/lib/auth-mobile`, `@repo/live-classes`, `@/lib/rate-limit` | `Invoice` | `STUDENT` (`requireMobileAuth`) | Paginated student invoices |
| `GET` | `/api/v1/invoices/[id]/download` | `api/v1/invoices/[id]/download/route.ts` | `@/lib/auth-mobile`, `@repo/live-classes`, `@/lib/rate-limit` | `Invoice` | `STUDENT` (`requireMobileAuth`) | Signed/streamed PDF invoice download |

#### B. Student Web Cookie API, Auth, Live, Payments, Webhooks & Crons
| Method | Endpoint | Handler File | Shared Services / Helpers | DB Models Accessed | Expected Role / Auth | Main Purpose |
|---|---|---|---|---|---|---|
| `POST` | `/api/auth/login` | `api/auth/login/route.ts` | `@/lib/tokens`, `@/lib/redis-session`, `@/lib/rate-limit`, `@/lib/login-lockout`, `bcryptjs` | `User` | Public | Set `lm_student_*` httpOnly cookies |
| `POST` | `/api/auth/logout` | `api/auth/logout/route.ts` | `@/lib/tokens`, `@/lib/redis-session`, `@/lib/rate-limit` | None (Redis) | Authenticated | Revoke session & clear cookies |
| `GET` | `/api/auth/me` | `api/auth/me/route.ts` | `@/lib/tokens`, `@/lib/api-cache` | `User`, `StudentProfile` | `lm_student_access_token` | Return student user (30s cache) |
| `POST` / `GET` | `/api/auth/refresh`, `/api/auth/silent-refresh` | `api/auth/{refresh,silent-refresh}/route.ts` | `@/lib/tokens`, `@/lib/redis-session` (`rotateRefreshSessionWithGrace`) | `User` | Refresh cookie (`STUDENT`) | 15s-grace Redis token rotation |
| `GET` | `/api/coins/balance` | `api/coins/balance/route.ts` | `@/lib/auth`, `@/lib/coin-service` | `CoinAccount` | `STUDENT` | Return coin balance |
| `GET` | `/api/students/me` | `api/students/me/route.ts` | `@/lib/auth`, `StudentService` | `StudentProfile`, `User` | `STUDENT` | Full student profile |
| `GET` | `/api/students/dashboard` | `api/students/dashboard/route.ts` | `@/lib/auth`, `@repo/live-classes` | `StudentProfile`, `Booking`, `CoinTransaction` | `requireAuth(request)` (any verified user!) | Dashboard stats & upcoming classes |
| `GET` | `/api/students/discover` | `api/students/discover/route.ts` | `@/lib/auth`, `@/lib/discover-query`, `@/lib/api-cache`, `@repo/currency`, `@repo/live-classes` | `StudentProfile`, `TeacherProfile` | `STUDENT` | Filtered tutor discovery + FX rates |
| `GET` | `/api/students/teacher/[id]` | `api/students/teacher/[id]/route.ts` | `@/lib/auth`, `@repo/live-classes`, `@repo/currency` | `TeacherProfile`, `StudentProfile` | `STUDENT` | Tutor profile, rates, availability, reviews |
| `POST` | `/api/students/teacher/[id]/book` | `api/students/teacher/[id]/book/route.ts` | `@/lib/auth`, `@repo/live-classes`, `@repo/database`, `@/lib/api-cache`, `@/lib/rate-limit` | Via `@repo/live-classes` (`Booking`, `ClassSession`, `CoinAccount`, etc.) | `STUDENT` | Book `DEMO` / `HOURLY` / `COURSE` class |
| `GET` | `/api/students/classes` | `api/students/classes/route.ts` | `@/lib/auth`, `@repo/live-classes`, `@/lib/validation` | `Booking` (+ sessions/reviews) | `STUDENT` | Student booked classes list |
| `POST` | `/api/students/classes/[id]/cancel` | `api/students/classes/[id]/cancel/route.ts` | `@/lib/auth`, `@repo/live-classes`, `@/lib/rate-limit` | `Booking` | `STUDENT` | Cancel booking & release/refund hold |
| `POST` | `/api/students/classes/[id]/reschedule` | `api/students/classes/[id]/reschedule/route.ts` | `@/lib/auth`, `@repo/live-classes`, `@/lib/api-cache` | Via `@repo/live-classes` | `STUDENT` | Reschedule session (exclusive to `student-web`) |
| `POST` | `/api/students/classes/[id]/livekit-token` | `api/students/classes/[id]/livekit-token/route.ts` | `@/lib/auth`, `@repo/live-classes` (`handleTokenRequest`) | Via `@repo/live-classes` | `STUDENT` / `TEACHER` / `ADMIN` | Issue LiveKit join token |
| `GET` | `/api/students/chat` | `api/students/chat/route.ts` | `@/lib/auth`, `@/lib/chat-threads`, `@/lib/sanitize` | `Booking`, `TeacherProfile`, `ChatMessage` | `STUDENT` | Chat threads list |
| `GET` / `POST` | `/api/students/chat/[teacherId]` | `api/students/chat/[teacherId]/route.ts` | `@/lib/auth`, `@/lib/chat-messages`, `@/lib/storage`, `@/lib/rate-limit` | `TeacherProfile`, `Booking`, `ChatMessage` | `STUDENT` | Cursor-paginated messages & attachment upload |
| `GET` / `PUT` | `/api/students/profile` | `api/students/profile/route.ts` | `@/lib/auth`, `@/lib/validation`, `@/lib/rate-limit` | `StudentProfile` | `STUDENT` | Read/update student profile |
| `POST` | `/api/students/profile/change-password` | `api/students/profile/change-password/route.ts` | `@/lib/auth`, `bcryptjs`, `@/lib/redis-session`, `@/lib/rate-limit` | `User` | `STUDENT` | Change password + revoke Redis refresh sessions |
| `POST` | `/api/students/profile/request-deletion` | `api/students/profile/request-deletion/route.ts` | `@/lib/auth`, `@/lib/redis-session`, `@/lib/rate-limit` | `Booking`, `StudentProfile` | `STUDENT` | Request account deletion |
| `GET` | `/api/students/wallet` | `api/students/wallet/route.ts` | `@/lib/auth`, `@repo/database` | `CoinTransaction`, `CoinAccount` | `STUDENT` | Wallet balance + paginated transactions |
| `POST` | `/api/students/payments/cashfree/order` | `api/students/payments/cashfree/order/route.ts` | `@/lib/auth`, `@repo/live-classes`, `@/lib/rate-limit`, `@repo/logger/ops-alert` | Via `@repo/live-classes` (`PaymentOrder`) | `STUDENT` | Create Cashfree coin top-up order |
| `POST` | `/api/students/payments/cashfree/verify` | `api/students/payments/cashfree/verify/route.ts` | `@/lib/auth`, `@repo/live-classes`, `@repo/logger/ops-alert` | Via `@repo/live-classes` | `STUDENT` | Verify Cashfree coin order & credit coins |
| `POST` | `/api/payments/create-order` | `api/payments/create-order/route.ts` | `@/lib/auth`, `@repo/live-classes`, `@repo/api-contracts`, `@repo/logger/ops-alert` | Via `@repo/live-classes` | `STUDENT` | Create Cashfree order (`BOOKING` / `RECORDING` / `COINS`) |
| `POST` | `/api/payments/verify-payment` | `api/payments/verify-payment/route.ts` | `@/lib/auth`, `@repo/live-classes`, `@repo/logger/ops-alert` | Via `@repo/live-classes` | `STUDENT` | Verify Cashfree payment & settle |
| `GET` | `/api/invoices` & `/api/invoices/[id]/download` | `api/invoices/{,/[id]/download}/route.ts` | `@/lib/auth`, `@repo/live-classes`, `@/lib/rate-limit` | `Invoice` | `STUDENT` / `TEACHER` / `ADMIN` | List & download GST invoices |
| `GET` | `/api/students/recordings` | `api/students/recordings/route.ts` | `@/lib/auth` | `ClassSession` | `STUDENT` | List student recordings & unlock status |
| `GET` / `PUT` / `POST` | `/api/students/notifications` & `/unread-count` | `api/students/notifications{,/unread-count}/route.ts` | `@/lib/auth`, `@/lib/validation`, `@/lib/rate-limit` | `Notification` | `STUDENT` | Read/mark-read notifications |
| `GET` / `POST` | `/api/students/complaints` | `api/students/complaints/route.ts` | `@/lib/auth`, `@/lib/validation`, `@/lib/rate-limit` | `Complaint` | `STUDENT` | File/view support tickets |
| `POST` | `/api/students/device-tokens` | `api/students/device-tokens/route.ts` | `@/lib/auth`, `@/lib/validation`, `@/lib/rate-limit` | `DeviceToken` | `STUDENT` | Register push device token |
| `POST` | `/api/live/token` | `api/live/token/route.ts` | `@/lib/auth`, `@repo/live-classes` (`handleTokenRequest`), `@/lib/rate-limit` | Via `@repo/live-classes` | `STUDENT` / `TEACHER` / `ADMIN` | Mint LiveKit room token |
| `GET` | `/api/live/[sessionId]/status`, `/meter` | `api/live/[sessionId]/{status,meter}/route.ts` | `@/lib/auth`, `@repo/live-classes` | Via `@repo/live-classes` | `STUDENT` / `TEACHER` / `ADMIN` | Session status & live coin/time meter |
| `POST` / `DELETE` | `/api/live/[sessionId]/end`, `/recording` | `api/live/[sessionId]/{end,recording}/route.ts` | `@/lib/auth`, `@repo/live-classes` | Via `@repo/live-classes` | `TEACHER` / `ADMIN` | End class or start/stop recording egress |
| `POST` | `/api/webhooks/cashfree` | `api/webhooks/cashfree/route.ts` | `@repo/live-classes` (`handleCashfreeWebhook`), `@repo/logger/ops-alert` | `WebhookEvent`, `PaymentOrder`, `Payment`, `CoinAccount`, `Invoice` | Cashfree HMAC signature | Async payment settlement |
| `POST` | `/api/webhooks/livekit` | `api/webhooks/livekit/route.ts` | `@repo/live-classes` (`handleLiveKitWebhook`), `@repo/livekit` | `WebhookEvent`, `ClassSession`, `LiveParticipantSession`, `SessionBilling`, `LiveKitUsageDaily` | LiveKit signed webhook | Join/leave metering, room finished settlement, egress updates |
| `GET` | `/api/cron/reconcile-payments`, `/reconcile-sessions` | `api/cron/reconcile-{payments,sessions}/route.ts` | `@repo/live-classes` (`withCronLock`, `reconcile*`), `@repo/logger/ops-alert` | `PaymentOrder`, `ClassSession`, `SessionBilling`, etc. | `Bearer <CRON_SECRET>` (`timingSafeEqual`) | Active cron sweeps (45s sweep budget, `maxDuration=60`) |
| `GET` | `/api/health` | `api/health/route.ts` | `@/lib/db`, `@/lib/redis-session` | `SELECT 1` | Public | DB + Redis readiness probe |

### 7.2 `apps/teacher-web` API Routes (`75` Route Files)

- **Shared Student / Live / Payment / Invoice / Webhook Endpoints**: Mirrors `student-web`'s `/api/students/*` (except `/api/students/classes/[id]/reschedule` and `/api/coins/balance` and `/api/v1/*` which do **not** exist on `teacher-web`), `/api/live/*`, `/api/payments/*`, `/api/invoices*`, `/api/webhooks/{cashfree,livekit}`, and `/api/health`, authenticating against `lm_teacher_access_token`.
- **Cron Deprecation Stubs**: `GET /api/cron/reconcile-payments` and `GET /api/cron/reconcile-sessions` return **`410 Gone`** (`{ message: "Cron jobs run on student-web.", moved_to: "student-web" }`).
- **Auth & Verification Endpoints (`/api/auth/*`)**:

| Method | Endpoint | Handler File | Shared Services / Helpers | DB Models Accessed | Expected Role / Auth | Main Purpose |
|---|---|---|---|---|---|---|
| `GET` | `/api/auth/check-email` | `api/auth/check-email/route.ts` | `@/lib/rate-limit`, `@/features/auth/validators/auth` | `User` (via `db`) | Public | Check email availability |
| `POST` | `/api/auth/send-registration-otp`, `/verify-registration-otp` | `api/auth/{send,verify}-registration-otp/route.ts` | `@/lib/otp`, `@/lib/email`, `@/lib/memory-otp-store`, `@/lib/redis-client`, `@/lib/rate-limit` | `User` | Public | Pre-signup OTP send & verify |
| `POST` | `/api/auth/register/student`, `/register/teacher` | `api/auth/register/{student,teacher}/route.ts` | `AuthService`, `@/lib/tokens`, `@/lib/redis-session`, `@/lib/email`, `bcryptjs` | `User`, `StudentProfile` / `TeacherProfile`, `TeacherDocument`, `CoinAccount` | Public | Create user, profile & set cookies |
| `POST` | `/api/auth/login`, `/logout`, `/refresh`, `/silent-refresh` | `api/auth/{login,logout,refresh,silent-refresh}/route.ts` | `AuthService`, `@/lib/tokens`, `@/lib/redis-session`, `@/lib/login-lockout`, `@/lib/rate-limit` | `User` | Public / Refresh cookie | Login, logout, 15s-grace token rotation |
| `GET` | `/api/auth/me` | `api/auth/me/route.ts` | `@/lib/tokens`, `@/lib/api-cache` | `User`, `StudentProfile`, `TeacherProfile` (`$queryRaw` single JOIN) | `lm_teacher_access_token` | Return authenticated profile (30s cache) |
| `GET` | `/api/auth/oauth/google`, `/oauth/callback/google` | `api/auth/oauth/{google,callback/google}/route.ts` | `@/lib/oauth`, `@/lib/tokens`, `@/lib/redis-session` | `OAuthAccount`, `User`, `StudentProfile`, `TeacherProfile` | Public OAuth callback | Google OAuth sign-in / account linking |
| `POST` | `/api/auth/onboarding` | `api/auth/onboarding/route.ts` | `@/lib/tokens`, `@/lib/languages`, `@/features/auth/validators/auth` | `StudentProfile`, `TeacherProfile` | `STUDENT` / `TEACHER` | Complete post-OAuth onboarding |
| `GET` / `PATCH` | `/api/auth/profile` | `api/auth/profile/route.ts` | `@/lib/tokens` | `User`, `StudentProfile`, `TeacherProfile` | `STUDENT` / `TEACHER` | General profile read/update |
| `POST` | `/api/auth/date-of-birth` | `api/auth/date-of-birth/route.ts` | `@/lib/auth`, `@/features/auth/validators/auth` | `TeacherProfile`, `StudentProfile` | `STUDENT` / `TEACHER` | Backfill legacy missing DOB |
| `POST` / `GET` | `/api/auth/verify-email`, `/resend-verification`, `/send-otp`, `/verify-otp` | `api/auth/{verify-email,resend-verification,send-otp,verify-otp}/route.ts` | `@/lib/otp`, `@/lib/email`, `@/lib/zoho-mailer`, `@/lib/redis-client`, `@/lib/rate-limit` | `User`, `EmailVerificationCode` | Public / Auth | Verify email link or OTP |
| `POST` | `/api/auth/forgot-password/{send-otp,verify-otp,reset}` | `api/auth/forgot-password/*/route.ts` | `@/lib/otp`, `@/lib/email`, `@/lib/tokens` (`signResetSessionToken`), `@/lib/redis-session`, `bcryptjs` | `User` | Public | 3-step OTP password reset & revoke all sessions |
| `POST` | `/api/auth/upload` | `api/auth/upload/route.ts` | `@/lib/storage`, `@/lib/tokens`, `@/lib/rate-limit` | None (Storage) | Authenticated / Rate-limited | Upload teacher docs / chat media to S3 / Supabase / local |

- **Teacher Domain & Admin Legacy Endpoints (`/api/teachers/*`, `/api/admin/*`, `/api/admins/me`, `/api/monitoring`)**:

| Method | Endpoint | Handler File | Shared Services / Helpers | DB Models Accessed | Expected Role / Auth | Main Purpose |
|---|---|---|---|---|---|---|
| `GET` | `/api/teachers/me`, `/dashboard`, `/earnings`, `/students` | `api/teachers/{me,dashboard,earnings,students}/route.ts` | `TeacherService`, `@/lib/auth` | `TeacherProfile`, `Booking`, `ClassSession`, `Payout`, `Review` | `TEACHER` | Teacher portal summary & lists |
| `GET` / `PUT` | `/api/teachers/profile`, `/settings` | `api/teachers/{profile,settings}/route.ts` | `TeacherService`, `@repo/currency`, `@repo/live-classes` | `TeacherProfile`, `AvailabilitySlot`, `TeacherRate` | `TEACHER` | Update bio, availability, rates & currency |
| `GET` | `/api/teachers/schedule` | `api/teachers/schedule/route.ts` | `@/lib/auth`, `@repo/live-classes` | `Booking` (+ sessions & student) | `TEACHER` | Upcoming & past schedule |
| `GET` | `/api/teachers/wallet` | `api/teachers/wallet/route.ts` | `@/lib/auth`, `@repo/database` | `CoinTransaction`, `CoinAccount` | `TEACHER` | Teacher coin balance & transactions |
| `GET` / `POST` | `/api/teachers/chat`, `/api/teachers/chat/[studentId]` | `api/teachers/chat{,/[studentId]}/route.ts` | `@/lib/chat-threads`, `@/lib/chat-messages`, `@/lib/chat-access`, `@/lib/storage`, `@repo/api-contracts` | `Booking`, `StudentProfile`, `ChatMessage` | `TEACHER` | Student message threads & chat |
| `GET` / `PUT` / `POST` | `/api/teachers/notifications`, `/unread-count` | `api/teachers/notifications{,/unread-count}/route.ts` | `TeacherService`, `@/lib/auth` | `Notification` | `TEACHER` | Read/mark-read notifications |
| `POST` | `/api/teachers/session/token` | `api/teachers/session/token/route.ts` | `@repo/live-classes` (`handleTokenRequest`), `@repo/livekit` | Via `@repo/live-classes` | `TEACHER` / `ADMIN` | LiveKit token minting |
| `GET` / `PATCH` | `/api/admin/teachers`, `/api/admin/teachers/[id]` | `api/admin/teachers{,/[id]}/route.ts` | `TeacherService`, `@/lib/auth` | `TeacherProfile` | `ADMIN` (`lm_teacher_access_token`) | Legacy teacher approval queue (no `AdminAuditLog`) |
| `GET` | `/api/admins/me` | `api/admins/me/route.ts` | `AdminService`, `@/lib/auth` | `User` | `ADMIN` | Legacy admin profile lookup |
| `GET` | `/api/monitoring` | `api/monitoring/route.ts` | `@/lib/redis-client`, `@repo/logger` | `StudentProfile`, `TeacherProfile`, `Booking` | `Bearer <MONITORING_API_KEY>` (`timingSafeEqual`) | Production health & aggregate counts |

### 7.3 `apps/admin-panel` API Routes (`18` Route Files) & Server Actions (`9` `actions.ts` Files + 1 Inline Action)

#### A. Admin API Route Handlers
| Method | Endpoint | Handler File | Helpers / Services | DB Models Accessed | Permission (`requireApiAdmin`) | Main Purpose |
|---|---|---|---|---|---|---|
| `POST` | `/api/auth/login` | `api/auth/login/route.ts` | `authenticateAdmin` (`@/lib/auth-service`) | `AdminUser`, `LoginAttempt`, `SecurityEvent`, `AdminAuditLog` | Public (rate-limited + TOTP) | Admin login + 2FA + trusted device |
| `POST` | `/api/auth/logout` | `api/auth/logout/route.ts` | `@/lib/session`, `@/lib/audit` | `AdminAuditLog` | Authenticated admin | Destroy cookies & Redis refresh session |
| `GET` / `POST` | `/api/auth/refresh` | `api/auth/refresh/route.ts` | `@/lib/auth`, `@/lib/redis-session` | `AdminUser` | `lm_admin_refresh_token` | Rotate admin RS256 session with grace |
| `GET` | `/api/health` | `api/health/route.ts` | `@repo/database`, `@/lib/redis-session` | `SELECT 1` | Public | DB + Redis readiness |
| `PATCH` / `POST` | `/api/teachers/[id]`, `/api/teachers/[id]/status` | `api/teachers/[id]{,/status}/route.ts` | `@/lib/audit`, `@/lib/validators`, `@/lib/session` | `TeacherProfile`, `AdminAuditLog` | `teachers:manage` | Update teacher verification status + audit |
| `PATCH` | `/api/payouts/[id]` | `api/payouts/[id]/route.ts` | `@/lib/audit`, `@/lib/validators` | `Payout`, `AdminAuditLog` | `payouts:manage` | Update payout status + audit |
| `POST` | `/api/admin/users/[userId]/coins` | `api/admin/users/[userId]/coins/route.ts` | `assertSameOrigin`, `@/lib/coin-adjustments` (`applyCoinAdjustment`) | `CoinAccount`, `CoinTransaction`, `AdminAuditLog` (via `@repo/database`) | `coins:adjust` | Advisory-locked manual coin credit/debit (50k daily cap) |
| `POST` | `/api/admin/payments/[orderId]/refund` | `api/admin/payments/[orderId]/refund/route.ts` | `@repo/live-classes` (`refundPaymentOrder`), `@/lib/audit` | `PaymentOrder`, `Payment`, `CoinAccount`, `AdminAuditLog` | `payments:refund` | Cashfree refund + ledger/audit update |
| `POST` | `/api/admin/payments/[orderId]/invoice` | `api/admin/payments/[orderId]/invoice/route.ts` | `@repo/live-classes`, `@/lib/audit`, `@/lib/rate-limit` | `Invoice`, `AdminAuditLog` | `invoices:manage` | Issue GST invoice for payment |
| `POST` | `/api/admin/invoices/sync`, `/[id]/resend` | `api/admin/invoices/{sync,[id]/resend}/route.ts` | `@repo/live-classes`, `@/lib/audit`, `@/lib/rate-limit` | `Invoice`, `AdminAuditLog` | `invoices:manage` | Sync missing invoices or resend invoice email |
| `GET` | `/api/admin/invoices/[id]/download` | `api/admin/invoices/[id]/download/route.ts` | `@repo/live-classes`, `@/lib/rate-limit` | `Invoice` | `invoices:manage` | Download invoice PDF |
| `GET` | `/api/admin/live/rooms` | `api/admin/live/rooms/route.ts` | `@repo/live-classes`, `@repo/livekit` | `ClassSession` (+ LiveKit room API) | `classes:manage` | List live active rooms |
| `POST` | `/api/admin/live/rooms/[sessionId]/end`, `/kick` | `api/admin/live/rooms/[sessionId]/{end,kick}/route.ts` | `@repo/live-classes` | `ClassSession`, `SessionBilling` (+ LiveKit) | `classes:manage` | Terminate live room or kick participant |
| `GET` | `/api/admin/live/review` | `api/admin/live/review/route.ts` | `@repo/live-classes`, `@repo/database` | `SessionBilling` | `classes:manage` | List sessions flagged `requiresReview` |
| `GET` | `/api/admin/live/costs` | `api/admin/live/costs/route.ts` | `@repo/live-classes`, `@repo/livekit`, `@repo/database` | `LiveKitUsageDaily` | `analytics:view` | LiveKit usage & cost analytics |

#### B. Admin Server Actions (`"use server"`)
- `login/actions.ts`: `loginAction`, `logoutAction` (`authenticateAdmin` + `auditLog`).
- `(dashboard)/admin-users/actions.ts`: `inviteAdminAction` (`requireAdmin()`, creates `User` + `AdminUser`, writes `AdminAuditLog`).
- `(dashboard)/teachers/[id]/actions.ts`: `updateTeacherStatus`, `markDocumentStatus` (`requirePermission("teachers:manage")`), `createPayout` (`requirePermission("coins:adjust")`).
- `(dashboard)/students/[id]/actions.ts`: `updateStudentStatus` (`requirePermission("students:manage")`).
- `(dashboard)/classes/[id]/actions.ts`: `updateSessionStatus` (`requirePermission("classes:manage")`).
- `(dashboard)/complaints/[id]/actions.ts`: `updateComplaintStatus` (`requirePermission("complaints:manage")`).
- `(dashboard)/courses/actions.ts`: `addCourse`, `toggleCourseStatus` (`requirePermission("courses:manage")`).
- `(dashboard)/languages/actions.ts`: `addLanguage`, `toggleLanguageStatus` (`requirePermission("languages:manage")`).
- `(dashboard)/settings/actions.ts`: `updatePlatformSettings` (`requirePermission("settings:manage")`).
- `(dashboard)/settings/change-password/actions.ts`: `changePasswordAction` (`readSession()`, verifies old password, updates `AdminUser`, writes `AdminAuditLog`).
- `(dashboard)/payouts/page.tsx` (inline `"use server"` form): executes `db.payout.update({ where: { id: payout.id }, data: { status: 'PAID' } })` without calling `requirePermission("payouts:manage")`, `auditLog()`, or `revalidatePath()`.

---

## 8. Database Model Inventory (`packages/database`)

- **Schema Size**: **`37` Prisma models** and **`32` enums** in `packages/database/prisma/schema.prisma` (`postgresql`), initialized via `0_init` plus additive migrations (`20260925000000_livekit_integration`, `20260926120000_add_notification_read_indexes`, `20260926120100_add_date_of_birth`, `20260930042742_add_currency_support`, `20260930120000_booking_time_zone_and_original_start`, `20261019000000_payment_order_status_check`, `20261019000100_restrict_payment_record_deletes`, `20261020000000_chat_message_sender_receiver_created_idx`, `20261020000100_chat_message_receiver_sender_created_idx`, `20261201000000_add_invoice_generation`).

### 8.1 Complete Model Inventory (`37` Models)

| Model (`@@map`) | Key FKs & `onDelete` | Key Unique / Composite Indexes | Used By Panels |
|---|---|---|---|
| `User` | Root identity (`id` UUID) | `@unique email, username`; `@@index([createdAt], [emailVerificationToken], [passwordResetToken])` | All (`Auth`, `Admin`) |
| `StudentProfile` | `userId -> User(id)` (`Cascade`) | Primary `userId`; currency (`preferredCurrency`) + `dateOfBirth` | Student, Teacher, Admin |
| `TeacherProfile` | `userId -> User(id)` (`Cascade`) | `@@index([status], [language, status])` | Student, Teacher, Admin |
| `TeacherDocument` | `teacherId -> TeacherProfile(userId)` (`Cascade`) | — | Teacher (onboarding), Admin |
| `Interview` | `teacherId -> TeacherProfile(userId)` (`Cascade`) | — | Admin, Teacher |
| `CoinAccount` | `userId -> User(id)` (`Cascade`) | `@@index([balance])` (stores `balance`, `held`, lifetime counters) | Student, Teacher, Admin |
| `CoinTransaction` | `userId -> User(id)` (`Restrict`) | `@unique idempotencyKey`; `@@index([userId, createdAt], [classSessionId], [bookingId])` | Student, Teacher, Admin |
| `AvailabilitySlot` | `teacherId -> TeacherProfile(userId)` (`Cascade`) | `@@index([teacherId, dayOfWeek])` | Teacher, Student |
| `TeacherRate` | `teacherId -> TeacherProfile(userId)` (`Cascade`) | `@@unique([teacherId, type])` (stores rate + `currency`) | Teacher, Student |
| `Booking` | `studentId -> StudentProfile`, `teacherId -> TeacherProfile` | `@@index([studentId, status], [teacherId, status], [status])` | Student, Teacher, Admin |
| `ClassSession` | `bookingId -> Booking(id)` (`Cascade`) | `@@index([bookingId], [scheduledStart], [status, scheduledStart], [lkRoomName], [recordingStatus])` | Student, Teacher, Admin, Cron |
| `LiveParticipantSession` | `classSessionId -> ClassSession` (`Cascade`), `userId -> User` (`Cascade`) | `@unique participantSid`; `@@index([classSessionId, role], [userId, joinedAt], [leftAt])` | Student, Teacher, Admin, Webhook |
| `SessionBilling` | `classSessionId -> ClassSession`, `studentId`, `teacherId` (all `Restrict`) | `@@index([status], [studentId], [teacherId], [requiresReview])` | Settlement, Admin |
| `WebhookEvent` | — | `@@unique([source, eventId])`; `@@index([source, eventType, receivedAt])` | Cashfree & LiveKit Webhooks |
| `LiveKitUsageDaily` | — | Daily LiveKit minute/bandwidth rollup | Webhook, Admin Live Ops |
| `Payment` | `bookingId? -> Booking`, `userId -> User` | `@unique gatewayOrderId, gatewayPaymentId`; `@@index([status])` | Student, Admin |
| `PaymentOrder` (`"RazorpayOrder"`) | `userId -> User(id)` (`Restrict`) | `@unique orderId, paymentId`; `@@index([userId])`; SQL CHECK on 8 statuses (`CREATED`..`REFUNDED`) | Student, Admin, Cron |
| `Payout` | `teacherId -> TeacherProfile(userId)` | `@@index([status], [createdAt])` | Teacher, Admin |
| `ChatMessage` | `senderId -> User`, `receiverId -> User` | `@@index([senderId, receiverId], [senderId, receiverId, createdAt], [receiverId, senderId, createdAt], [autoDeleteAt])` | Student, Teacher |
| `Review` | `bookingId -> Booking`, `studentId`, `teacherId` | `@unique bookingId`; `@@index([teacherId, rating])` | Student, Teacher, Admin |
| `Notification` | `userId -> User(id)` (`Cascade`) | `@@index([userId, isRead], [userId, createdAt DESC])` | Student, Teacher, Admin |
| `PlatformSetting` | — | String `key` config (seeded defaults in `seed.mjs`) | Admin, `@repo/live-classes` |
| `AdminUser` | `userId -> User(id)` (`Cascade`) | `@unique email` (`roleKey`, `permissions[]`, `totpSecret` AES-GCM, `backupCodes`) | Admin |
| `AdminAuditLog` | `adminId? -> User(id)` | Action audit log | Admin |
| `LoginAttempt` | — | `@@index([email], [ip])` | Admin |
| `SecurityEvent` | — | `@@index([type], [createdAt])` | Admin |
| `Language` | — | `@unique name, code` | Teacher, Student, Admin |
| `Course` | `languageId -> Language(id)` | `@@index([languageId], [published])` | Student, Admin |
| `Coupon` | — | `@unique code` | Student (booking?), Admin |
| `Invoice` | `paymentId? -> Payment` (`Restrict`), `userId -> User` (`Restrict`) | `@unique invoiceNumber, orderId, paymentId`; `@@index([userId, createdAt], [status], [emailStatus])` | Student, Teacher, Admin |
| `InvoiceSequence` | `fiscalYear` PK | Atomic FY sequential counter | `@repo/live-classes/invoices` |
| `Complaint` | — | `@unique ticketNumber`; `@@index([status], [ticketNumber])` | Student, Admin |
| `NotificationTemplate` | — | Template table | Admin |
| `CmsContent` | — | `@unique slug` | Admin |
| `EmailVerificationCode` | `userId -> User(id)` (`Cascade`) | `@@index([userId], [expiresAt])` | `teacher-web` Auth |
| `OAuthAccount` | `userId -> User(id)` (`Cascade`) | `@@unique([provider, providerAccountId])`; `@@index([userId])` | `teacher-web` OAuth |
| `DeviceToken` | `userId -> User(id)` (`Cascade`) | `@unique token` | `student-web` push tokens |

### 8.2 Database Client, High-Churn Tables & Query Patterns
- **Client Instantiation (`packages/database/src/index.ts`)**: Appends `connection_limit=1&pool_timeout=20` in production, enables `withDbRetry`, wires error alerts to `@repo/logger`, and creates a fresh `PrismaClient()` in `NODE_ENV === "production"` (`db = process.env.NODE_ENV === "production" ? prismaClientSingleton() : ...`). Session-scoped advisory locks (`pg_advisory_xact_lock` / `withCronLock`) use `openDirectConnection()` (`DIRECT_URL || DATABASE_URL`).
- **Potentially Large / High-Volume Tables**: `CoinTransaction`, `ChatMessage`, `Notification`, `LiveParticipantSession`, `WebhookEvent`, `AdminAuditLog`, `LoginAttempt`, `SecurityEvent`, `ClassSession`, `Invoice`.
- **Coin Ledger Integrity (`packages/database/src/coin-ledger.ts`)**: Atomic `credit`, `debit`, `holdCoins`, `releaseHold`, `settleHold` operating on `CoinAccount` + signed `CoinTransaction` deltas with `idempotencyKey` and SQL-level balance checks to prevent double-spend.

---

## 9. Shared Component & Service Inventory

### 9.1 Workspace Packages (`packages/*` — `11` Packages)

| Package | Primary Responsibility | Key Exports & Files | Consumed By |
|---|---|---|---|
| `@repo/database` | Prisma client, retry helpers, direct lock connection, atomic coin ledger | `db`, `prisma`, `openDirectConnection`, `withDbRetry`, `credit`, `debit`, `holdCoins` (`src/{index,coin-ledger,db-alerts}.ts`) | `teacher-web`, `student-web`, `admin-panel`, `@repo/live-classes` |
| `@repo/api-contracts` | Shared Zod DTOs for Web/Mobile API parity | `auth`, `booking`, `chat`, `discovery`, `live`, `wallet` (`src/*.ts`) | `student-web`, `teacher-web`, `student-mobile`, `@repo/student-portal` |
| `@repo/auth` | Shared RS256 JWT tokens, Redis session store (15s grace Lua script), email & OAuth, invoice emailer | `src/{tokens,redis-session,email,oauth,invoice-email}.ts` | Apps / `@repo/live-classes` (note apps also duplicate several files locally) |
| `@repo/live-classes` | Core domain workflows: booking, LiveKit access checks, session settlement, LiveKit & Cashfree webhooks, cron reconciliation, refunds, recording unlock, GST invoices + PDF generation | `src/{booking,access,settlement,handlers,webhook,payment-webhooks,payment-reconciliation,cashfree,coin-payments,payment-refunds,recording,recording-payments,invoices,invoice-storage,cron-lock}.ts` | `teacher-web`, `student-web`, `admin-panel` |
| `@repo/livekit` | LiveKit Server SDK wrapper, token grant helpers, room/egress actions, cost & usage metering | `src/{config,server,client,cost,metering}.ts` | `teacher-web`, `student-web`, `admin-panel`, `@repo/live-classes`, `@repo/classroom` |
| `@repo/classroom` | Live audio/video room UI, pre-join hardware test, in-class chat panel, collaborative canvas whiteboard over LiveKit DataChannels | `LiveClassroom`, `ClassroomShell`, `ChatPanel`, `useWhiteboard`, `usePrejoinDevices` (`src/*`) | `teacher-web`, `student-web`, `@repo/student-portal` |
| `@repo/student-portal` | Shared Student UI screens & config adapter (`basePath`, `capabilities.reschedule`, `fetchFn`) | `createPortalPage`, `StudentPortalProvider`, `NotificationsPanel`, `TopUpDialog`, `chat-polling`, `screens/{Dashboard,Discover,Classes,Chat,Wallet,Profile,Help}` | `student-web`, `teacher-web/student/*` |
| `@repo/ui` | Shared UI components + client SWR-like caching + Cashfree loader | `useResource`, `resource-cache`, `useStickyState`, `StaleDataNotice`, `cashfree`, `chat-send-error`, primitives | `student-web`, `teacher-web`, `@repo/student-portal` |
| `@repo/currency` | Currency formatting & live FX conversion (`api.frankfurter.dev` w/ 12h cache + static fallback) | `src/index.ts` | `student-web`, `teacher-web`, `@repo/student-portal` |
| `@repo/languages` | 24 supported languages + CEFR proficiency definitions | `src/index.ts` | `student-web`, `teacher-web`, `@repo/student-portal` |
| `@repo/logger` | JSON logger with sensitive-key scrubbing & ops alerting webhook/email | `log`, `requestLogger` (`src/index.ts`), `reportOpsAlert` (`src/ops-alert.ts`) | `teacher-web`, `student-web`, `admin-panel`, `@repo/database`, `@repo/auth`, `@repo/live-classes` |

### 9.2 Duplicated App-Local Modules (`teacher-web` vs `student-web`)
Both `apps/teacher-web/src/` and `apps/student-web/src/` maintain separate near-identical copies of:
- `components/layout/{AppShell,AuthLayout,CommandPalette,Footer,Navbar,Sidebar,TopBar}.tsx`, `components/ui/*`, `components/Analytics.tsx`, `components/ThemeProvider.tsx`
- `lib/{api-cache,auth,chat-messages,chat-polling,chat-threads,db,fetch-with-refresh,livekit,login-lockout,rate-limit,redis-client,redis-session,sanitize,storage,tokens}.ts`
- `features/student/services/student-service.ts`

---

## 10. Authentication and Authorization Architecture

1. **Token Cryptography & Claims**:
   - All three web apps + mobile use asymmetric **RS256 JWTs** (`jose`) with 15-minute access TTL and 7-day refresh TTL.
   - `teacher-web` (`lm_teacher_*`) and `student-web` (`lm_student_*`) sign/verify using `JWT_PRIVATE_KEY` / `JWT_PUBLIC_KEY` and share `ISSUER = "lm-auth"` and `AUDIENCE = "lm-teacher-web"`.
   - `admin-panel` (`lm_admin_*`, `sameSite: "strict"`) signs/verifies with `ISSUER = "lm-admin-panel"` and `AUDIENCE = "lm-admin"`.
   - `student-mobile` uses Bearer access tokens via `requireMobileAuth` (`apps/student-web/src/lib/auth-mobile.ts`) backed by `expo-secure-store`.
2. **Edge Gates (`src/proxy.ts` — Next.js 16 convention)**:
   - `apps/teacher-web/src/proxy.ts`: Protects `/teacher/:path*`, `/student/:path*`, `/admin/:path*`, `/api/:path*` with cookie signature checks + role routing and injects `x-request-id`.
   - `apps/student-web/src/proxy.ts`: `matcher` covers **only** `/api/:path*` (CORS + `x-request-id`); page routes rely on client `<AppShell>` `useEffect` + `/api/auth/me` redirects and root `page.tsx` cookie check.
   - `apps/admin-panel/src/proxy.ts`: Enforces `lm_admin_access_token` / `lm_admin_refresh_token` across dashboard/API routes, sets `x-pathname`, checks origin.
3. **Refresh Token Rotation**:
   - Web apps (`teacher-web`, `student-web`, `admin-panel`) store sessions in Redis and rotate refresh tokens via `rotateRefreshSessionWithGrace` (15-second grace window via Lua script for parallel browser tabs).
   - Mobile (`/api/v1/auth/mobile/refresh`) uses strict rotation (`rotateRefreshSession`, no grace window).
4. **Admin Panel Hardening & Gaps**:
   - Password verification (`bcryptjs`) + mandatory **TOTP 2FA** (`otplib` + AES-256-GCM encrypted `totpSecret` in `apps/admin-panel/src/lib/totp.ts`) + single-use hashed backup codes + 30-day `lm_trusted_device` token + `mustChangePassword` redirect enforcement in `requireAdmin()`.
   - Server Components/Actions use `requireAdmin()` / `requirePermission()` (`React.cache()` backed live `db.adminUser.findUnique`), while API routes use `requireApiAdmin(request, permission)`.
   - `POST /api/admin/users/[userId]/coins` enforces `assertSameOrigin` + `lm_csrf` validation + advisory locks (`pg_advisory_xact_lock`) + `50,000` daily adjustment cap.
   - **Documented RBAC Gap**: In `apps/admin-panel/src/lib/permissions.ts` lines 83-99, `AdminUser.permissions` defaults to non-null `[]`, so an explicit empty override `[]` silently falls back to `ROLE_PRESETS[roleKey]`.
5. **Email Verification, Lockout & OAuth**:
   - Failed logins trigger Redis-backed backoff (`login-lockout.ts`), OTP verification uses `bcryptjs`-hashed 6-digit OTPs (`EmailVerificationCode` + Redis/in-memory fallback), and Google OAuth 2.0 (`teacher-web`) links or provisions `STUDENT` / `TEACHER` accounts (`OAuthAccount`).

---

## 11. External Integrations & Real-Time Infrastructure

| Integration | Purpose & Entry Points | Transport / Protocol | Failure / Fallback Handling |
|---|---|---|---|
| **LiveKit Cloud / Self-Hosted SFU** | Live 1:1 audio/video, collaborative whiteboard DataChannels, room egress recordings | WebRTC SFU (`livekit-client`, `@livekit/components-react`, `@livekit/react-native`), server SDK (`livekit-server-sdk`), signed webhooks (`/api/webhooks/livekit`) | Dual-participant metering; 5m cron sweep (`reconcile-sessions`) settles rooms if `room_finished` webhook is lost |
| **Cashfree Payment Gateway** | Coin top-ups, bookings, ₹99 recording unlock, refunds | Client Drop-in JS (`@repo/ui/cashfree`), server REST API (`2023-08-01`), HMAC webhooks (`/api/webhooks/cashfree`) | `WebhookEvent` deduplication; 10m cron sweep (`reconcile-payments`) reconciles `CREATED` orders |
| **Redis (Upstash / ioredis)** | Refresh sessions, rate limiting, login lockout, cron locks, OTPs, response cache (`withCache`) | TCP/TLS (`ioredis ^6.0.0` via `REDIS_URL`) | In-process memory fallback for rate limiting / OTP stores where implemented (`memory-otp-store.ts`, `rate-limit.ts`) |
| **Object Storage (S3 / Supabase / Local)** | Teacher docs, chat attachments, GST invoice PDFs | `@aws-sdk/client-s3` + presigner, `@supabase/supabase-js`, or local FS (`packages/live-classes/src/invoice-storage.ts`, `apps/*/src/lib/storage.ts`) | Timeout-guarded uploads (`STORAGE_TIMEOUTS`) |
| **Email (`Zoho SMTP` + `Resend`)** | Registration OTPs, verification links, password reset, GST invoice PDF delivery | `nodemailer` SMTP (`zoho-mailer.ts`), `resend` SDK, `@react-email/components`, `@repo/auth/invoice-email` | Console logging in non-production (`dev-console.ts`) |
| **Google OAuth 2.0** | Student & teacher SSO (`teacher-web/src/app/api/auth/oauth/*`) | OAuth Authorization Code flow | Links by verified email (`OAuthAccount`) |
| **Frankfurter FX API** | Currency conversion for multi-currency teacher rates (`@repo/currency`) | HTTPS fetch (`api.frankfurter.dev`), 12h in-memory TTL | Falls back to bundled static exchange rates |
| **Sentry & Vercel Analytics** | Error tracking, request error capture (`instrumentation.ts`), scrubbed PII | `@sentry/nextjs ^11.8.0`, Vercel Analytics (`Analytics.tsx`), `@repo/logger/ops-alert` | `scrubEvent` / `scrubBreadcrumb` redacts secrets/cookies |
| **Real-Time Architecture Note** | No custom WebSocket (`ws` / `socket.io`) server exists | Live classrooms use **LiveKit WebRTC / DataChannels**; non-classroom live features use **HTTP polling**: notifications every `60s`, chat adaptive (`chat-polling.ts`), live meter polling (`20s-30s`), admin Live Ops every `15s` | Stale-while-revalidate caching via `@repo/ui/resource-cache` |

---

## 12. Dependency and Build Architecture

### 12.1 Workspace Packages & Dependency Anomalies

| Workspace / Package | Key Dependencies | Notes / Mismatches Observed |
|---|---|---|
| Root (`package.json`) | `next ^16.4.6`, `react 19.2.3`, `@prisma/client ^5.22.0`, `ioredis ^6.0.0`, `jose ^6.2.10`, `livekit-*`, `framer-motion ^13.1.0`, `zod ^4.4.3` | `overrides.vite: ^8.3.5`; `eslint-plugin-security`, `eslint-plugin-no-secrets`, `concurrently`, `@playwright/test ^1.63.0` |
| `apps/teacher-web` | `@repo/*` (`api-contracts`, `auth`, `classroom`, `currency`, `database`, `languages`, `live-classes`, `livekit`, `logger`, `student-portal`, `ui`), `axios ^1.19.0`, `recharts ^3.10.1`, `bcryptjs ^2.4.3`, `@aws-sdk/client-s3 ^3.600.0`, `@supabase/supabase-js ^2.39.4`, `nodemailer ^10.1.7`, `resend ^6.22.1`, `@sentry/nextjs ^11.8.0` | `recharts` has **0 imports** across `apps/` & `packages/`; `axios` is used only in `src/lib/api.ts`; `bcryptjs`, AWS SDK, and Supabase versions lag `admin-panel` / `student-web` |
| `apps/student-web` | `@repo/*` (all except `auth` pkg, uses app-local auth), `bcryptjs ^2.4.3`, `@aws-sdk/client-s3 ^3.1120.0`, `@supabase/supabase-js ^2.112.4`, `framer-motion ^13.1.0`, `@sentry/nextjs ^11.8.0` | Does **not** depend on `@repo/auth` in `package.json` despite `tsconfig.json` path mapping to `../../packages/auth` |
| `apps/admin-panel` | `@repo/{database,live-classes,livekit,logger}`, `bcryptjs ^3.0.3`, `otplib ^13.4.1`, `qrcode`, `qrcode.react`, `framer-motion ^13.1.0`, `@sentry/nextjs ^11.8.0` | Uses newer `bcryptjs ^3.0.3` vs `^2.4.3` in root/`student-web`/`teacher-web` |
| `apps/student-mobile` | `expo ~57.0.26`, `react-native 0.86.3`, `react 19.2.3`, `@livekit/react-native ^2.7.6`, `@livekit/react-native-webrtc ^144.1.2`, `expo-secure-store`, `@repo/api-contracts`, `zod ^4.4.3` | TypeScript `~6.0.3` in `devDeps` vs `^5` in web apps/packages |
| `packages/database` | `@prisma/client ^5.16.1`, `prisma ^5.16.1` | Slightly older Prisma version specifier than root `^5.22.0` |
| `packages/live-classes` | `pdf-lib ^1.17.1`, `@aws-sdk/client-s3 ^3.1120.0`, `@supabase/supabase-js ^2.112.4`, `@repo/{auth,database,livekit,logger}` | Core shared payment, settlement, and GST PDF generation |

### 12.2 Build, Security Headers & CI Configuration
- **Next.js Config (`apps/*/next.config.ts`)**: All 3 web apps configure `transpilePackages` for `@repo/*`, `images.unoptimized: true`, `poweredByHeader: false`, `compress: true`, `withSentryConfig` wrapping, and strict security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `HSTS`). `apps/student-web/src/csp.ts` currently emits **`Content-Security-Policy-Report-Only`** rather than an enforcing policy.
- **Boot Env Validation (`apps/*/src/env.ts`)**: `validateEnvOnBoot()` validates required secrets (`DATABASE_URL`, `REDIS_URL`, `JWT_*`, Cashfree, LiveKit, `CRON_SECRET`, `ADMIN_TOTP_ENCRYPTION_KEY`, etc.) during server instrumentation.
- **CI/CD & Guardrails**:
  - `.github/workflows/quality.yml`: `prisma generate`, `node scripts/check-structure.mjs`, `npm run typecheck`, `npm test`, `npm run lint`, `npm run audit:web`, `npm run test:payments`.
  - `.github/workflows/security.yml`: Gitleaks secret scan, Semgrep (`p/owasp-top-ten`, `p/nextjs`, `p/secrets`), `npm audit`, OSV-Scanner `v2.6.0`.
  - `.github/workflows/mobile-ci.yml`: Typechecks `@repo/api-contracts` + `student-mobile`, validates `app.json`.
  - `playwright.config.ts`: Runs E2E suite against `STUDENT_WEB_URL` (`http://localhost:3002`) across 5 browser viewports.

---

## 13. Potential Architectural & Performance Risks for Stage 2

1. **Duplicate Legacy Surfaces (`teacher-web` vs `student-web` & `admin-panel`)**
   - `apps/teacher-web/src/app/student/*`, `apps/teacher-web/src/app/admin/dashboard/page.tsx`, and duplicate `/api/students/*` & `/api/admin/teachers*` handlers increase maintenance surface, allow drift (`reschedule={false}` on `teacher-web`, missing `AdminAuditLog` in `teacher-web/src/app/api/admin/teachers/[id]/route.ts`, `axios` kept solely for legacy `apps/teacher-web/src/lib/api.ts`), and duplicate dozens of `src/lib/*` and `src/components/*` files.
2. **Unbounded Queries & Redundant Ledger Scans**
   - `apps/student-web/src/app/api/v1/me/route.ts` (lines 38-48) fetches **all** `CoinTransaction` rows for a user and sums `amount` in JS instead of reading `CoinAccount.balance` or `_sum`.
   - `apps/student-web/src/app/api/students/dashboard/route.ts` (lines 29-61) fetches all `Booking` + `ClassSession` + `Review` rows without pagination, aggregates `coinTransaction` rather than reading `CoinAccount`, and omits a `"STUDENT"` role filter on `requireAuth(request)`.
3. **Admin Analytics Bugs & Query Serialization**
   - `apps/admin-panel/src/lib/analytics.ts` (lines 27-28, 52-53) executes **two identical** `db.payment.aggregate({ where: { status: "SUCCESS" } })` queries and assigns both to `totalRevenue` and `commissionEarned`, then awaits `db.review.aggregate` sequentially after `Promise.all`.
   - `apps/admin-panel/src/app/(dashboard)/analytics/page.tsx` runs multiple Prisma queries sequentially inside a `try` block rather than concurrently.
4. **Admin Payout Inline Action Missing Permission & Audit Check**
   - `apps/admin-panel/src/app/(dashboard)/payouts/page.tsx` (lines 92-95) defines an inline `"use server"` action calling `db.payout.update` directly without `requirePermission("payouts:manage")`, `AdminAuditLog`, or `revalidatePath`, bypassing the hardened `PATCH /api/payouts/[id]` route handler.
5. **Minimal Code Splitting on Heavy Client Dependencies**
   - Only `CommandPalette` in `apps/teacher-web/src/components/layout/AppShell.tsx` uses `next/dynamic`. Heavy packages like `framer-motion` (40+ files including `apps/admin-panel/src/components/dashboard/platform-pulse-chart.tsx` and all `teacher-web` landing components) and LiveKit WebRTC SDK (`@repo/classroom`) are eagerly imported on their routes, while `recharts` (`^3.10.1`) sits unused in `apps/teacher-web/package.json`.
6. **Production Prisma Client Lifecycle & Serverless Connection Overhead**
   - `packages/database/src/index.ts` (lines 47-50) instantiates a fresh `PrismaClient` when `NODE_ENV === "production"` (`connection_limit=1`), rather than reusing `globalThis.prismaGlobal`. Verify in Stage 2 whether multi-module cold/warm route execution allocates redundant clients or connection pools.
7. **HTTP Polling Fan-Out for Non-Classroom Live Features**
   - `60s` notification polling in headers (`TopBar` / `NotificationsPanel`), adaptive chat polling (`chat-polling.ts`), `15s` admin Live Ops polling (`LiveOpsClient.tsx`), and `20s-30s` class meter polling generate continuous background API/DB/Redis load across concurrent users.
8. **Auth, Proxy & Header Parity Gaps**
   - `apps/teacher-web/src/lib/tokens.ts` and `apps/student-web/src/lib/tokens.ts` share the exact same `ISSUER` (`"lm-auth"`), `AUDIENCE` (`"lm-teacher-web"`), and RSA keys (`JWT_*`), relying strictly on distinct cookie names (`lm_teacher_*` vs `lm_student_*`).
   - `apps/student-web/src/proxy.ts` matches only `/api/:path*`, pushing authenticated page redirects to client `useEffect` in `AppShell` (causing extra initial client render + `/api/auth/me` latency before redirect).
   - `apps/student-web/src/csp.ts` uses `Content-Security-Policy-Report-Only`.
   - `apps/admin-panel/src/lib/permissions.ts` (`permissionsForRole`) documents that an empty `AdminUser.permissions` array `[]` falls back to full `ROLE_PRESETS[roleKey]` permissions.
9. **Unknown / Requires Runtime Verification in Stage 2**
   - Actual production Vercel function memory/timeout profiles, cold-start latency under `connection_limit=1` on Supabase PgBouncer, Redis cache hit ratios (`withCache` & `unstable_cache`), and real database table row counts/query execution plans (`EXPLAIN ANALYZE`) are **`UNKNOWN`** from static discovery and should be measured in Stage 2.
