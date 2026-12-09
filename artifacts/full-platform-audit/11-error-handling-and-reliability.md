# 11 — Error Handling, Reliability and Failure Recovery (Phase 10)

Branch: `final-backend-audit` · Re-baselined at HEAD `44b6141` (2026-12-08)
Method: source reading. **No failure injection was performed** (DB down, Redis down, provider timeout, network drop, malformed AI output): that needs a running stack and a safe database, so those scenarios are **BLOCKED**. Unit tests that simulate some failures use fakes and are reported as MOCKED in doc 14.

## 1. Scenario matrix

| Scenario (brief) | Observed handling [V = read] | Verdict (static) |
|---|---|---|
| Database unavailable / transient | `isTransientDbError` + `withDbRetry` map to **503 + `Retry-After: 3`** in the admin API guard, `auth/me`, refresh routes and 18 other files. Present in **21 of 147 route files** (admin 10/18, student 6/54, teacher 5/75). The other ~126 routes fall into a generic `catch` → **500 `{error:"Internal server error"}`** with the cause logged. | Safe (no leak), but inconsistent: most endpoints can't tell a client "retry shortly" (**R-1**) |
| External API unavailable (Cashfree) | `cashfree.ts` uses `AbortSignal.timeout` on every outbound call; `CashfreeError` carries an HTTP status through to the route; orders stay payable on failure; reconcile cron settles later | Good |
| LiveKit server API | `@repo/livekit/server` has timeout tests (`server.timeout.test.ts`); join failures return typed denials (`deny(code, message, status)`) | Good |
| AI provider timeout / invalid response | **N/A** — no AI | N/A |
| Expired authentication | 401 `{code: "INVALID_TOKEN"}`; web uses silent-refresh; mobile `api-client.ts` refreshes and retries with a timeout (`fetchWithTimeout`) | Good |
| Refresh-token failure | Reuse of a rotated token revokes all sessions and logs "possible token theft"; transient errors answer **503**, not logout (`refresh/route.ts:129-132`) | Good: transient faults don't sign users out |
| Redis unavailable | Rate limits fall back to per-instance memory (`rateLimitRedis` catch); login-lockout falls back to in-memory (`login-lockout.ts`); cache falls back to memory; **refresh sessions have a dev-only fallback, so production refresh depends on Redis**. | Degrades, doesn't fail open entirely; refresh outage = users stop refreshing after ≤15 min (**R-2**) |
| Network interruption (client) | Mobile has request timeouts and refresh retry; web `useResource` has stale-data notice (`StaleDataNotice`); classroom shows `WifiOff` state and (new at HEAD) an audio-unblock prompt after reconnect | Good |
| Duplicate requests / retries | Idempotency keys on ledger, `WebhookEvent` and conditional order transitions, unique gateway ids, `participantSid` unique, booking transaction with calendar lock | Good by design; **E-3** (below) is the exception |
| Queue failure | No queue. Cron + advisory lock + idempotent settlement | n/a |
| Partial database failure | Money paths use `$transaction` (booking, cancel, settlement incl. its notification, admin coin adjust incl. its notification). **Not transactional**: teacher onboarding documents vs profile (separate writes), availability `deleteMany`+`createMany` (unverified), admin status/payout actions (single write each) | Mostly good; two gaps (**R-3**) |
| File upload failure | Typed errors (400 for type/size/content mismatch, 500 otherwise, generic message); nothing persisted if upload fails | Good |
| WebSocket disconnection | LiveKit client manages reconnect; whiteboard bounds incoming messages (chunk count/size/pending sets) | Good |
| Payment failure | Order stays payable; failed/mismatched signed webhooks flagged `NEEDS_REVIEW`, alerted, acked 200 (mocked test `issue-05`); reconcile cron; refund flows with provider confirmation | Good |
| Email send failure | Registration logs the error and continues (user created, `requiresVerification:true`, `resend-verification` exists) — **the user is not told the email failed** (**R-4**); invoice email has durable `emailStatus/attempts/lastError` and admin resend | Good for invoices, weak for auth email |

## 2. Findings

