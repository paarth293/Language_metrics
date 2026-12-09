# 06 — Security Audit (Phase 5B)

> **Re-baseline (restart requested after admin-portal changes), 2026-12-08.** Re-checked against HEAD `44b6141` (final `d5bc6ec`): backend code is unchanged since the first pass (147/147 route files identical, schema, migrations, packages and Server Actions unchanged); the admin changes are UI/performance only. Status after Phase 13: **S-1 partly**, **S-2 fixed**, **S-7 fixed**, **S-12 fixed**, **S-13 fixed**; new ops finding **D-1 fixed** (doc 12/13). S-3, S-4, S-5, S-6, S-8..S-11, S-14 open. `npm audit` was not re-run in the restart (no dependency changed).

Branch: `final-backend-audit` · Date: 2026-12-08
Method: code search and reading, plus one executed command: `npm audit --omit=dev --json` (needs the npm registry; it ran and returned). No dynamic scanning (SAST/DAST, ZAP, semgrep, gitleaks) was run: tools not confirmed installed, **NOT RUN**.

## Severity summary

| Sev | Count | IDs |
|---|---|---|
| CRITICAL | 0 found (static) | – |
| HIGH | 2 | S-1 (= F-2.1/A-1), S-2 (= F-4.1) |
| MEDIUM | 6 | S-3 … S-8 |
| LOW | 6 | S-9 … S-14 |

No finding is a confirmed exploit; each is a code-level weakness not yet reproduced against a running system.

## Findings

**S-1 HIGH — Admin cannot revoke a teacher's access; admin status changes are unaudited on the path in use.** See docs 02 (F-2.1) and 05 (A-1).

**S-2 HIGH — Hardening fixes exist only in student-web; teacher-web's duplicate student routes are weaker** (no rate limit or session revocation on `change-password`, none on complaints/profile/device-tokens/cancel/deletion/logout). See doc 04 (F-4.1).

**S-3 MEDIUM — Admin 2FA optional** (A-3). Admin accounts with money powers can be password-only.

**S-4 MEDIUM — Identity documents on public-read storage; anonymous upload endpoint** (F-4.3). `ACL: "public-read"` in the S3 path, `getPublicUrl` for Supabase, and the registration upload accepts unauthenticated callers. Key names are random UUIDs (not guessable) and content is magic-byte validated and size-capped; the exposure is by-URL leakage (logs, referrers, DB dumps, admin screenshots) rather than enumeration. Bucket policy **BLOCKED**.

**S-5 MEDIUM — Dependency advisories (executed `npm audit --omit=dev`)**: 12 total, 0 critical, **4 high**, 8 moderate.
- `ws` (DoS via unbounded pongs), `node-forge` (~20 advisories incl. signature-verification bypasses), `@expo/cli`: all reached **only through `student-mobile` → `expo`/`react-native` dev tooling** (`npm ls`: `expo → @expo/cli → ws/@expo/ws-tunnel`, `metro`, `react-native community-cli-plugin`). They are build/dev-server dependencies, **not** in the three web apps' runtime path. Matches the repo's own CI stance ("reported, not blocking").
- `zod`: advisory range is `<4.6.6` (memory exhaustion on oversized constrained collections). `npm audit` attributes it to `expo/node_modules/zod` (3.25.76), but the **root `zod` is 4.4.3**, also below 4.6.6, and the web apps validate request bodies with it. I could not reconcile why the report names only the expo copy; treat the root copy as potentially affected. Cheap fix: bump `zod` to ≥4.6.6 in the 7 package.json files and re-run tests. (Proposed, not applied.)
- Moderates not itemised here; full JSON retained locally in the scratchpad (outside the repo).

**S-6 MEDIUM — Per-isolate in-memory rate limiters still used** for registration, upload, `check-email` (F-4.4). Redis-backed limiter fails over to the in-process one if Redis is down (deliberate; documented in code), so an outage degrades but doesn't disable limiting.

**S-7 MEDIUM — Payout/status Server Actions without validation or audit** (F-2.4, F-4.6).

**S-8 MEDIUM — CSRF posture relies on SameSite=Lax for student/teacher cookies.** Lax blocks cross-site POST/PUT/DELETE, but there is no CSRF token or Origin check on the JSON APIs (only the admin login has a CSRF token; the admin cookies are `Strict`). Safe against cross-site attackers; **not** safe against same-site (subdomain takeover / XSS-adjacent) attackers. Need to confirm that no state-changing handler accepts GET: `verify-email` exposes `POST/GET` (the GET variant should be checked, [H]). Add an `Origin` allow-list check in `requireAuth` for non-GET methods — small, centralised, low risk.

