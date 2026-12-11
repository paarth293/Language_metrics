# Load tests (k6) — NOT YET RUN

None of these k6 scripts has been executed: there is no staging environment yet.
Do **not** run them against production. `lib/common.js` refuses the known production hosts and
requires `I_CONFIRM_NOT_PRODUCTION=yes`.

| Script | Endpoint | Notes |
|---|---|---|
| `01-login.js` | `POST /api/auth/login` | Per-IP limit 300/min: expect 429s from a single generator |
| `02-discover-list.js` | `GET /api/students/discover` + `GET /api/students/chat` (3 s poll) | Read path + chat polling cost |
| `03-book-class.js` | `POST /api/students/teacher/:id/book` | Creates bookings + coin holds. Staging only |
| `04-payment-create-order.js` | `POST /api/payments/create-order` | Creates real Cashfree **sandbox** orders. Low VUs |
| `05-live-class-join.js` | `POST /api/live/token` + `GET /api/live/:id/status` | Calls the LiveKit API, never connects media |
| `06-registration-burst.js` | teacher-web registration | N students at once from one IP |
| `07-login-burst.js` | teacher-web login | N accounts sign in at once |
| `08-mixed.js` | browsing + dashboards, optionally during a burst | Compare `BURST=0` and `BURST=1` |

Stages: ramp-up, then steady, then a 5x spike, then recovery (`standardStages` in `lib/common.js`). Scale with `TARGET_VUS`.

## Registration and login bursts (06–08)

### Staging environment needed first

- A **separate** Supabase project with the current schema
  (`prisma migrate deploy` with that project's URLs).
- A **separate** Redis database.
- A teacher-web deployment using only those, with its own JWT keys.
- On that deployment: `EMAIL_DELIVERY_MODE=mock` (no email is sent),
  `RATE_LIMIT_OTP_SEND_GLOBAL_PER_HOUR=5000` and
  `RATE_LIMIT_OTP_SEND_GLOBAL_PER_DAY=20000`.
- Above 300 registrations or logins from one machine, also raise
  `RATE_LIMIT_REGISTER_IP_PER_MINUTE`, `RATE_LIMIT_OTP_SEND_IP_PER_10_MINUTES`,
  `RATE_LIMIT_CHECK_EMAIL_IP_PER_MINUTE` and `RATE_LIMIT_LOGIN_IP_PER_MINUTE`.

### Run

```bash
export BASE_URL=https://<staging-teacher-web-host>
export I_CONFIRM_NOT_PRODUCTION=yes

# A. registrations: repeat for 10 25 50 100 200 300 500
STAGING_REDIS_URL=<staging redis> COUNT=200 node tests/load/seed-registration-proofs.mjs
VUS=200 k6 run tests/load/06-registration-burst.js     # also scenario C: one IP

# B. logins: repeat for 50 100 200 300 500 750 1000
VUS=200 k6 run tests/load/07-login-burst.js

# D. mixed: run quiet, seed again, then run with the burst
BURST=0 k6 run tests/load/08-mixed.js
STAGING_REDIS_URL=<staging redis> COUNT=200 node tests/load/seed-registration-proofs.mjs
BURST=1 k6 run tests/load/08-mixed.js
```

### E. Failure scenarios (staging)

| Do this | Expect |
|---|---|
| Set `REDIS_URL` to an unreachable address | Auth endpoints answer 503; none lets a request through |
| Set `EMAIL_DELIVERY_MODE=mock-fail` | Code sending answers 503 `EMAIL_DELIVERY_FAILED`; retry is allowed at once |
| Run 06 with `VUS=500` | Watch for Prisma `P2024` (waiting for a database connection) in the logs |
| Run 07 twice within a minute with `VUS=200` | The second run gets 429 after 300 logins from the one IP |
| Six wrong passwords for one account | The sixth answers 429 for 15 minutes |
| Submit one proof token twice | Second answer is 409; one account exists |

### What to record

Successful and failed requests, 429 / 500 / 503 counts, p50 / p95 / p99 / max
(k6 prints these), Supabase CPU, PostgreSQL connections and pooler clients,
`P2024` errors, Redis latency, Vercel function duration, and afterwards:

```sql
-- accounts without a profile (expect 0)
SELECT count(*) FROM "User" u LEFT JOIN "StudentProfile" p ON p."userId" = u.id
 WHERE u.email LIKE 'loadtest-%' AND p."userId" IS NULL;
-- accounts created by the run (expect VUS)
SELECT count(*) FROM "User" WHERE email LIKE 'loadtest-<run id>-%';
```

Pass: every account created exactly once, none without a profile, no unexplained
5xx, no 429 for a 200-student burst from one IP, existing users can still use the
app, and in the mixed run dashboard p95 rises by less than 50%.

## Run (staging example)

```bash
export BASE_URL=https://<staging-student-web-host>
export I_CONFIRM_NOT_PRODUCTION=yes
export STUDENT_EMAILS=lt1@example.test,lt2@example.test   # seeded test accounts
export STUDENT_PASSWORD='***'
export TARGET_VUS=100
k6 run tests/load/02-discover-list.js
TEACHER_IDS=<uuid>,<uuid> k6 run tests/load/03-book-class.js
CASHFREE_SANDBOX_CONFIRMED=yes PACK_BODY='{"coins":500}' TARGET_VUS=10 k6 run tests/load/04-payment-create-order.js
SESSION_IDS=<uuid>,<uuid> k6 run tests/load/05-live-class-join.js
```

While a test runs, watch: Supabase connection count and pooler errors, Upstash connection count and
command rate, Vercel function duration and errors, and LiveKit API errors.

`PACK_BODY` must match `resolveCoinPackage` in `packages/api-contracts` (NOT VERIFIED; check before running).
