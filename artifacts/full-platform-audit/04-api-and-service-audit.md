# 04 — API and Service-Layer Audit (Phase 4)

> **Re-baseline (restart requested after admin-portal changes), 2026-12-08.** Re-checked against HEAD `44b6141` (final `d5bc6ec`): backend code is unchanged since the first pass (147/147 route files identical, schema, migrations, packages and Server Actions unchanged); the admin changes are UI/performance only. Status after Phase 13: **F-4.1 fixed for the security-relevant student routes** (change-password, complaints, device-tokens, profile PUT, request-deletion, cancel); **F-4.2 partly fixed** (see doc 02 note); **F-4.6 fixed for the four admin Server Actions that mutate teacher status, document status, payouts and student status** (the other Server Action files were not changed and remain unvalidated at runtime); F-4.3, F-4.4, F-4.5, F-4.7, F-4.8 open. The generated per-route tables below were produced before the fixes (route inventory is unchanged: the fixes add guards inside existing handlers).

Branch: `final-backend-audit` · Date: 2026-12-08
Scope: all 147 `route.ts` handlers (admin 18, student 54, teacher 75) and the 10 admin Server-Action files. Method: a script (`inv.mjs`, kept outside the repo) scanned every handler for exported methods, guard calls, validation, rate-limit, models touched and a nearby test file, then I read the risky ones by hand. **Nothing was executed against a running server or DB; no endpoint has been "tested" in this phase.**

Reading the tables: the columns are **heuristic text matches** (`Guard`, `Validation`, `Rate-limit`). `NONE-DETECTED` means "my patterns found no guard", not "unauthenticated". The 32 such routes were reviewed individually in §2. "Test file in dir" is true only if a `*.test.ts(x)` sits in the same folder; a route can be covered by a test elsewhere (e.g. `api/v1/routes.test.ts`, `tests/payment-security/*`), so a `N` is a prompt to look, not a finding.

## 1. Headline numbers

| Metric | Value |
|---|---|
| Route handlers | 147 (+10 admin Server-Action files) |
| API paths implemented in **both** teacher-web and student-web | 40 (11 identical, 29 divergent) |
| Handlers with no detected guard | 32, of which 0 are unexplained after review (§2) |
| Mutating handlers with no detected validation | 49 (many are body-less POSTs such as logout or end-session; the money and auth ones are listed in §4) |
| Handlers with no detected rate limit | 102 (admin 14/18, student 34/54, teacher 54/75) |
| Handlers with a test file beside them | 43 |
| Consistent error/response envelope | **No**: see F-4.5 |

## 2. Handlers with no detected guard — reviewed

| Group | Verdict |
|---|---|
| `*/health` (3) | Public by design. Teacher-web `/api/monitoring` is key-gated (`MONITORING_API_KEY`, timing-safe compare, closed when unset). **OK.** |
| student-web `v1/*` (9 + mobile login) | Use `requireMobileAuth` (a different guard name). **OK by name; per-route role arguments not yet verified** (Phase 5). |
| teacher-web / student-web `auth/*` public flows (login, register, OTP, verify, forgot-password, check-email, oauth) | Public by design; rate-limited and locked out per IP and per email in login. Registration/OTP rate-limit review is Phase 5. |
| admin `auth/login` | Public by design. |
| teacher-web `cron/*` | Return **410 Gone**; real cron lives on student-web. **OK**, but anyone still pointing a scheduler at teacher-web gets silent no-ops. |
| `webhooks/*` | Flagged as signature-verified by pattern. Provider-signature correctness is a Phase 5/10 item. |
| teacher-web `auth/upload` | **Anonymous uploads are allowed** (see F-4.3). |

No endpoint was found that is both state-changing and plainly unguarded.

## 3. Findings

