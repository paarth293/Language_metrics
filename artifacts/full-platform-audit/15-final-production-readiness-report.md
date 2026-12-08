# 15 — Final Production Readiness Report

Language Metrics platform (Teacher, Student and Admin portals + shared backend) · audited 2026-12-08 on branch `final-backend-audit` (re-baselined at HEAD `44b6141`, final HEAD `d5bc6ec` + uncommitted fixes) · supporting detail is in docs 01–14.

## Verdict: **CONDITIONALLY PRODUCTION READY**

Why not "PRODUCTION READY": there is **no runtime evidence** in this audit: no test database, no seeded accounts, no browser/e2e run, no provider sandbox, and no view of the hosting console. Authorization, payments, webhooks and the ledger were verified by static review and by 1,502 passing tests that all use fakes (MOCKED). Several controls that matter in production (bucket privacy, backups, webhook URLs, environment values) cannot be seen from the repository.

Why not "NOT PRODUCTION READY": I found **no critical vulnerability and no data-loss/double-spend path** in the code I could review. The money paths are well built (atomic conditional coin ledger with unique idempotency keys, booking in one transaction with a calendar lock, HMAC + timestamp on payment webhooks, claim ledger on LiveKit webhooks, per-resource ownership checks on live-class, chat, invoice and recording access). The HIGH findings were either **fixed and tested** here (doc 13) or are policy decisions rather than defects.

The conditions are listed in §10. Meeting them is what turns this into an unconditional "ready".

## 1. Architecture (doc 01)
npm-workspaces monorepo. Three Next.js 16 / React 19 web apps — `admin-panel`, `student-web`, `teacher-web` (which also hosts the marketing site and registration/auth for **both** students and teachers, plus a full student UI under `/student/*`) — an Expo `student-mobile` app that calls student-web's `/api/v1/*`, and shared packages (`database` Prisma/PostgreSQL, `auth`, `live-classes`, `livekit`, `currency`, `languages`, `api-contracts`, `logger`, `ui`, …). Redis holds refresh sessions and rate limits; Cashfree handles payments; LiveKit hosts classes; Zoho/Resend send mail; Sentry is wired in all three apps (active only when `SENTRY_DSN` is set). 147 route handlers (admin 18 / student 54 / teacher 75). **The portals communicate only through the shared database and shared package code**, never by calling each other.
The product is a **1:1 live-class marketplace** (bookings, a coin ledger, wallet, LiveKit classes, payments, invoices, payouts, complaints, chat). The master prompt's enrollments, assignments, assessments, lessons and AI metrics **do not exist** in this codebase.

## 2. Cross-portal connectivity (doc 02)

| Workflow | Writer → Reader | Status |
|---|---|---|
| Student registers and verifies | teacher-web (shared auth) → student-web, admin | Works; student sign-up **depends on teacher-web** being up |
| Teacher onboarding → admin approval | teacher-web writes profile + documents → admin reads and approves | Works. Three divergent approval implementations existed; the one the admin UI uses is now validated, audited and revokes sessions on reject (**fixed**) |
| Teacher rejected/suspended → access removed | admin → teacher-web | **Partial**: refresh sessions are now revoked on reject; a valid access token lives ≤15 min; teacher status is still not re-checked per request; policy on existing bookings undecided |
| Student suspended → access removed | admin → student-web | **Improved**: audited, refresh revoked (**fixed**); ≤15-min access-token window remains |
| Student books a class | student/teacher-web → DB (coins ledger, booking, LiveKit room) → admin sees | Works, transactional |
| Class lifecycle and recording | LiveKit webhooks → student-web/teacher-web → DB → admin | Works; claim path **fixed** so a transient DB error no longer loses an event |
| Payment → coins | Cashfree webhook + reconcile cron → ledger | Works; idempotent by conditional transitions and unique keys |
| Payouts | admin `createPayout` → DB → teacher view | **Fixed**: validated and audited. Still **not linked to earnings** (no reconciliation of what a teacher is owed) |
| Complaints | student → admin | Works; `Complaint` has no foreign keys |
| Notifications / announcements | admin → students/teachers | **Largely unwired**: two real producers only; announcements is a UI stub; web-push cannot work |
| Reviews / ratings | student → teacher/admin | **No code creates a `Review`**; every rating shown is empty or seeded |

## 3. Database (doc 03)
37 models, 32 enums, 13 migrations. Strengths: UUID keys, unique idempotency keys on ledger entries and `WebhookEvent(source,eventId)`, indexes on the hot booking/payout paths (`Payout` teacher-history index added in the latest migration). Gaps (**proposals only, no migration written or run**): `Complaint` has no FKs; `Payment.userId` / `bookingId` are unindexed; no `Payout`↔earnings link; `ChatMessage.autoDeleteAt` is set (+90 days) but **nothing ever deletes messages**; several unbounded list queries. No `EXPLAIN` was possible (no test DB).

## 4. API (doc 04)
147 routes; 40 paths duplicated between student-web and teacher-web (11 identical, **29 divergent**). Auth guard present or reviewed as public-by-design on every route (an earlier heuristic false positive was retracted). 102 routes with no detected rate limit, 49 mutating routes with no detected validation, and 43 with a sibling test (heuristics; see doc 04 tables). The weaker teacher-web forks of the most sensitive student routes were **brought up to student-web's standard** (X-2). Inconsistent error shapes remain.

