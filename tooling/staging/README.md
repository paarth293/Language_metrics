# Local staging stack

A throwaway Postgres and Redis, real migrations, seeded data, and the three
apps running as production builds, cut off from every real service. Use it to
run the end-to-end workflows, check layouts, and time pages, without ever
touching the hosted database.

Needs Docker Desktop running.

```bash
npm run staging:up        # Postgres :55432 + Redis :56379, migrate, seed (wipes staging data)
npm run staging:build     # production builds of all apps, against staging
npm run staging:start     # teacher :3000, admin :3001, student :3002
npm run test:staging      # workflows + layouts (another terminal)
npm run staging:down      # remove the containers and their data
```

Reseed (`node tooling/staging/setup.mjs`) before each full `test:staging`
run: the workflows change data (they approve and reject teachers, book and
cancel classes).

## What keeps it isolated

`run.mjs` starts every command with the database and Redis pointed at the
containers and every external service blanked: payments (Cashfree), email
(Zoho, Resend), video (LiveKit), storage, Google sign-in, alert webhooks.
Next.js loads each app's `.env` underneath, but keeps any variable already
set, even an empty one, so the real values in those files are never used.
`setup.mjs` and the suite's database helper refuse any host but localhost.

Staging-only keys (JWT pair, TOTP and cron secrets) are generated once into
`.secrets.json`, which is gitignored.

## Accounts

All use the password `Staging#2026pass`.

| Role | Email | Notes |
|---|---|---|
| Admin | staging-admin@example.test | Super Admin. Sets up 2FA on first sign-in, as production requires |
| Student | staging-student@example.test | 5,000 coins |
| Teacher | staging-teacher@example.test | Approved, available at any time |
| Pending teachers | staging-pending-1..3@example.test | Awaiting approval |

Plus 2,000 students, 80 teachers, and 20,000 bookings and payments over 150
days, so lists and dashboards behave as on a live platform.

## Timing pages like production

Local Postgres answers in well under a millisecond. Production is ~80 ms
away, and each serverless instance gets one pooled connection, so queries
queue behind each other. To see that cost locally:

```bash
node tooling/staging/latency-proxy.mjs 80      # :55433 -> :55432, +80 ms round trip
npm run perf:dashboard                          # starts its own admin server on :55433
```

`perf:dashboard` needs the admin-panel build and port 3001 free. Results
are appended to `tests/staging/results/dashboard-timing.jsonl`.

The admin dashboard rewrite, measured this way (median of 7 cold and 10
warm loads, 2026-12-09):

| | before | after |
|---|---|---|
| first load after a server start | 4.26 s | 1.76 s |
| repeat load | 0.68 s | 0.53 s |
