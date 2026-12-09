# Language Metrics — Production On-Call & Operational Runbook

**Version:** 1.0.0  
**Target System:** Production (Teacher Portal, Student Portal, Admin Panel)  
**Last Updated:** September 7, 2026

---

## 1. Incident Severity Matrix & SLA

| Severity | Definition | Target Response | Target Resolution (RTO) |
| :--- | :--- | :--- | :--- |
| **P1 - Critical** | Platform-wide outage, database corruption, or complete payment/video breakdown | < 5 minutes | < 1 hour |
| **P2 - High** | Degraded feature (e.g. video connection slow, search slow, Redis down with DB fallback) | < 15 minutes | < 4 hours |
| **P3 - Medium** | Non-critical component issue (e.g. avatar upload delayed, notification retry) | < 1 hour | < 24 hours |
| **P4 - Low** | Minor cosmetic defect or non-blocking UI inquiry | Next business day | Next sprint release |

---

## 2. Fast Rollback Procedure (RTO < 5 Minutes)

If a newly deployed release introduces unexpected exceptions or breaks core workflows:

1. **Vercel Instant Rollback (Fastest - < 60s):**
   - Open Vercel Project Dashboard (`teacher-web`, `student-web`, or `admin-panel`).
   - Navigate to **Deployments**.
   - Locate the last known good deployment.
   - Click the **`...`** menu and select **Instant Rollback**.
   - Confirm domain traffic promotion.

2. **Git Revert Procedure:**
   ```bash
   # Revert the faulty commit
   git revert <bad-commit-hash> -m 1
   git push origin main
   # Vercel CI/CD automatically detects the push and re-deploys (< 2 min)
   ```

---

## 3. Disaster Recovery Scenarios & Procedures

### Scenario 1: Database Outage or Data Corruption
- **Symptom**: Database connection timeouts or duplicate booking anomalies.
- **RTO**: < 1 hour | **RPO**: < 24 hours (Automated daily snapshots)
- **Mitigation Procedure**:
  1. Access Supabase Database Dashboard.
  2. Switch to **Backups** tab and select the most recent point-in-time snapshot.
  3. Initiate restore to new instance or current instance during a scheduled 10-minute maintenance window.
  4. Verify data integrity:
     ```sql
     SELECT COUNT(*) FROM "User";
     SELECT COUNT(*) FROM "Booking";
     ```
  5. Restart Next.js serverless functions (re-deploys cache warmers).

### Scenario 2: LiveKit Video Cloud Outage
- **Symptom**: Students/teachers receive connection errors entering `/live/[sessionId]`.
- **RTO**: Dependent on LiveKit status (< 30 min)
- **Mitigation Procedure**:
  1. Check LiveKit Cloud status (`https://status.livekit.io`).
  2. If down, activate platform notice banner via Admin Panel.
  3. Students whose classes were interrupted are granted automatic 100% coin refund via Admin Panel or `/api/students/classes/[id]/cancel`.

### Scenario 3: Payment Gateway (Cashfree) Outage
- **Symptom**: Order creation or webhook signature verification fails.
- **RTO**: < 24 hours (Queue-backed)
- **Mitigation Procedure**:
  1. Orders stay `CREATED` in the `PaymentOrder` table until Cashfree confirms a successful payment.
  2. Once Cashfree recovers, it retries webhooks; students can also re-run verification, which looks the order's payments up with Cashfree.
  3. No student is double-credited: settlement claims the order with a conditional `PAID` update and credits with an idempotency key.

### Scenario 4: Redis Cache Degradation
- **Symptom**: Redis connection timeouts reported in `/api/health`.
- **RTO**: 0 min (Automatic fail-open)
- **Mitigation Procedure**:
  1. The application architecture implements automatic fail-open / DB fallback when Redis is unreachable.
  2. API endpoints continue functioning directly against PostgreSQL.
  3. Restart Upstash Redis instance or verify network credentials (`REDIS_URL`).

---

## 4. Health & Performance Monitoring Endpoints

Each application exposes a deep probing health endpoint:
- `GET /api/health`
  - Validates PostgreSQL connectivity (`SELECT 1`).
  - Validates Redis responsiveness (`ping`).
  - Returns HTTP 200 when healthy, HTTP 503 when critical services are degraded.

