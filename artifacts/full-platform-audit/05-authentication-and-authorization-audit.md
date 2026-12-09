# 05 — Authentication and Authorization Audit (Phase 5A)

> **Re-baseline (restart requested after admin-portal changes), 2026-12-08.** Re-checked against HEAD `44b6141` (final `d5bc6ec`): backend code is unchanged since the first pass (147/147 route files identical, schema, migrations, packages and Server Actions unchanged); the admin changes are UI/performance only. Status after Phase 13: **A-1** reduced (refresh revocation on reject/suspend from the admin UI; per-request teacher status check still absent), **A-4 fixed** (teacher-web forks hardened). A-2, A-3, A-5..A-8 open.

Branch: `final-backend-audit` · Date: 2026-12-08
Method: source reading only. **No login, token-tampering, expired/revoked-credential or two-account IDOR test was executed** — those need a non-production DB and test accounts and are **BLOCKED** (01 §5). Status words: **PASS (static)** = code reads correct; it is *not* a passed test.

## 1. Authentication design [V]

| Aspect | Teacher-web / Student-web | Admin-panel |
|---|---|---|
| Token | RS256 JWT, issuer `lm-auth`, audience `lm-teacher-web` (**both** apps use the same values and the same key pair) | RS256 JWT, issuer `lm-admin-panel`, audience `lm-admin` |
| Lifetimes | Access 15 min, refresh 7 days | not checked (own `redis-session.ts`, same `rt:<userId>:` key scheme) |
| Cookies | `lm_teacher_*` / `lm_student_*`, httpOnly, `secure` in prod, **SameSite=Lax**, path `/` | `lm_admin_*`, httpOnly, secure, **SameSite=Strict** |
| Refresh | Rotating refresh tokens in Redis (`rt:<userId>:<sid>`), reuse of a rotated token revokes **all** sessions ("possible token theft") | same Redis key scheme, own implementation |
| Mobile | `/api/v1/auth/mobile/*`, Bearer tokens via `requireMobileAuth` | – |
| Guard | `requireAuth(req, ...roles)`: cookie → verify signature/iss/aud/exp → `emailVerified` → role in allow-list. **No DB read** | `requireApiAdmin(req, permission)`: verify JWT, then **reload the admin from the DB** (status must be ACTIVE; permissions recomputed), then check permission |
| Brute force | per-IP Redis limit (10/min) **and** per-email lockout on login | 5 failed logins → 15-min lock per account, plus per-email limiter, login attempts and audit events recorded |
| 2FA | none for students/teachers | TOTP + backup codes, **optional** (see A-3) |
| Social login | Google OAuth: state nonce cookie, `email_verified` required, account linking blocked on role mismatch (so an `ADMIN` row can't be taken over via OAuth) | – |
| OTP | email verification / reset OTPs hashed (`codeHash`), expiry, 5-attempt cap enforced in DB row and Redis | – |

Observations that are **good** and I'd keep: refresh-rotation with theft detection, DB re-read on every admin API call (so admin suspension/role change is immediate), per-account lockout, OTP attempt caps, state + `email_verified` on OAuth, role-conflict block, separate cookie names per app, no localStorage tokens.

## 2. Findings

### A-1 HIGH — Account status is not part of the authorisation decision for teachers; students only at refresh time
Duplicate of **F-2.1/F-2.2** (see doc 02) — repeated here because it is the main access-control gap:
- `requireAuth` never reads the DB, so `TeacherProfile.status` (REJECTED/PENDING) and `StudentProfile.status` (SUSPENDED/BLOCKED) are not consulted per request.
- Student status is checked at login, refresh, silent-refresh, mobile login/refresh → worst-case 15 min of residual access.
- **Teacher status is never checked after approval**: teacher-web refresh/silent-refresh check only `studentProfile.status`; `evaluateJoin` and the teacher API routes ignore it. A rejected teacher keeps 7-day refresh access.
- Admin's UI path (`updateTeacherStatus` Server Action) does not revoke sessions either.
**Fix**: shared status service + status check in refresh and in `evaluateJoin`/money endpoints; revoke refresh sessions on suspend/reject.

### A-2 MEDIUM — Roles live in the JWT; a role/ownership change takes effect only at expiry
For students/teachers the role claim is trusted for up to 15 min and the refresh path is the only re-read. The system has no role-change feature for those users (role is set at registration; `profile` routes strip role/status fields — see `auth/profile/route.test.ts` which posts `status:"APPROVED", isAdmin:true` and expects it ignored), so impact is limited to A-1.

### A-3 MEDIUM — Admin TOTP is optional and not enforced
`auth-service.ts` only runs the TOTP gate `if (totpEnabled && totpSecret)`. An admin who never enrolled logs in with a password alone, and `coin-adjustments.ts:91` likewise requires a TOTP code only for admins who enrolled (`requiresTotp={Boolean(self?.totpEnabled)}`). These admins can adjust coin balances, refund payments and change teacher status. `SECURITY_REPORT.md` (root) already records `test_2fa.py` as **FAIL**; I could not re-run it (**NOT RUN**: needs a running admin panel + credentials). **Fix**: require enrolment for roles holding `coins:adjust`, `payments:refund`, `payouts:manage`, `admin-users` (force-enrol on first login, as `mustChangePassword` does for passwords). Needs your decision on rollout (existing admins).

### A-4 MEDIUM — teacher-web copies of student routes lack protections (see F-4.1)
`change-password` without rate limit and without session revocation; `complaints`, `profile`, `device-tokens`, `request-deletion`, `logout`, `cancel` unthrottled.

### A-5 LOW — Student-web and teacher-web share issuer, audience and key pair
Both sign/verify with `iss=lm-auth, aud=lm-teacher-web` and the same `JWT_*` keys; only the cookie *names* differ. A token from one app is cryptographically valid on the other (intentional given teacher-web hosts student routes, but the "audience" gives no isolation, and the `lm-teacher-web` audience on student-web is misleading). If the keys are ever split per app, cross-app calls will break silently. No exploit found: roles are still enforced by claims.

### A-6 LOW — Email enumeration
Registration `check-email` returns availability and is limited by an in-memory per-instance limiter (60/min/IP). Registration/login errors elsewhere are generic. Acceptable for UX; consider per-IP Redis limiter.

### A-7 LOW — Two parallel "admin" concepts
`User.role=ADMIN` rows (no password; created by the admin panel without `passwordHash`) exist only to anchor `AdminAuditLog`; real admin credentials are `AdminUser`. Because `User.passwordHash` is null for them, teacher-web password login cannot succeed for an ADMIN, and Google linking is blocked by the role check — **PASS (static)**. But teacher-web still contains admin-only routes and a `/admin` dashboard gated on `role==="ADMIN"` (`proxy.ts:261`, `api/admin/teachers*`, `api/admins/me`) that no legitimate login path can reach, i.e. dead code with a second, unaudited approval path (F-2.1). Remove or fold into the admin panel.

### A-8 INFO — Items not reviewed in depth
Password-reset flow end to end, email-verification link tokens, session listing/multi-device management (none found), logout revoking the refresh session, `silent-refresh` edge cases, mobile token storage on device (SecureStore vs AsyncStorage — **not checked**), `students/me`/`auth/me` field exposure.

## 3. RBAC matrix (admin) [V for the routes listed]

Admin API routes use `requireApiAdmin(req, "<permission>")`: `invoices:manage`, `classes:manage`, `payments:refund`, `coins:adjust`, `payouts:manage`, `teachers:manage`. Server Actions use `requirePermission(...)` (`students:manage`, `teachers:manage`, `coins:adjust`). Permissions derive from `roleKey` + per-user `permissions[]` via `permissionsForRole`. Missing from what I read: whether every admin **page** calls `requireAdmin()`/`requirePermission` (the proxy checks only that a valid admin JWT exists; pages must authorise individually) — Phase 11 will enumerate.

## 4. Ownership / IDOR review (static)

| Endpoint family | Ownership rule found | Result |
|---|---|---|
| Live join tokens (`live/token`, `classes/[id]/livekit-token`, `v1/classes/[id]/token`) | `evaluateJoin`: user must be the booking's student or teacher (or ADMIN). Role from the **booking**, not the token claim ("Trust the booking, not the caller's claimed role"). | PASS (static) |
| `live/[sessionId]/end`, `/recording` | `handleEndClass`/recording: only booking's teacher or ADMIN | PASS (static) |
| `live/[sessionId]/meter`, `/status` | participant check (student or teacher of the booking) | PASS (static) |
| Chat (both directions) | requires an existing `Booking(studentId, teacherId)` pair; sender id from the token | PASS (static) |
| `students/classes/[id]/cancel`, `/reschedule` | `booking.studentId !== userId` → 403 (reschedule read; cancel's equivalent not located in my grep, verify in Phase 11) | PASS (reschedule) / unverified (cancel) |
| `students/recordings` | filters on `studentId = token.sub` | PASS (static) |
| Invoices download (web + v1) | `getInvoiceSignedUrl(id, {userId})` returns `forbidden` for non-owners (service body not read) | PASS (static), service review pending |
| Student/teacher profile, wallet, notifications, dashboards | all keyed by `auth.user.sub`, none take a user id from the request (sampled) | PASS (static) |
| Admin routes | permission-gated, targets are intended cross-user | n/a |
| `students/teacher/[id]` | any authenticated student can read an **APPROVED** teacher profile (public by design) | OK |

**Runtime IDOR tests (Student A vs B, Teacher A vs B, wallet, classroom): BLOCKED** — no test accounts/DB. The existing `tests/payment-security/05-idor.test.ts` runs against a fake DB and is **MOCKED**.

## 5. Not testable here
Expired/invalid/malformed/revoked token behaviour, refresh-reuse detection, lockout timing, 2FA, and session revocation all require running the apps. They are covered by unit tests in the repo (`route.test.ts`, `auth-service.test.ts`, `refresh/route.test.ts`, `login/route.lockout.test.ts`) whose execution I will report in Phase 11 (results will be labelled MOCKED where they use fake DBs).
