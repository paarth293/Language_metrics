# 08 — Events, Notifications and Real-Time Connectivity (Phase 7)

> **Re-baseline (restart requested after admin-portal changes), 2026-12-08.** Re-checked against HEAD `44b6141` (final `d5bc6ec`): backend code is unchanged since the first pass (147/147 route files identical, schema, migrations, packages and Server Actions unchanged); the admin changes are UI/performance only. Status after Phase 13: **E-3 fixed** (`claimWebhookEvent` rethrows non-unique errors; regression test fails on old code). E-1, E-2, E-4..E-9 open.

Branch: `final-backend-audit` · Date: 2026-12-08
Method: source reading. No webhook was sent, no notification was created, no timing measured. Existing tests that exercise these paths use fake DBs/providers and will be reported as **MOCKED** in doc 14.

## 1. What event infrastructure actually exists [V]

| Mechanism | Present? | Detail |
|---|---|---|
| Message queue / workers (BullMQ, SQS, Inngest…) | **No** | |
| WebSocket / SSE channels of our own | **No** | Real-time is **LiveKit** (rooms, data/chat inside a class) plus **client polling** |
| Inbound webhooks | **Yes** | Cashfree (payments, refunds, disputes), LiveKit (room/participant/egress). Both exist on **student-web and teacher-web** |
| Scheduled jobs | **Yes** | `reconcile-payments`, `reconcile-sessions` (student-web only; GitHub Actions every 10 min + Vercel daily backup). Single-run guarded by a Postgres advisory lock (`cron-lock.ts`) |
| Deferred work in-request | **Yes** | `after()` from `next/server` for invoice generation/email after a payment |
| In-app notifications | **Yes (table + UI)** | `Notification` rows, per-role list/mark-read/unread-count endpoints |
| Email | **Yes** | OTP / verification / reset (Zoho SMTP + Resend), invoice email with durable retry state |
| Push notifications | **No**: UI opt-in exists but cannot work and no sender exists (see E-2) | |
| Alerting | **Yes** | `reportOpsAlert` logs always and POSTs to `OPS_ALERT_WEBHOOK_URL` when set; repeated-5xx alerts on payment/webhook routes |

## 2. Event catalogue and delivery

| Business event | Producer | Consumer-visible effect | Status (static) |
|---|---|---|---|
| Booking created | `live-classes/booking.ts` (transaction) | Booking/Session rows visible to both; **no notification to the teacher or the student** | Data sync OK, notification **missing** |
| Booking cancelled / rescheduled | student routes | status flips; coins released in the same transaction | Data OK, **no notification** |
| Class settled / refunded | settlement (LiveKit webhook or reconcile cron) | Booking COMPLETED, coin capture, and **a "Class refunded" notification to the student only when the class is refunded for review** | One of only two real notification producers |
| Coin purchase success | Cashfree webhook / verify-payment | Coin credit via ledger, invoice (via `after()`), **no notification** | Data OK, notification **missing** |
| Admin coin adjustment | admin `coin-adjustments.ts` | Ledger entry + a `PAYMENT_UPDATE` notification **in the same transaction** | OK (second real producer) |
| Chat message | chat routes | Row visible on next poll; **no notification** (the `CHAT_MESSAGE` type is never emitted) | Polling only |
| Teacher approved / rejected | admin Server Action | Status flips; **no `VERIFICATION_UPDATE` notification, no email** (type never emitted) | Missing |
| Complaint updated by admin | admin action | row update only | Missing |
| Payout created | admin action | row only; teacher sees payout list | Missing |
| Recording ready | LiveKit egress webhook | `recordingStatus` / URL on session | Visible on next fetch |
| Admin announcement | none | – | **Not implemented** (doc 02 F-2.3) |

Only **two** code paths ever insert a `Notification` outside dev: refund-for-review (student) and admin coin adjustment. Teachers receive no system-generated notification from any event.

## 3. Findings