### F-4.1 HIGH — teacher-web carries stale, weaker forks of student-web's hardened student routes
**Evidence [V]**: teacher-web serves the full student UI (`src/app/student/**` pages + `/api/students/*`), so these are live attack surface. Eight of the 29 divergent copies have **fewer protections** than student-web's version:

| Route | student-web | teacher-web copy |
|---|---|---|
| `students/profile/change-password` | Redis rate limit (5/min/user), schema validation, body-size cap, **revokes all refresh sessions after the change** | **No rate limit** → `currentPassword` can be brute-forced with a stolen session; ad-hoc `length < 8` only; **old sessions remain valid after a password change** |
| `students/complaints` | rate limit + validation | none, none |
| `students/classes/[id]/cancel` | rate limit (20/min) | none (money path itself is shared: both call `cancelBookingAndReturnCoins`, so refunds are safe) |
| `students/profile` | rate limit | none |
| `students/device-tokens` | rate limit + validation | none, none |
| `students/profile/request-deletion` | rate limit | none |
| `auth/logout` | rate limit | none |
| `students/discover` | 4 validation points | 0, and 343 differing lines (largest drift) |

The money/auth cores (`cancelBookingAndReturnCoins`, login lockout, payments, webhooks, create-order) **are** shared or near-identical (≤8 diff lines), so the commercial risk is concentrated in the account-security routes above. The pattern is clear: fixes landed in student-web and were never ported.
**Fix (Phase 13)**: do not re-port by hand again. Move each student route's handler logic into `@repo/student-portal` or a new `@repo/student-api` package, and have both apps re-export it. Smallest safe first step: port the missing guards for the 8 routes listed and add one parity test per route.

### F-4.2 HIGH — Admin approval/status has three entry points (cross-reference F-2.1)
Server Action (unaudited, unvalidated) vs admin API (audited, Zod, PENDING-only) vs teacher-web API (unaudited). See doc 02.

### F-4.3 MEDIUM — Anonymous file upload to a public-read store
`teacher-web/api/auth/upload` accepts files **with no session** ("temp registration upload"). Mitigations present [V]: magic-byte check against the declared type, allow-list (PDF, JPEG, PNG, WebP, HEIC), 10 MB cap, random UUID key, extension derived from the checked type, per-IP limits (in-memory 10/min plus Redis 50/day). Residual risk: `storage.ts` uploads to S3 with `ACL: "public-read"` and Supabase `getPublicUrl`, and teacher **ID-proof documents** are stored through this path, so identity documents sit at public (unguessable) URLs; an anonymous caller can also fill storage up to 50×10 MB per IP per day, from many IPs. The `temp/` prefix has no visible expiry job. **Needs confirmation of bucket policy [BLOCKED]**; recommend private bucket + signed URLs for `ID_PROOF`/documents, plus a lifecycle rule on `temp/`.

### F-4.4 MEDIUM — Per-isolate in-memory rate limiting still guards several paths
teacher-web `proxy.ts` limits login/register by an in-process `Map`, and `upload` stacks an in-memory limiter on the Redis one. On serverless these reset per instance and per cold start. Login additionally has Redis limits and per-email lockout, which is the real protection, so the practical impact is limited to registration and upload bursts. Prefer Redis-only for those.

### F-4.5 MEDIUM — Inconsistent response/error contract
Auth guards return `{code, message}`; most handlers return `{error: "..."}`; others `{message: "..."}` (e.g. admin teacher PATCH, teacher-web admin route, upload). Clients therefore branch on three shapes. `@repo/api-contracts` covers only auth, booking, chat, commission, discovery, live, wallet, and is **not imported by admin-panel** at all. Status codes look appropriate in the samples read (400/401/403/404/429/503). Proposal: standardise on `{ error: { code, message } }` for new/changed routes only, with no breaking change to existing consumers (the mobile app and the shared student UI parse current shapes), and add a contract test per shared route.