**S-9 LOW — Shared JWT issuer/audience/key between student-web and teacher-web** (A-5).

**S-10 LOW — Email enumeration** via `check-email` (A-6).

**S-11 LOW — `console.error` of caught error objects in a few handlers** (e.g. `change-password`, `device-tokens`, `cancel`). Searched for logging of passwords/tokens/OTPs/cookies/authorization headers: **none found**; refresh handlers log only `userId`. Raw `console.error(error)` can still include request fragments in some libraries; the structured `requestLogger` is the norm and should be used consistently.

**S-12 LOW — `dangerouslySetInnerHTML` use**: 5 sites. Theme bootstrap scripts (static) and JSON-LD breadcrumbs. student-web escapes `<` (`<`); **teacher-web's `Breadcrumbs.tsx:41` does not escape `<`**. Data appears to be static route labels, so not exploitable today, but a one-line parity fix.

**S-13 LOW — Latent bug: `invalidateAllUserSessions` destroys the acting admin's session** (F-2.5).

**S-14 LOW — OAuth token columns** (`OAuthAccount.accessToken/refreshToken`) exist as plaintext `String?`. The Google callback I read does not persist provider tokens (it only creates the link row), so there's nothing stored today; drop the columns or encrypt before first use.

## Checked and clean (static)

| Area | Result |
|---|---|
| SQL injection | **No `$queryRawUnsafe`/`$executeRawUnsafe`/`Prisma.raw` anywhere.** Raw SQL uses tagged templates (`$queryRaw\`...${x}\``, parameterised), e.g. the coin debit. |
| NoSQL injection | n/a (Postgres/Prisma) |
| Hard-coded secrets | Pattern scan of tracked source (AWS keys, `sk_live`, PEM private keys, Slack/Google keys) matched only README / `.env.example` placeholders. Local `.env` is gitignored and untracked. Git **history** scan (`gitleaks`, repo has CI job and `.gitleaksignore`) **NOT RUN**. |
| Webhook authenticity | Cashfree: HMAC-SHA256 over `timestamp + rawBody`, length check + `timingSafeEqual`, 5-minute replay window, plus `WebhookEvent` de-dup. LiveKit: verified by `@repo/livekit` `verifyWebhook` before processing. **PASS (static)** |
| Cron endpoints | `CRON_SECRET` bearer; teacher-web copies return 410. |
| File upload | Allow-list + magic-byte match + 10 MB + random key + extension derived from type. |
| JWT | RS256, iss/aud/exp checked; separate admin issuer/audience; refresh rotation with reuse detection. |
| Cookie flags | httpOnly + secure(prod); admin Strict, others Lax. A previous `domain:".localhost"` bug is documented as removed. |
| Security headers | student-web: X-Frame-Options DENY, nosniff, Referrer-Policy, HSTS (1y, preload), CSP. admin-panel and teacher-web define CSP (`next.config.ts`); teacher-web sets `Clear-Site-Data` on selected paths. Full header diff across apps not run. |
| Monitoring endpoint | Key-gated, constant-time compare, closed when key unset, errors don't leak driver messages. |
| Mass assignment | `auth/profile` test asserts `userId/status/isAdmin/onboardingComplete` in body are ignored (not executed by me). |

## Not assessed (explicit)
CORS configuration for `/api/v1/*` (env `MOBILE_WEB_ALLOWED_ORIGINS` exists; handler logic not read), SSRF (no server-side fetch of user-supplied URLs located in routes read; `demoVideoUrl` and `attachmentUrl` are stored and rendered, with URL scheme validation **not checked**), file-download path traversal in local storage mode (`validateStorageKey` exists, not read), CSP effectiveness, clickjacking in LiveKit embeds, secrets rotation, WAF/DDoS, and everything requiring a running system.

## Proposed fixes (Phase 13, none applied)
1. Shared teacher/student status service with revocation (S-1).
2. Port missing guards to teacher-web student routes; long term single shared handler package (S-2).
3. Enforce admin TOTP enrolment for privileged roles (S-3), needs your rollout decision.
4. Private bucket + signed URLs for documents; lifecycle rule on `temp/` (S-4), needs infra access.
5. `zod` bump + re-run tests (S-5).
6. Central Origin check for non-GET in `requireAuth` (S-8); Redis-only limiters for public endpoints (S-6).
7. `<` escape in teacher-web Breadcrumbs (S-12).