### E-1 MEDIUM — The notification system is wired to almost no events
Notification list, unread badge and mark-read endpoints exist for students and teachers, with indexes `(userId,isRead)` and `(userId,createdAt desc)`, but nothing writes to them for bookings, cancellations, payments, chat, verification outcomes, complaints or payouts (table above). The brief's checks "teacher actions generate student-facing updates / student actions generate teacher-facing updates" **fail** (functional gap, not a bug in existing code). Fix needs a product decision on which events notify whom; implementation pattern already exists (write the `Notification` inside the producing transaction, as settlement and admin coin adjustment do, so it can't be duplicated or lost relative to the state change).

### E-2 MEDIUM — Web-push opt-in is a dead end: it cannot work and nothing would send if it did
The "enable alerts" control in the shared student Profile screen (`packages/student-portal/src/screens/Profile.tsx:525-548`) asks for notification permission, awaits `navigator.serviceWorker.ready`, calls `pushManager.subscribe` with `NEXT_PUBLIC_VAPID_KEY` and POSTs the subscription to `/api/students/device-tokens` (stored as a JSON string in `DeviceToken.token`, `platform:"web"`). Static evidence that it can't deliver:
- **No service worker is registered or shipped**: no `serviceWorker.register` call and no `sw.js` in any app (only `student-web/public/manifest.json`). `serviceWorker.ready` therefore never resolves, so the button stays in its busy state indefinitely and nothing is stored.
- `NEXT_PUBLIC_VAPID_KEY` is commented out in `.env.example`; there is no web-push sender library or server code (no `web-push`, FCM, Expo or APNs call anywhere), and nothing reads `DeviceToken` except the upsert.
- The mobile app does not register tokens at all (no `expo-notifications`; only the web Profile screen calls the endpoint).
- Nothing deletes tokens on logout or rotation, so any subscriptions that do get stored would persist indefinitely.
Effect: a user-facing feature that promises alerts but can never produce them (and, if a service worker were added later without a sender, would store push endpoints that are never used). Either finish it (service worker + sender + cleanup) or remove the control and endpoint. Also an instance of the F-4.1 duplication (two copies of the device-tokens route).

### E-3 MEDIUM — LiveKit webhook claim swallows every error as "duplicate"
`claimWebhookEvent` (`live-classes/src/webhook.ts` ≈ lines 100–120) wraps `store.create(...)` in a bare `catch {}`. The intended case is a unique-index violation (event already seen), but **any** failure (connection reset, pool exhaustion, timeout) goes down the same path: `reclaimStale` matches nothing (no row exists) → returns `"duplicate"` → the route answers **200** → LiveKit never retries → the event (e.g. `participant_left`, `room_finished`, egress completion) is **lost**.
Impact is bounded: `reconcile-sessions` settles classes whose grace period elapsed, so money converges (10-min cadence via GitHub Actions), but connection-time metering and recording state can be wrong in the interim.
**Fix (small, safe)**: only treat Prisma `P2002` as duplicate; rethrow everything else so the route returns 5xx and LiveKit retries. Add a unit test with an injected store that throws a non-P2002 error. (Not applied; Phase 13.)