---

## 5. Escalation & Contact Directory

- **Technical Lead**: Priyanshu Raj (Co-Founder & Technical Lead)
- **Full Stack Developer**: Paarth Gupta
- **Status Page**: `https://language-metrics.status.io`

---

## 6. Private File Storage

Teacher verification documents (ID proof, qualification, experience letters)
and chat attachments are personal data. They are stored in a private bucket
and are only ever handed out as signed links that expire after 10 minutes
(`packages/live-classes/src/private-files.ts`). The database stores a
reference such as `private:temp/<file>`, never a public URL.

### Turning it on

1. Create the bucket with public access **off**.
   - **S3 / R2:** a new bucket with "Block all public access" enabled and no
     bucket policy.
   - **Supabase:** Storage → New bucket → leave "Public bucket" unchecked.
2. Set `STORAGE_PRIVATE_BUCKET=<bucket name>` in **teacher-web, student-web
   and admin-panel** (all three sign links). The existing `STORAGE_*` or
   `SUPABASE_*` credentials are reused.
3. Redeploy. New uploads go to the private bucket from then on.

Until step 2 is done, uploads keep working through the public bucket and
production logs `storage: private upload stored publicly`. Treat that log
line as an alert.

### Checking it works

- Upload a document during teacher registration, then look at the row:
  `SELECT url FROM "TeacherDocument" ORDER BY "createdAt" DESC LIMIT 1;`
  It must start with `private:`.
- Open the teacher in the admin panel and click **View Document**: the link
  opens, and the same link stops working after 10 minutes.

### Moving files uploaded before the switch

Rows written earlier still hold public URLs. They keep working (readers pass
them through unchanged), but the files stay public until moved:

1. For each `TeacherDocument.url` and `ChatMessage.attachmentUrl` that is a
   public URL of your bucket, copy the object to the private bucket under the
   same key.
2. Update the row to `private:<key>`.
3. Delete the public object, and confirm its old URL now returns 403/404.

Do steps 1–2 for all rows before step 3, so no reader ever gets a dead link.

---

## 7. Admin Two-Factor Authentication

Every admin must use two-factor authentication (`apps/admin-panel/src/lib/two-factor.ts`).
An admin without it is sent to **Settings → Two-factor authentication** after
signing in, and admin APIs answer `403` until it is set up. It cannot be
turned off in production. `ADMIN_2FA_REQUIRED=false` relaxes it in local
development only.

### Resetting an admin who lost their phone and backup codes

Verify the admin's identity out of band first (video call, known phone
number). Then, with production database access:

```sql
UPDATE "User"
SET "totpEnabled" = false, "totpSecret" = NULL, "backupCodes" = '{}'
WHERE id = (SELECT "userId" FROM "AdminUser" WHERE email = '<admin email>');
```

The admin signs in with their password and is taken straight to setup again.
Record the reset (who asked, who verified, who ran it) in the incident log.

---

## 8. Account Deletion

A student who deletes their account is signed out and blocked at once
(`StudentProfile.deletionRequestedAt` is set). Thirty days later the nightly
`/api/cron/erase-accounts` job (student-web, 01:00 UTC) erases it
(`packages/live-classes/src/account-erasure.ts`):

| Erased | Kept (legal and accounting records) |
|---|---|
| Email, password, username, 2FA, all tokens | Bookings, class sessions, attendance |
| Name, photo link, date of birth, billing state | Payments, payment orders, coin ledger |
| OAuth links, devices, notifications | Invoices, with the payer details printed on them |
| Chat messages the student sent | Reviews, shown as "Deleted user" |

### When the job reports failures

`cron_failed` with scope `erase-accounts` means some accounts were not
erased. They are retried the next night. Two failed nights in a row need a
person: check the logs for `account erasure failed` and the user id.

### Not yet automatic

Files in storage are not removed by the job: the profile photo and
attachments of the deleted chat messages. Until that is automated, remove
them by hand for erased accounts (`User.deletedAt` is set).

### Undoing a request within the 30 days

If a student asks to keep their account before it is erased:

```sql
UPDATE "StudentProfile" SET "deletionRequestedAt" = NULL, status = 'ACTIVE'
WHERE "userId" = '<user id>';
```

After erasure this cannot be undone.