## 5. Security (docs 05, 06)
Cookie JWTs (RS256, 15-min access / 7-day refresh with rotation and reuse detection), per-app cookie names, admin re-reads the admin row on every call. **No SQL injection** (no unsafe raw SQL; the one new admin `$queryRaw` is a bound tagged template), no secrets in logs found, webhook signatures verified. Remaining: admin 2FA optional (S-3); identity documents on a **public-read** store with an **anonymous upload** endpoint (S-4; bucket policy not visible); CSRF relies on SameSite=Lax with no Origin check; some per-isolate in-memory rate limiters; shared issuer/key between student and teacher apps; `npm audit`: 12 advisories, 0 critical, 4 high — all in Expo/mobile tooling. Runtime IDOR testing is **BLOCKED**; static review found live-class, chat, invoice and recording access properly owner-scoped.

## 6. AI / language metrics (doc 07)
**Not applicable: there is no AI or scoring code.** Nothing was changed, as the rules require. Related data-quality items: proficiency validation drift in the teacher-web fork (**fixed**), rating computed three ways with two precisions, and no producer of `Review` rows.

## 7. Performance (doc 10)
Measured bundle sizes from existing builds (gzip): admin 448 KB / 30 chunks, student-web 744 KB / 35, teacher-web 1,020 KB / 77; the LiveKit chunk is route-split correctly. No API latency, query plan, or load figure was measured (BLOCKED), so no speed claims are made. Candidates: unbounded student/teacher booking lists, discover loading every review row, unbounded admin lists, Prisma `connection_limit=1` per instance (right for serverless behind a pooler).

## 8. Testing (docs 09, 14)
1,502 tests in the monorepo pass (0 failed; +54 added by this audit, mutation-checked where an old behaviour existed), typecheck is clean except a corrupted generated `.next` file, lint is clean. All **MOCKED**. A 23-workflow business test matrix is in doc 09. Payment-security suite from the first pass: 217 passed / 2 skipped. e2e, real-DB, sandbox, IDOR-at-runtime, load and production builds: **NOT RUN / BLOCKED** with reasons in doc 14 §5.

## 9. Fixes made (doc 13)
Webhook claim no longer swallows DB errors · teacher-web student routes ported to student-web's rate limits, validation and session revocation · teacher-web breadcrumb JSON-LD escaping · admin teacher/student/document/payout actions validated, scoped, audited, with session revocation · admin session helper no longer logs out the acting admin · six data-mutating scripts refuse non-local databases without an explicit `CONFIRM_DB_HOST`. Nothing is committed or deployed.

## 10. Remaining blockers = the conditions for "ready"

| # | Condition | Owner | Why it can't be closed from the repo |
|---|---|---|---|
| C-1 | Confirm the storage bucket holding teacher IDs/documents is **private** (or move to signed URLs) and restrict the anonymous upload endpoint | You (console) + a small code change once decided | Bucket policy is invisible here (S-4) |
| C-2 | Run the e2e suite and a two-account IDOR pass against a **non-production** database | You provide a test DB/seeded accounts | None exists; `.env` points at production |
| C-3 | Decide teacher-rejection policy (existing bookings: cancel/refund?) and then add per-request status enforcement + one shared status-change service | You decide | Policy |
| C-4 | Decide admin-2FA enforcement date | You decide | Lock-out risk |
| C-5 | Confirm production env, webhook URLs (one app per provider), `SENTRY_DSN`/alert webhooks, `CRON_SECRET`, `CASHFREE_ENV` | You (consoles) | Not visible |
| C-6 | Confirm Supabase backups/PITR and do one restore drill | You | Not visible |
| C-7 | Add a pre-deploy `prisma migrate status` gate; approve the drafted migration list (Complaint FKs, Payment indexes) | You approve | Needs DB creds / approval |
| C-8 | Add failure alerting for the GitHub-Actions settlement cron | You/infra | Infra |

Not blockers but worth scheduling: notifications/announcements and `Review` creation (build or remove), payout↔earnings linkage, chat-message retention job, route de-duplication between student-web and teacher-web, Expo dependency upgrade.

## 11. Deployment recommendation
Deploy the audit fixes (after review) **in one release for all three apps**, because `packages/live-classes` and the duplicated routes are shared. Order: (1) code review and merge to `main` via PR (this repo's flow is PR-based); (2) no migration is needed for these fixes; (3) deploy admin + teacher-web + student-web together; (4) post-deploy smoke test: `/api/health` ×3, login ×3, one sandbox booking, replay one LiveKit webhook, reject a test teacher and confirm the admin stays signed in; (5) add the `CONFIRM_DB_HOST` instruction to the team runbook, since seed/admin scripts now need it for any non-local database. Do not deploy anything else from this audit until C-1 is confirmed.

## 12. Open questions for you
1. Teacher rejection: what should happen to the teacher's existing bookings and payouts?
2. Admin 2FA: enforce from what date?
3. Announcements, interviews, reviews, coupons: build or remove?
4. May I draft (not run) the migrations for Complaint FKs and the Payment indexes?
5. Can you provide a non-production database and seeded accounts so C-2 can be run?
6. Shall I commit these changes per file on a branch and open a PR (not merge)?