### E-4 LOW — Cashfree webhooks have no event ledger
LiveKit uses the `WebhookEvent (source,eventId)` table; Cashfree handling does not (`webhookEvent.` is only referenced by `webhook.ts`). Idempotency instead comes from conditional status transitions on `PaymentOrder` (“every write is conditional on the order's current status”) and unique gateway ids, which is sound for double delivery. What's missing is a persisted record of *what was received*; investigation relies on logs and the `flagged: NEEDS_REVIEW` path (signed but unmatched events are kept, alerted and acknowledged with 200, per `issue-05` test, MOCKED). Consider recording raw event id/type for audit.

### E-5 LOW — Signature-invalid webhooks answer 400 (Cashfree) / 401 (LiveKit)
Correct to reject; no retry storms expected. Verification itself is sound (doc 06).

### E-6 LOW — Duplicate webhook endpoints on two apps
Both student-web and teacher-web expose `/api/webhooks/{cashfree,livekit}` (≤2 differing lines for Cashfree). If both URLs were registered with a provider every event would be delivered twice; idempotency absorbs it, but doubles load and log noise. Registered URLs: **BLOCKED** (needs provider dashboards). Recommendation: keep one canonical receiver and make the other return 410 like the cron routes.

### E-7 LOW — Polling-only freshness and load
| Surface | Interval |
|---|---|
| Student/teacher notifications list | 60 s (stale after 15 s), panel only while open |
| Chat (active thread) | 10 s; idle 30 s; thread list 30 s; teacher chat pauses on hidden tab (`visibilitychange`) |
| Teacher dashboard / schedule | 60 s |
| Classroom status poll | web 20 s, mobile 30 s |
| Unread-count | per-page polling via same `useResource` hook |
Acceptable for a small base; each open tab is a request every 10–60 s against routes that hit Postgres. At scale this is the first thing to show up in DB connection use (Phase 9 to measure). No change recommended without measurements (brief: "do not replace a working real-time architecture without measurable justification").

### E-8 LOW — Retention and growth
`Notification` and `WebhookEvent` have no purge job (no `delete`/`deleteMany` in code) — same pattern as `ChatMessage` (doc 03 D-10).

### E-9 LOW — Dev-only mock notification endpoints
`POST /api/students/notifications` and `POST /api/teachers/notifications` invent fake notifications ("Payout Released ₹4,500") for testing. They return 404 when `NODE_ENV === "production"` (verified), and nothing in the apps calls them. Safe on Vercel (preview deployments also run with `NODE_ENV=production`). On any other staging host started in dev mode they would be live; `body.type/title/message` are accepted unvalidated. Consider deleting them.

### E-10 INFO — Things that are good
- **Cron safety**: advisory-lock so only one reconcile runs; jobs idempotent.
- **LiveKit idempotency**: `(source,eventId)` unique, stale-claim takeover under READ COMMITTED explained in code, `participantSid` unique per connection.
- **Failure observability**: LiveKit handler stores `error` on the event row and rethrows (5xx → provider retry); ops-alert webhook with repeated-5xx detection; invoice pipeline stores `emailStatus`, `attempts` (cap 5), `lastError`, with admin "resend" and "sync" endpoints.
- **Notification + state change atomicity** where it exists (settlement, admin coin adjust): both inside the same `$transaction`.
- **Read/unread sync**: mark-read and mark-all endpoints exist per role; badge uses a count endpoint backed by the `(userId,isRead)` index.
- When `OPS_ALERT_WEBHOOK_URL` is unset, alerts are still logged and nothing is sent (by design). Whether production sets it: **BLOCKED**.

## 4. Verification status

| Check | Result |
|---|---|
| Webhook signature, replay window, idempotency (code) | PASS (static) |
| Event loss on transient DB error | **FAIL (static)** E-3, reproducible with a unit test, not run |
| Notification delivery for business events | **FAIL (static)**: not implemented (E-1) |
| Push delivery | **NOT IMPLEMENTED** (E-2) |
| Duplicate-event, concurrent-delivery, ordering tests against a real DB | **BLOCKED** (no test DB); repo's `04-race`, `issue-05/06/08` tests are **MOCKED** |
| WebSocket reconnection | n/a (LiveKit client-managed; not tested) |
| End-to-end "persisted state matches what the UI shows" | **NOT RUN** |

## 5. Proposed Phase 13 items from this phase
1. `claimWebhookEvent`: catch only `P2002`; add test. (E-3) **Highest value, smallest change.**
2. Decide notification matrix; emit inside the producing transactions. (E-1)
3. Implement or remove push token storage. (E-2)
4. One canonical webhook receiver per provider. (E-6)
5. Retention jobs for Notification/WebhookEvent/ChatMessage. (E-8, D-10)
6. Delete the mock notification routes. (E-9)
