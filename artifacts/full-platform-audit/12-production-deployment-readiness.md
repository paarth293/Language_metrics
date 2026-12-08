# 12 — Production Configuration and Deployment Readiness (Phase 12)

Branch: `final-backend-audit` · Re-baselined at HEAD `44b6141` (2026-12-08)
Nothing was deployed, no infrastructure or credential was touched, no migration was run. Hosting consoles (Vercel, Supabase, Upstash, Cashfree, LiveKit, GitHub secrets) are **not visible** from here, so every "is X configured in production" question is **BLOCKED**, answered only from code and templates.

## 1. Inventory

| Area | Finding [V] |
|---|---|
| Apps / start commands | `admin-panel` :3001, `student-web` :3002, `teacher-web` :3000; `next build` / `next start`; root `npm run build` runs `prisma generate` then `build --workspaces` |
| Node | `.nvmrc` = 22; no `engines` field in any package.json |
| Hosting | Vercel implied (`apps/student-web/vercel.json`, workflow comments cite `*.vercel.app`; admin URL fallback `language-metrics-admin-panel.vercel.app`). No Dockerfile, compose, IaC, or Procfile. **Teacher-web and admin deployment config is not in the repo.** |
| Data stores | Postgres (Supabase pooler + `DIRECT_URL`), Redis (`REDIS_URL`, Upstash style), S3-compatible/Supabase storage (uploads, recordings, invoice PDFs) |
| Third parties | Cashfree, LiveKit Cloud (+ egress bucket), Zoho SMTP / Resend, Google OAuth, Sentry (optional) |
| Env templates | root `.env.example` (~55 keys), `apps/teacher-web/.env.example`, `apps/student-mobile/.env.example`; none for admin-panel or student-web |
| Env validation | `src/env.ts` in all three web apps, run at boot from `instrumentation.ts` (`validateEnvOnBoot`) → a misconfigured instance fails at start |
| Error reporting | Sentry (all three apps), enabled only if `SENTRY_DSN` set; event scrubbing implemented |
| Health | `/api/health` on every app (DB and Redis checks; student-web returns 503 when unhealthy, `no-store`); key-gated `/api/monitoring` on teacher-web |
| Scheduling | `student-web/vercel.json`: daily crons; GitHub Actions every 10 min for payments and sessions with `CRON_SECRET` |
| Migrations | `prisma migrate deploy` only via manual `npm run db:migrate:deploy`; **not part of any CI/deploy step** (`grep` of `.github`, vercel.json, package scripts) |
| CI | `quality.yml` (check:structure, typecheck, test, lint, `audit:web`, payment-security suite) on PR and pushes to `main`/`staging`; `security.yml` (gitleaks full history, Semgrep OWASP, `npm audit` high/critical); `mobile-ci.yml`; two cron workflows |
| Hooks | Husky pre-commit with lint-staged (ESLint) for teacher-web and admin-panel only |
| Security headers | HSTS (admin 2y; student/teacher 1y, preload), `X-Frame-Options`, `nosniff`, `Referrer-Policy` on all three; CSP on all three (student-web via a shared builder; admin now `img-src 'self' data:` after the other agent's change, no external image hosts); `Permissions-Policy` on admin and teacher-web only |
| CORS | Only `/api/v1/*` on student-web, for the mobile web build: explicit allow-list (`MOBILE_WEB_ALLOWED_ORIGINS`), Bearer auth, **no credentials header** |
| Cookies | httpOnly, `secure` in prod; Lax (student/teacher) / Strict (admin); HTTPS enforced via HSTS (redirect itself is the host's job) |
| Dev-only / mock switches | No `MOCK_*`/`DEV_*`/`BYPASS_*` env flags in source. 41 `NODE_ENV` gates, all of the "disable in production" kind that I read (mock notification POST routes, console OTP/email logging helpers `dev-console.ts`, in-memory session fallback) |
| Backups / recovery | Nothing in the repo (rely on Supabase backups: **BLOCKED**, unknown plan/retention). No documented restore drill |
| Graceful shutdown | Not applicable on serverless; `cron-lock` uses a dedicated connection that Postgres releases on disconnect |

## 2. Findings

| ID | Sev | Finding | Action |
|---|---|---|---|
| D-1 | **HIGH (ops safety)** | **Data-mutating scripts have no production guard**, and the local `.env` holds production credentials. `packages/database/scripts/{credit-coins,backfill-coins,seed-demo-accounts,seed-teachers}.ts`, `prisma/seed.mjs` (`npm run db:seed` loads `.env`) and `apps/admin-panel/scripts/create-admin.mjs` run against whatever `DATABASE_URL` resolves to. `credit-coins` credits coins; `seed-*` create demo users/teachers. One mistaken command pollutes or alters production. | **Fixed in Phase 13**: shared guard that refuses unless `CONFIRM_DB_HOST` equals the target host (see doc 13). |
| D-2 | MEDIUM | **Migrations are manual and outside CI/CD.** A deploy of code that expects a new column before `migrate deploy` ran (or the reverse) fails at runtime; there's no check that the deployed schema matches the code, and no `migrate status` gate. Latest migration is `20261207…payout_teacher_created_idx`. | Add a pre-deploy job: `prisma migrate status` must be clean, then `migrate deploy` (needs your approval and DB creds in CI; not applied). |
| D-3 | MEDIUM | **Backups/recovery are undocumented.** No RPO/RTO, no restore test, no record of PITR. For a payments + ledger system this is a gap. | Needs Supabase console access (**BLOCKED**). |
| D-4 | MEDIUM | **Settlement depends on GitHub Actions scheduled workflows** (best-effort timing, auto-disabled after 60 days of repo inactivity, no failure alert unless someone watches Actions). Vercel's own cron is daily only. | Add alert on workflow failure (or a heartbeat check); consider an external scheduler. |
| D-5 | MEDIUM | **Three apps, one release**: no manifest or version endpoint ties the three portals' API versions together, and deploy order is not enforced (e.g. a `packages/live-classes` change deployed to student-web but not teacher-web while both serve the same routes/webhooks). The 29 divergent duplicated routes (doc 04) multiply this risk. | Single release pipeline for all apps + a `/api/health` build SHA field. |
| D-6 | LOW | No `engines` field; CI uses `.nvmrc` (22) but hosts may pick another Node. | Add `engines.node` and pin on Vercel. |
| D-7 | LOW | `Permissions-Policy` missing on student-web (camera/microphone are used for classes there, so the policy must **allow** them, not block them; ensure the intended value is set explicitly). | Review. |
| D-8 | LOW | Pre-commit hook lints only teacher-web and admin-panel; student-web and packages are unguarded locally (CI still lints them). | Extend lint-staged. |
| D-9 | LOW | Admin panel and student-web have no `.env.example` of their own; onboarding depends on the root one. | Add. |
| D-10 | INFO | Production API base URLs: web apps use same-origin relative paths (no configuration risk); mobile uses `API_BASE_URL` from `eas.json`/env (value for production build **not verified**, **BLOCKED**). Whether each portal points at the same production database/Redis/Cashfree environment: **BLOCKED** (cannot read the hosting env). |
| D-11 | INFO | Webhook receivers exist on two apps (doc 08 E-6): confirm only one URL per provider is registered. | **BLOCKED** |

## 3. Release checklist (derived; needs a human with console access)
1. `prisma migrate status` against production reports "up to date" **before** the code deploy; apply new migrations first when they are backwards compatible.
2. Env diff: every key in `.env.example` has a value in the matching Vercel project (esp. `JWT_*`, `TOTP_ENCRYPTION_KEY`, `CRON_SECRET`, `CASHFREE_ENV=PRODUCTION`, `LIVEKIT_*`, `SENTRY_DSN`, `OPS_ALERT_WEBHOOK_URL`, `PAYMENT_ALERT_WEBHOOK_URL`, `MONITORING_API_KEY`, `MOBILE_WEB_ALLOWED_ORIGINS`).
3. Cashfree and LiveKit webhook URLs point at **one** app each; GitHub secret `APP_URL` is the student-web origin; `CRON_SECRET` matches.
4. Storage bucket: documents and ID proofs private (see doc 06 S-4), `temp/` lifecycle rule.
5. Smoke tests after deploy: `/api/health` ×3, login ×3, a sandbox booking, a webhook replay (idempotent), invoice email.
6. Confirm Supabase backup/PITR and run one restore drill.