### F-4.6 MEDIUM — Server-Action inputs are not validated at runtime
In the two admin action files read (`students/[id]`, `teachers/[id]`) the `status` parameters are TypeScript unions only, which are erased at runtime; a crafted action call can submit any string/number (Prisma would reject an invalid enum, but `createPayout`'s `amount`/`note` are accepted as-is). No Zod/`parseBody` in these files, unlike the admin API routes. The other 8 action files were not read in this pass.

### F-4.7 LOW — Duplicate cron exposure is handled but fragile
Reconcile crons run on student-web only; GitHub Actions (every 10 min) is the real trigger, Vercel's daily cron the backup. `CRON_SECRET` is checked by the handlers. Operationally, if `APP_URL` in repo secrets points at teacher-web the job would hit 410 and fail loudly (good). Flagged for Phase 12.

### F-4.8 LOW — Test coverage is uneven
43 of 147 route handlers have a sibling test. Payments, webhooks and chat are covered heavily through `tests/payment-security/*` and route-level tests (using fakes). Account-security routes in teacher-web copies, admin invoice/live-ops/payout routes, and most `teachers/*` endpoints have none beside them. Whether those tests are DB-real is **MOCKED**: not evidence of integration behaviour.

## 4. Mutating handlers with no detected validation (money/auth relevant subset)

| Route | Why probably fine / what to check |
|---|---|
| `payments/create-order`, `students/payments/cashfree/order` | Thin wrappers (25 lines) delegating to `@repo/live-classes`; amount must be server-derived there. **Check in Phase 5** (tampered-amount test exists as `01-tampered-amount.test.ts`, mocked). |
| `payments/verify-payment`, `.../cashfree/verify` | Delegate to `verifyCoinPayment`; teacher-web copy additionally guards a `null` body (student-web destructures and could 500, LOW). |
| `webhooks/cashfree`, `webhooks/livekit` | Signature check + `WebhookEvent` dedupe. |
| `live/token`, `live/[sessionId]/end`, `.../recording` | Need session-membership checks; `access.ts` provides them. Verify per route in Phase 5. |
| admin `invoices/*`, `live/rooms/*/end|kick`, `payments/*/invoice` | Admin-gated; body-less actions on path ids. No audit calls detected in several. Check in Phase 5. |
| teacher-web `api/admin/teachers/[id]` | No validation library; hand-checks status. See F-4.2. |
| teacher-web `auth/forgot-password/send-otp`, `verify-otp`, `send-registration-otp`, `verify-registration-otp`, `verify-email`, `resend-verification` | Public OTP endpoints without detected validation helper; confirm rate limits and OTP attempt counters (`EmailVerificationCode.attempts` exists). Phase 5. |

## 5. Frontend ↔ backend integration (partial)
- Web clients use same-origin cookie auth (`lm_teacher_access_token` / student cookie / admin cookie) with a silent-refresh endpoint per app; mobile uses a Bearer token through `api-client.ts` with a refresh call and timeout (`fetchWithTimeout`, `REQUEST_TIMEOUT_MS`).
- Shared student screens live in `@repo/student-portal` and hit relative `/api/students/*` paths, so the same UI code calls whichever app hosts it. This is why drift (F-4.1) shows up as user-visible behaviour differences between `teacher-web/student/*` and `student-web`.
- Not yet verified: cache invalidation after mutations (`@repo/ui` has `useResource`/`resource-cache`), AbortController usage, refresh-failure UX, frontend types vs backend schemas. These are Phase 9/10 items.

## 6. Proposed Phase 13 work from this phase
1. Port missing rate limits/validation/session revocation to the 8 teacher-web student routes (small, test-first). **Highest value, lowest risk.**
2. Consolidate student route handlers into one shared package consumed by both apps (larger; needs approval).
3. One status-change service for teacher/student (with F-2.1/2.2).
4. Zod-validate admin Server Actions; add audit calls.
5. Private storage + signed URLs for ID documents (needs infra confirmation).
6. Redis-only limiting for register/upload.

## 7. Per-route inventory (generated)
Columns are heuristics as explained at the top. `Models touched` lists Prisma models used **directly in the handler file**; handlers that delegate to `@repo/live-classes` / services show `—`.

### admin-panel (18 route files)

| Route | Methods | Guard (detected) | Validation | Rate-limit | Models touched | Test file in dir |
|---|---|---|---|---|---|---|
| `/api/admin/invoices/[id]/download` | GET | admin:invoices:manage | N | Y | — | N |
| `/api/admin/invoices/[id]/resend` | POST | admin:invoices:manage | N | Y | — | N |
| `/api/admin/invoices/sync` | POST | admin:invoices:manage | N | Y | — | N |
| `/api/admin/live/costs` | GET | admin:analytics:view | N | N | — | N |
| `/api/admin/live/review` | GET | admin:classes:manage | N | N | — | N |
| `/api/admin/live/rooms` | GET | admin:classes:manage | N | N | — | N |
| `/api/admin/live/rooms/[sessionId]/end` | POST | admin:classes:manage | N | N | classSession | Y |
| `/api/admin/live/rooms/[sessionId]/kick` | POST | admin:classes:manage | N | N | — | N |
| `/api/admin/payments/[orderId]/invoice` | POST | admin:invoices:manage | N | Y | — | N |
| `/api/admin/payments/[orderId]/refund` | POST | admin:payments:refund | Y | N | — | N |
| `/api/admin/users/[userId]/coins` | POST | admin:coins:adjust | Y | N | — | N |
| `/api/auth/login` | POST | NONE-DETECTED | N | N | — | Y |
| `/api/auth/logout` | POST | token | N | N | — | N |
| `/api/auth/refresh` | GET/POST | token | Y | N | adminUser | Y |
| `/api/health` | GET | NONE-DETECTED | N | N | — | Y |
| `/api/payouts/[id]` | PATCH | admin:payouts:manage | Y | N | payout | N |
| `/api/teachers/[id]` | PATCH | admin:teachers:manage | Y | N | teacherProfile | N |
| `/api/teachers/[id]/status` | POST | admin:teachers:manage | Y | N | teacherProfile | N |

### student-web (54 route files)

| Route | Methods | Guard (detected) | Validation | Rate-limit | Models touched | Test file in dir |
|---|---|---|---|---|---|---|
| `/api/auth/login` | POST | auth | Y | Y | user | Y |
| `/api/auth/logout` | POST | token | N | Y | — | N |
| `/api/auth/me` | GET | token | N | N | user | N |
| `/api/auth/refresh` | POST | token | N | N | user | Y |
| `/api/auth/silent-refresh` | GET | token | N | N | user | Y |
| `/api/coins/balance` | GET | auth:STUDENT | N | N | — | N |
| `/api/cron/reconcile-payments` | GET | cron-secret | N | N | — | N |
| `/api/cron/reconcile-sessions` | GET | cron-secret | N | N | — | N |
| `/api/health` | GET | NONE-DETECTED | N | N | — | N |
| `/api/invoices` | GET | auth:STUDENT,TEACHER,ADMIN | N | Y | — | Y |
| `/api/invoices/[id]/download` | GET | auth:STUDENT,TEACHER,ADMIN | N | Y | — | N |
| `/api/live/[sessionId]/end` | POST | auth:TEACHER,ADMIN | N | N | — | N |
| `/api/live/[sessionId]/meter` | GET | auth:STUDENT,TEACHER,ADMIN | N | N | — | N |
| `/api/live/[sessionId]/recording` | POST/DELETE | auth:TEACHER,ADMIN | N | N | — | N |
| `/api/live/[sessionId]/status` | GET | auth:STUDENT,TEACHER,ADMIN | N | N | — | N |
| `/api/live/token` | POST | auth:STUDENT,TEACHER,ADMIN | N | Y | — | N |
| `/api/payments/create-order` | POST | auth:STUDENT | N | N | — | Y |
| `/api/payments/verify-payment` | POST | auth:STUDENT | N | N | — | Y |
| `/api/students/chat` | GET | auth:STUDENT | Y | N | booking,teacherProfile | Y |
| `/api/students/chat/[teacherId]` | GET/POST | auth:STUDENT | Y | Y | teacherProfile,booking,chatMessage | Y |
| `/api/students/classes` | GET | auth:STUDENT | Y | N | booking | N |
| `/api/students/classes/[id]/cancel` | POST | auth:STUDENT | N | Y | booking | Y |
| `/api/students/classes/[id]/livekit-token` | POST | auth:STUDENT,TEACHER,ADMIN | N | N | — | N |
| `/api/students/classes/[id]/reschedule` | POST | auth:STUDENT | Y | N | — | Y |
| `/api/students/complaints` | GET/POST | auth:STUDENT | Y | Y | complaint | N |
| `/api/students/dashboard` | GET | auth:STUDENT | N | N | studentProfile,booking | Y |
| `/api/students/device-tokens` | POST | auth:STUDENT | Y | Y | deviceToken | N |
| `/api/students/discover` | GET | auth:STUDENT | Y | N | studentProfile,teacherProfile | N |
| `/api/students/me` | GET | auth:STUDENT | N | N | — | N |
| `/api/students/notifications` | GET/PUT/POST | auth:STUDENT | Y | Y | notification | Y |
| `/api/students/notifications/unread-count` | GET | auth:STUDENT | N | N | notification | N |
| `/api/students/payments/cashfree/order` | POST | auth:STUDENT | N | Y | — | N |
| `/api/students/payments/cashfree/verify` | POST | auth:STUDENT | N | N | — | N |
| `/api/students/profile` | GET/PUT | auth:STUDENT | Y | Y | studentProfile | N |
| `/api/students/profile/change-password` | POST | auth:STUDENT | Y | Y | user | N |
| `/api/students/profile/request-deletion` | POST | auth:STUDENT | N | Y | booking,studentProfile | N |
| `/api/students/recordings` | GET | auth:STUDENT | N | N | classSession | Y |
| `/api/students/teacher/[id]` | GET | auth:STUDENT | Y | N | teacherProfile,studentProfile | Y |
| `/api/students/teacher/[id]/book` | POST | auth:STUDENT | Y | Y | — | N |
| `/api/students/wallet` | GET | auth:STUDENT | N | N | coinTransaction | N |
| `/api/v1/auth/mobile/login` | POST | NONE-DETECTED | Y | Y | user | N |
| `/api/v1/auth/mobile/logout` | POST | token | Y | N | — | N |
| `/api/v1/auth/mobile/refresh` | POST | token | Y | Y | user | N |
| `/api/v1/bookings` | POST | NONE-DETECTED | Y | Y | teacherProfile,booking,classSession | N |
| `/api/v1/classes` | GET | NONE-DETECTED | N | N | booking | N |
| `/api/v1/classes/[id]/meter` | GET | NONE-DETECTED | N | N | — | N |
| `/api/v1/classes/[id]/token` | POST | NONE-DETECTED | Y | N | — | N |
| `/api/v1/invoices` | GET | NONE-DETECTED | N | Y | — | N |
| `/api/v1/invoices/[id]/download` | GET | NONE-DETECTED | N | Y | — | N |
| `/api/v1/me` | GET | NONE-DETECTED | N | N | user,studentProfile,coinTransaction | N |
| `/api/v1/teachers` | GET | NONE-DETECTED | Y | N | teacherProfile | N |
| `/api/v1/wallet/balance` | GET | NONE-DETECTED | N | N | — | N |
| `/api/webhooks/cashfree` | POST | webhook-sig | N | N | — | Y |
| `/api/webhooks/livekit` | POST | webhook-sig | N | N | — | N |

### teacher-web (75 route files)

| Route | Methods | Guard (detected) | Validation | Rate-limit | Models touched | Test file in dir |
|---|---|---|---|---|---|---|
| `/api/admin/teachers` | GET | auth:ADMIN | N | N | — | N |
| `/api/admin/teachers/[id]` | PATCH | auth:ADMIN | N | N | — | N |
| `/api/admins/me` | GET | auth:ADMIN | N | N | — | N |
| `/api/auth/check-email` | GET | NONE-DETECTED | Y | Y | — | N |
| `/api/auth/date-of-birth` | POST | auth:STUDENT,TEACHER | Y | N | teacherProfile,studentProfile | N |
| `/api/auth/forgot-password/reset` | POST | NONE-DETECTED | Y | Y | user | N |
| `/api/auth/forgot-password/send-otp` | POST | NONE-DETECTED | N | N | user | N |
| `/api/auth/forgot-password/verify-otp` | POST | NONE-DETECTED | N | Y | user | N |
| `/api/auth/login` | POST | NONE-DETECTED | Y | Y | — | Y |
| `/api/auth/logout` | POST | token | N | N | — | N |
| `/api/auth/me` | GET | token | N | N | — | Y |
| `/api/auth/oauth/callback/google` | GET | NONE-DETECTED | N | N | oAuthAccount,user,studentProfile,teacherProfile | N |
| `/api/auth/oauth/google` | GET | NONE-DETECTED | N | N | — | N |
| `/api/auth/onboarding` | POST | token | Y | N | studentProfile,teacherProfile,teacherDocument | Y |
| `/api/auth/profile` | GET/PATCH | token | Y | N | user,studentProfile,teacherProfile | Y |
| `/api/auth/refresh` | POST | token | N | N | user | Y |
| `/api/auth/register/student` | POST | NONE-DETECTED | Y | Y | user | N |
| `/api/auth/register/teacher` | POST | NONE-DETECTED | Y | Y | user | N |
| `/api/auth/resend-verification` | POST | NONE-DETECTED | N | Y | user,emailVerificationCode | N |
| `/api/auth/send-otp` | POST | NONE-DETECTED | Y | Y | user,emailVerificationCode | N |
| `/api/auth/send-registration-otp` | POST | NONE-DETECTED | N | Y | — | Y |
| `/api/auth/silent-refresh` | GET | token | N | N | user | Y |
| `/api/auth/upload` | POST | token | N | Y | — | Y |
| `/api/auth/verify-email` | POST/GET | NONE-DETECTED | N | Y | user,emailVerificationCode | N |
| `/api/auth/verify-otp` | POST | NONE-DETECTED | N | Y | user,emailVerificationCode | N |
| `/api/auth/verify-registration-otp` | POST | NONE-DETECTED | N | Y | — | N |
| `/api/cron/reconcile-payments` | GET | NONE-DETECTED | N | N | — | N |
| `/api/cron/reconcile-sessions` | GET | NONE-DETECTED | N | N | — | N |
| `/api/health` | GET | NONE-DETECTED | N | N | — | N |
| `/api/invoices` | GET | auth:TEACHER,STUDENT,ADMIN | N | Y | — | N |
| `/api/invoices/[id]/download` | GET | auth:TEACHER,STUDENT,ADMIN | N | Y | — | N |
| `/api/live/[sessionId]/end` | POST | auth:TEACHER,ADMIN | N | N | — | N |
| `/api/live/[sessionId]/meter` | GET | auth:STUDENT,TEACHER,ADMIN | N | N | — | N |
| `/api/live/[sessionId]/recording` | POST/DELETE | auth:TEACHER,ADMIN | N | N | — | N |
| `/api/live/[sessionId]/status` | GET | auth:STUDENT,TEACHER,ADMIN | N | N | — | N |
| `/api/live/token` | POST | auth:STUDENT,TEACHER,ADMIN | N | Y | — | N |
| `/api/monitoring` | GET | NONE-DETECTED | N | N | studentProfile,teacherProfile,booking | Y |
| `/api/payments/create-order` | POST | auth:STUDENT | N | N | — | N |
| `/api/payments/verify-payment` | POST | auth:STUDENT | N | N | — | Y |
| `/api/students/chat` | GET | auth:STUDENT | Y | N | booking,teacherProfile | Y |
| `/api/students/chat/[teacherId]` | GET/POST | auth:STUDENT | Y | Y | chatMessage | Y |
| `/api/students/classes` | GET | auth:STUDENT | N | N | booking | N |
| `/api/students/classes/[id]/cancel` | POST | auth:STUDENT | N | N | booking | Y |
| `/api/students/classes/[id]/livekit-token` | POST | auth:STUDENT,TEACHER,ADMIN | N | N | — | N |
| `/api/students/complaints` | GET/POST | auth:STUDENT | N | N | complaint | N |
| `/api/students/dashboard` | GET | auth:STUDENT | N | N | studentProfile,booking | Y |
| `/api/students/device-tokens` | POST | auth:STUDENT | N | N | deviceToken | N |
| `/api/students/discover` | GET | auth:STUDENT | N | N | teacherProfile,review | Y |
| `/api/students/me` | GET | auth:STUDENT | N | N | — | N |
| `/api/students/notifications` | GET/PUT | auth:STUDENT | Y | Y | notification | Y |
| `/api/students/notifications/unread-count` | GET | auth:STUDENT | N | N | notification | N |
| `/api/students/payments/cashfree/order` | POST | auth:STUDENT | N | Y | — | N |
| `/api/students/payments/cashfree/verify` | POST | auth:STUDENT | N | N | — | N |
| `/api/students/profile` | GET/PUT | auth:STUDENT | Y | N | studentProfile | N |
| `/api/students/profile/change-password` | POST | auth:STUDENT | N | N | user | N |
| `/api/students/profile/request-deletion` | POST | auth:STUDENT | N | N | booking,studentProfile | N |
| `/api/students/recordings` | GET | auth:STUDENT | N | N | classSession | Y |
| `/api/students/teacher/[id]` | GET | auth:STUDENT | Y | N | teacherProfile,studentProfile | Y |
| `/api/students/teacher/[id]/book` | POST | auth:STUDENT | Y | Y | — | N |
| `/api/students/wallet` | GET | auth:STUDENT | N | N | coinTransaction | N |
| `/api/teachers/chat` | GET | auth:TEACHER | Y | N | booking,studentProfile | Y |
| `/api/teachers/chat/[studentId]` | GET/POST | auth:TEACHER | Y | Y | chatMessage | Y |
| `/api/teachers/dashboard` | GET | auth:TEACHER | N | N | — | N |
| `/api/teachers/earnings` | GET | auth:TEACHER | N | N | — | N |
| `/api/teachers/me` | GET | auth:TEACHER | N | N | — | N |
| `/api/teachers/notifications` | GET/PUT/POST | auth:TEACHER | N | N | notification | Y |
| `/api/teachers/notifications/unread-count` | GET | auth:TEACHER | N | N | notification | N |
| `/api/teachers/profile` | GET/PUT | auth:TEACHER | Y | N | — | Y |
| `/api/teachers/schedule` | GET | auth:TEACHER | N | N | booking | Y |
| `/api/teachers/session/token` | POST | auth:TEACHER,ADMIN | N | N | — | N |
| `/api/teachers/settings` | GET/PUT | auth:TEACHER | Y | N | — | N |
| `/api/teachers/students` | GET | auth:TEACHER | N | N | — | N |
| `/api/teachers/wallet` | GET | auth:TEACHER | N | N | coinTransaction | Y |
| `/api/webhooks/cashfree` | POST | webhook-sig | N | N | — | N |
| `/api/webhooks/livekit` | POST | webhook-sig | N | N | — | N |