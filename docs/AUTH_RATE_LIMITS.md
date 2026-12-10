# Authentication rate limits, email limits and failure behaviour

Code: `apps/teacher-web/src/lib/auth-limits.ts` (and the shorter copy in
`apps/student-web/src/lib/auth-limits.ts`).

## How the counting works

- Sliding windows in Redis, shared by every server instance.
- One Lua script checks all of a request's rules and records it, so parallel
  requests cannot get past a limit.
- A rejected request is not recorded: retrying does not extend a block.
- A 429 carries `Retry-After`.
- Email addresses over 254 characters are refused before they are used as a key.
- The client address is taken from the platform's headers (Vercel) or from the
  entry our own proxy appended to `X-Forwarded-For`; anything a client puts in
  front of it is ignored.

Per-IP limits are high because a college can share one public address. Abuse of
one account is stopped by the per-email limits.

## Limits

| Action | Key | Default | Setting |
|---|---|---|---|
| Register | IP | 300 / min | `RATE_LIMIT_REGISTER_IP_PER_MINUTE` |
| Register | email, counted only with a valid verification token | 5 / hour | `RATE_LIMIT_REGISTER_EMAIL_PER_HOUR` |
| Send a code | email | 1 / 60 s | `OTP_SEND_COOLDOWN_SECONDS` |
| Send a code | email | 5 / hour | `RATE_LIMIT_OTP_SEND_EMAIL_PER_HOUR` |
| Send a code | IP | 300 / 10 min | `RATE_LIMIT_OTP_SEND_IP_PER_10_MINUTES` |
| Send a code | everyone | 500 / hour | `RATE_LIMIT_OTP_SEND_GLOBAL_PER_HOUR` |
| Send a code | everyone | 2000 / day | `RATE_LIMIT_OTP_SEND_GLOBAL_PER_DAY` |
| Check a code | IP | 600 / 10 min | `RATE_LIMIT_OTP_VERIFY_IP_PER_10_MINUTES` |
| Check a code | one code | 5 guesses | `OTP_MAX_ATTEMPTS` |
| Log in | IP | 300 / min | `RATE_LIMIT_LOGIN_IP_PER_MINUTE` |
| Log in | email | 5 failures, then 15 min locked | fixed |
| Check an email | IP | 600 / min | `RATE_LIMIT_CHECK_EMAIL_IP_PER_MINUTE` |
| Refresh a mobile token | IP | 300 / min | `RATE_LIMIT_TOKEN_REFRESH_IP_PER_MINUTE` |
| Any other API call, signed out | IP, per instance | 1000 / min | `RATE_LIMIT_GENERAL_IP_PER_MINUTE` |
| Any other API call, signed in | user, per instance | 300 / min | `RATE_LIMIT_GENERAL_USER_PER_MINUTE` |

"Send a code" covers registration, account verification, resend and password
reset. The per-email and overall limits count only messages a provider accepted.

The last two rows are a coarse flood guard in `proxy.ts`, kept in memory so it
adds no Redis round trip to every request. The endpoints above it are excluded.

## When Redis is unavailable

| Endpoint | Behaviour |
|---|---|
| Register, send code, check code, log in (web and mobile), check email, mobile refresh | **503**. Nothing proceeds unprotected. |
| Flood guard | Unaffected (in memory). |
| Other limited endpoints (chat, booking, uploads, …) | Unchanged: fall back to a per-instance limit. |

Outside production with no `REDIS_URL`, an in-process store is used so local
development works.

## Proving ownership of an email address

1. `POST /api/auth/send-registration-otp` emails a 6-digit code (valid 10 min).
2. `POST /api/auth/verify-registration-otp` returns a one-time
   `verificationToken` (valid 30 min, `REG_PROOF_TTL_SECONDS`).
3. `POST /api/auth/register/{student|teacher}` requires that token. It works
   once, only for that email. Without it nothing is created and no password is
   added to an existing account.

## Email delivery

Zoho SMTP first, Resend if Zoho definitely did not accept the message. One retry
for temporary refusals. If a provider *might* have accepted it (a timeout after
the connection was established) nothing is sent again, to avoid duplicates.
`EMAIL_SEND_TIMEOUT_MS` (15 s) bounds the whole attempt.

**The overall limits do not raise anyone's quota.** Set
`RATE_LIMIT_OTP_SEND_GLOBAL_PER_HOUR` and `_PER_DAY` to what the Zoho and Resend
plans actually allow. A 200-student burst needs a provider that accepts at least
200 messages in a few minutes, from a verified domain (SPF, DKIM, DMARC).

One thing the overall limit cannot prevent: a single address can request up to
300 codes in 10 minutes for made-up emails, using up much of the hourly quota.
If that happens, lower the per-IP limit or add a CAPTCHA to the form.

`EMAIL_DELIVERY_MODE=mock` accepts messages without sending them, for staging
load tests. It is ignored on a Vercel production deployment.