| ID | Sev | Finding | Proposed action |
|---|---|---|---|
| R-1 | LOW | Only 21/147 route files convert transient DB errors to 503. | Wrap handlers in a shared helper (`withDbGuard`) — mechanical, test per route group. |
| R-2 | MEDIUM | Production refresh-token sessions require Redis (no prod fallback). A Redis outage means every client's silent refresh gets 503 until Redis returns; users are effectively logged out after ≤15 min. Alert exists on Redis connection errors (`reportOpsAlert("redis_error")`) **if** `OPS_ALERT_WEBHOOK_URL` is set (BLOCKED to confirm). | Accept + document, or add a DB-backed refresh-session fallback (design decision). |
| R-3 | LOW | Non-atomic multi-step writes: teacher onboarding (profile + `TeacherDocument.createMany`), availability replace (`deleteMany`+`createMany`, atomicity not verified). A crash mid-way leaves a profile without documents / a teacher with no slots until re-saved. | Wrap in `$transaction`; one test each. |
| R-4 | LOW | Verification/OTP email failures are only logged (not alerted) and the UI says "check your email". | Return `emailSent:false` so the UI can offer resend; add ops alert on repeated failures. |
| E-3 (ref. doc 08) | MEDIUM | LiveKit webhook claim treats every `create` error as "duplicate" → event acked and lost on a transient DB error. | Catch only `P2002`. **Fixed in Phase 13** (see doc 13). |
| R-5 | LOW | Error contract inconsistency (`{code,message}` vs `{error}` vs `{message}`) means client-side error handling is per-endpoint (doc 04 F-4.5). | Standardise for new/changed routes only. |
| R-6 | INFO | `console.error(...)` vs `requestLogger(...)`: ~20 handlers still use bare `console.error` with the error object (no request id). Not a leak, but weaker correlation. | Gradual migration. |

## 3. Observability (critical failures visible?)
- **Present**: request-id propagation (`x-request-id` set by each proxy, echoed in `X-Request-ID`, used by `requestLogger`), structured logger package, `withServerErrorAlerts` (repeated-5xx alerting) on 10 payment/webhook/cron routes, `reportOpsAlert` for Redis and payment incidents, DB alert hook (`db-alerts.ts`), admin `SecurityEvent` + `AdminAuditLog` + `LoginAttempt` tables with an admin Security page, `/api/health` on all three apps and key-gated `/api/monitoring` (DB + Redis latency) on teacher-web.
- **Also present (corrected from my first pass, which missed it)**: all three apps depend on `@sentry/nextjs` and register it from `instrumentation.ts` **only when `SENTRY_DSN` is set**, with an event scrubber (drops cookies, request bodies, query strings, credential headers, redacts secrets in messages/breadcrumbs/stack vars); client error boundaries call `captureException` when `NEXT_PUBLIC_SENTRY_DSN` is set; `onRequestError` logs route/page/server-action errors with the Next digest; **boot-time environment validation** (`validateEnvOnBoot`) fails a misconfigured instance at start instead of on the first request.
- **Missing / unconfirmed**: whether `SENTRY_DSN`, `OPS_ALERT_WEBHOOK_URL` and `PAYMENT_ALERT_WEBHOOK_URL` are actually set in production (**BLOCKED**: an unset DSN means nothing is reported, by design); uptime checks, dashboards, log retention.
- Health endpoints: student-web `/api/health` returns 503 when unhealthy with `no-store`; `/api/health` is unauthenticated on all apps (reveals only status; contents not audited line by line).

## 4. What a real failure-injection pass would do (BLOCKED today)
1. Start apps against a throwaway DB; kill the DB mid-booking → expect 503 or clean 500, no partial `Booking` without `ClassSession`, no coin hold without booking.
2. Drop Redis → expect rate limiters to degrade, refresh to 503, no 500 storms, ops alert fired.
3. Replay Cashfree/LiveKit webhooks, deliver out of order, deliver while DB blips (verifies E-3 fix on a real DB).
4. Kill the process between `Payment` success and invoice enqueue → expect invoice sync/cron recovers.
5. Provider timeouts: point Cashfree/LiveKit URLs at a blackhole → expect timeouts ≈ configured values, order remains payable.
