# Invoice Generation & Delivery Implementation Plan

> **Important Note on Payment Gateway:** Although the request mentions Razorpay, the codebase currently uses **Cashfree** (`packages/live-classes/src/cashfree.ts`) for all live payments. Only legacy Prisma table/column mappings (`@map("razorpayOrderId")`, `@@map("RazorpayOrder")` in `packages/database/prisma/schema.prisma:403-404,951`) retain the Razorpay name. This plan integrates directly with the active Cashfree settlement flow (and works identically if another gateway settles into `Payment`).

---

## Step 1 & Step 2 Findings: Existing System & Risk Audit

### What Already Exists
- **Schema (`packages/database/prisma/schema.prisma`):**
  - `Payment` (`L396-411`): stores `amount` in **paise** (`Int`), `type` (`BOOKING | COIN_PURCHASE | REGISTRATION_FEE | RECORDING_FEE`, `L827-832`), `status` (`PENDING | SUCCESS | FAILED | REFUNDED`, `L834-839`), `gatewayOrderId`, `gatewayPaymentId`.
  - `PaymentOrder` (`L934-952`): stores `orderId`, `amount` in **rupees**, `currency` (`"INR"`), `status`, `receipt`, `paymentId`.
  - `Invoice` (`L614-632`) + `InvoiceStatus` (`DRAFT | ISSUED | PAID | CANCELLED | CREDIT_NOTE`, `L885-891`) + `BillingType` (`B2B | B2C`, `L893-896`) already exist as minimal stub models, **but are missing** `paymentId`, `currency`, line items, `emailSentAt`, `emailStatus`, `attempts`, `lastError`, and an atomic sequence counter.
- **UI & Permissions:**
  - `apps/admin-panel/src/app/(dashboard)/invoices/page.tsx` (`L10-71`) already lists `db.invoice.findMany()` with placeholder `"Generate Invoice"` (`L30-32`) and `"PDF"` (`L58`) buttons, gated in navigation by `"invoices:manage"` (`apps/admin-panel/src/lib/permissions.ts:13,36`, `navigation.ts:87-91`).
  - `apps/admin-panel/src/app/(dashboard)/payments/[id]/page.tsx` (`L35-38`) currently reverse-calculates 18% GST (`Total - Total / 1.18`) for display on booking payments.
  - `packages/student-portal/src/screens/Help.tsx:102` currently tells students to contact support for invoices.
- **Payer Types Today:**
  - **Students:** `COIN_PURCHASE` (`coins_<N>_...`, `packages/live-classes/src/coin-payments.ts:76-81`) and `RECORDING_FEE` (`rec_<uuid>_...`, `packages/live-classes/src/recording-payments.ts:58-61`). (`BOOKING` spends wallet coins—not direct gateway cash—though `PaymentType.BOOKING` exists in the enum.)
  - **Teachers:** No active teacher-payer Cashfree/Razorpay checkout routes exist today (all payment routes in `apps/teacher-web/src/app/api/payments/*` enforce `requireAuth(..., "STUDENT")`), although `PaymentType.REGISTRATION_FEE` (`schema.prisma:830`) and `Payment.userId` support any `User` (`STUDENT` or `TEACHER`). The invoice design below supports both student and teacher payers seamlessly.
- **Libraries & Infrastructure:**
  - **PDF library:** **None installed** (no `pdf-lib`, `@react-pdf/renderer`, `pdfkit`, or `puppeteer` in any `package.json`).
  - **Email:** `resend@^6.22.1` in root `package.json:67` and `packages/auth/package.json:14`; `apps/teacher-web/src/lib/zoho-mailer.ts` (`nodemailer` + `Resend` fallback) and `email.ts` (`Resend`). **`apps/student-web` currently has no email helper or dependency**, and neither `email.ts` nor `zoho-mailer.ts` accepts `attachments` yet (though both SDKs natively support `attachments: [{ filename, content: Buffer }]`).
  - **Storage:** `apps/student-web/src/lib/storage.ts` and `apps/teacher-web/src/lib/storage.ts` support `Buffer` uploads with `%PDF-` magic-byte checks (`L103,112-113`), **but currently upload publicly** (`ACL: "public-read"` for S3 at `student-web:214`, `getPublicUrl` for Supabase at `student-web:267-274`, and `getFileUrl` lacks a Supabase `createSignedUrl` branch).
  - **Env & Logging:** `apps/*/src/env.ts` validates boot env with `zod`; `@repo/logger` provides redacted JSON logging (`log`, `requestLogger`).

### Step 2 Risk Assessment (YES / NO with Proof)

1. **Is payment marked `SUCCESS` only after server-side signature or webhook verification (not from the browser redirect)? — YES.**
   - **Proof:** Browser verification (`apps/student-web/src/app/api/payments/verify-payment/route.ts:13-14`, `apps/student-web/src/app/api/students/payments/cashfree/verify/route.ts:12`) only passes `orderId`; `verifyCoinPayment` (`packages/live-classes/src/coin-payments.ts:112-119`) and `verifyRecordingPayment` (`packages/live-classes/src/recording-payments.ts:103-112`) fetch authoritative payment status from Cashfree (`fetchSuccessfulPayment`, `cashfree.ts:155`). Webhooks (`apps/student-web/src/app/api/webhooks/cashfree/route.ts:13-16`) verify HMAC-SHA256 (`verifyCashfreeWebhook`, `cashfree.ts:256-262`) and 5-minute timestamp freshness (`webhookTimestampFresh`, `cashfree.ts:247-253`). `Payment.status = "SUCCESS"` is set exclusively inside `settlePayment` (`coin-payments.ts:56-59`) and `settleRecordingPayment` (`recording-payments.ts:99`).
2. **Can the webhook run twice for the same payment (retries)? Is there idempotency today? — YES (can run twice, and settlement is idempotent today).**
   - **Proof:** Cashfree retries webhooks until HTTP 2xx, and checkout verify + cron reconciliation (`apps/student-web/src/app/api/cron/reconcile-payments/route.ts`) call the same functions. `settlePayment` (`coin-payments.ts:31-34, 52-53`) and `settleRecordingPayment` (`recording-payments.ts:79-87`) guard with `order.status === "PAID"` and an atomic `transitionOrder(...)` conditional `UPDATE` (`packages/live-classes/src/payment-order-status.ts:56-67`), plus `Payment.gatewayPaymentId @unique` (`schema.prisma:404`) and `CoinTransaction.idempotencyKey @unique` (`schema.prisma:153`). Duplicate runs exit early cleanly.
3. **Are there refunds or failed payments that need a credit note or no invoice? — YES.**
   - **Proof:** Failed/expired/duplicate orders (`payment-webhooks.ts:33-37`, `recording-payments.ts:91-98`) must **not** generate invoices. For refunds, `refundPaymentOrder` (`packages/live-classes/src/payment-refunds.ts:48-114`) and `handleCashfreeWebhook` (`payment-webhooks.ts:39-57`) handle full and partial refunds: full refunds update the original `Payment` to `"REFUNDED"` and insert a new `Payment` row with `gatewayPaymentId: "refund:${refundId}"` (`payment-refunds.ts:92-96`). Refund `Payment` rows must be excluded from regular tax invoice generation and handled separately (see Section 10).
4. **Does each payment have enough data for an invoice (payer name, email, address/state, item description, amount, tax)? — NO (partially missing today).**
   - **Proof:** `User.email` (`schema.prisma:14`), `StudentProfile.name` (`L60`) / `TeacherProfile.name` (`L79`), `Payment.amount` (paise, `L401`), `Payment.type` (`L400`), and `PaymentOrder.receipt` (`L943`) exist. **Missing:** (a) payer billing address, state/place-of-supply, and optional B2B GSTIN (`cashfree.ts:126` only sends `customer_id` and placeholder phone); (b) seller business/GST settings; (c) stored itemized description/subtotal/tax breakdown per `Payment` (only `Booking` display reverses 18% GST in `payments/[id]/page.tsx:35-38`).

---

## 1. Current Payment Flow

1. **Order Creation:** The student selects a coin package or class recording in the web/mobile UI. The backend (`apps/student-web/src/app/api/payments/create-order/route.ts` or `.../students/payments/cashfree/order/route.ts`, plus `teacher-web` mirrors) resolves the server-side price, inserts a `PaymentOrder` row (`status: "CREATED"`, amount in rupees), and opens an order with Cashfree (`packages/live-classes/src/open-payment-order.ts`).
2. **Gateway Payment & Confirmation:** The browser completes Cashfree checkout. Three idempotent paths confirm payment:
   - Browser verification (`POST /api/payments/verify-payment` or `.../cashfree/verify`) queries Cashfree directly.
   - Cashfree server webhook (`POST /api/webhooks/cashfree`) verifies the HMAC-SHA256 signature and timestamp.
   - A 10-minute reconciliation cron (`GET /api/cron/reconcile-payments` on `student-web`) sweeps unconfirmed orders.
3. **Settlement (`SUCCESS`):** All three paths call `settlePayment` (`packages/live-classes/src/coin-payments.ts`) or `settleRecordingPayment` (`packages/live-classes/src/recording-payments.ts`). Inside a `db.$transaction`, the `PaymentOrder` conditionally moves to `"PAID"`, a `Payment` record is created with `status: "SUCCESS"` and `amount` in **paise**, and coins are credited or the recording is unlocked.

---

## 2. Invoice Data Model (Prisma)

Extend the existing `Invoice` model (`packages/database/prisma/schema.prisma:614-632`) additively and add `InvoiceLineItem` + `InvoiceSequence` (or PostgreSQL sequence) so there is a strict 1-to-1 link per `Payment` and full delivery/retry tracking.

### Proposed Additive Schema Changes
- **New `InvoiceSequence` model** (keyed by financial year, e.g. `"2026-27"`):
  - `fiscalYear String @id`
  - `lastNumber Int @default(0)`
  - `updatedAt DateTime @updatedAt`
- **Additive fields on `Invoice`** (keep existing columns `id`, `invoiceNumber`, `orderId`, `userId`, `billingType`, `customerGstin`, `grossAmount` [= subtotal ex-tax in paise], `cgstPct`, `sgstPct`, `igstPct`, `taxAmount`, `totalAmount` [= total in paise], `status`, `pdfUrl` [legacy/deprecated], `creditNoteNumber`, `createdAt`, `updatedAt`):
  - `paymentId String? @unique @db.Uuid` (unique FK to `Payment.id`, `onDelete: Restrict`; nullable only for additive migration compatibility with any pre-existing rows)
  - `currency String @default("INR")`
  - `payerName String?`
  - `payerEmail String?`
  - `payerState String?`
  - `placeOfSupply String?`
  - `sacCode String?`
  - `gstRatePct Int @default(0)` (e.g., `18` or basis points if fractional rates are needed)
  - `lineItems Json?` (or normalized `InvoiceLineItem[]` relation: `[{ description, sacCode, quantity, unitPricePaise, subtotalPaise, taxPaise, totalPaise }]`)
  - `pdfStoragePath String?` (private storage key, e.g. `invoices/2026-27/LM-2026-27-000001.pdf` — never a public URL)
  - `pdfGeneratedAt DateTime?`
  - `emailStatus InvoiceEmailStatus @default(PENDING)` (`PENDING | SENT | FAILED_EMAIL | SKIPPED`)
  - `emailSentAt DateTime?`
  - `attempts Int @default(0)`
  - `lastError String?`
  - Relations & Indexes: `payment Payment? @relation(fields: [paymentId], references: [id], onDelete: Restrict)`, `user User @relation(fields: [userId], references: [id], onDelete: Restrict)`, `@@index([userId, createdAt])`, `@@index([status])`, `@@index([emailStatus])`
- **Add to `InvoiceStatus` enum (`schema.prisma:885-891`):**
  - `PDF_FAILED` (or track PDF failure via `status: DRAFT` + `pdfStoragePath: null` + `lastError`, and `ISSUED` once PDF succeeds; adding `PDF_FAILED` makes retries explicit and queryable).
- **Optional additive billing fields on `StudentProfile` / `TeacherProfile` (or `User`):**
  - `billingState String?`, `billingAddress String?`, `gstin String?` (for future B2B / state capture without breaking existing signups).

---

## 3. Invoice Numbering

- **Format:** `LM/<FY>/<6-digit-zero-padded>` (e.g., `LM/2026-27/000001`).
  - Indian Financial Year (`FY`): April 1 – March 31 in `Asia/Kolkata` (`IST`), e.g., Apr 2026–Mar 2027 → `"2026-27"`.
- **Concurrency-Safe Sequential Generation (Zero Duplicates):**
  - Inside a `db.$transaction` when creating the `Invoice` row (and **only** after `Payment.status === "SUCCESS"` is confirmed):
    ```sql
    INSERT INTO "InvoiceSequence" ("fiscalYear", "lastNumber", "updatedAt")
    VALUES ($1, 1, NOW())
    ON CONFLICT ("fiscalYear")
    DO UPDATE SET "lastNumber" = "InvoiceSequence"."lastNumber" + 1, "updatedAt" = NOW()
    RETURNING "lastNumber";
    ```
  - Postgres acquires a row-level lock on the `"InvoiceSequence"` row for that `fiscalYear` during the `INSERT ... ON CONFLICT DO UPDATE`, serializing concurrent payments so two payments finishing at the exact same millisecond always receive strictly sequential, distinct numbers (`000001`, `000002`).
  - Because the `Invoice` insert (`paymentId @unique` + `orderId @unique`) happens in the **same** transaction, if a duplicate call attempts to insert a second invoice for the same `paymentId`, the unique constraint rolls back the transaction (including the sequence increment!)—preventing gaps and duplicates.

---

## 4. Business Details & Tax Configuration

**Zero hardcoded business values.** All seller & tax configuration will be read from environment variables (with optional `PlatformSetting` overrides in DB if needed later). **You must supply these values before enabling live invoicing:**

| Setting / Env Var | Purpose | Example Placeholder (Do Not Hardcode) |
| --- | --- | --- |
| `INVOICE_SELLER_NAME` | Registered legal entity name | e.g., `Language Metrics Pvt. Ltd.` |
| `INVOICE_SELLER_GSTIN` | 15-character GSTIN (or blank if unregistered) | `29XXXXXXXXXX1ZX` |
| `INVOICE_SELLER_ADDRESS` | Registered business address | Full street, city, PIN |
| `INVOICE_SELLER_STATE` | Seller state name & 2-digit GST state code | e.g., `Karnataka (29)` |
| `INVOICE_SAC_CODE` | HSN/SAC service code (e.g. online education SAC) | e.g., `999293` / `999299` |
| `INVOICE_GST_RATE_PCT` | GST percentage (integer, e.g. `18` or `0`) | `18` |
| `INVOICE_PRICES_TAX_INCLUSIVE` | `"true"` if checkout amount already includes GST (matches `payments/[id]/page.tsx:35-38`), `"false"` if additive | `"true"` |
| `INVOICE_DEFAULT_PLACE_OF_SUPPLY` | Fallback state when payer state is not yet collected | e.g., Seller's state |
| `INVOICE_EMAIL_FROM` | Verified sender address on Resend/Zoho | e.g., `Language Metrics <billing@languagemetrics.in>` |
| `INVOICE_PREFIX` | Invoice number prefix | `"LM"` |

- **Tax Split Rule (CGST/SGST vs IGST):**
  - All monetary math uses integer **paise** (`Math.round` only once at subtotal extraction: `totalPaise = payment.amount`; if tax-inclusive: `grossAmount = Math.round((totalPaise * 100) / (100 + gstRatePct))`, `taxAmount = totalPaise - grossAmount` so `grossAmount + taxAmount === payment.amount` **to the exact paisa**).
  - If `payerState` matches `INVOICE_SELLER_STATE`: split `taxAmount` into `cgstPct = gstRatePct / 2`, `sgstPct = gstRatePct / 2`, `igstPct = 0` (handling odd 1-paisa rounding cleanly on the PDF/summary).
  - If `payerState` differs (or when unregistered / IGST applies): `cgstPct = 0`, `sgstPct = 0`, `igstPct = gstRatePct`. If `INVOICE_SELLER_GSTIN` is empty / `gstRatePct = 0`, `taxAmount = 0` and the PDF header says `"Receipt / Bill of Supply"` instead of `"Tax Invoice"`.

---

## 5. PDF Generation Approach (Vercel Serverless)

- **Recommended Library:** **`pdf-lib`** (`pdf-lib` + `@pdf-lib/fontkit` if custom Unicode font like Noto Sans / Manrope is embedded for `₹` symbol support).
- **Why `pdf-lib` over Puppeteer/Playwright or `@react-pdf/renderer`:**
  - **No headless browser:** Puppeteer/Chromium exceeds Vercel's serverless bundle size limits (~50–250 MB), adds multi-second cold-start latency, and frequently triggers `504` timeouts.
  - **Lightweight & deterministic:** `pdf-lib` is pure JavaScript (~300 KB), has zero native binary/canvas dependencies, works identically in Node.js serverless functions on Vercel and local Vitest unit tests, and produces a `Uint8Array` / `Buffer` in <20 ms.
  - **Note on Currency Symbol:** Standard PDF Helvetica lacks the `₹` glyph (`U+20B9`); either embed a small subset TTF font (e.g. `Manrope` / `NotoSans` from `apps/admin-panel/src/app/fonts/` or `Rs.`/`INR` fallback if font missing) so `₹` renders reliably in every PDF viewer.

---

## 6. Storage (Private Bucket + Short-Lived Signed URLs)

- **Private Bucket Only:** Never store or return public URLs (`public/uploads` or S3 `ACL: "public-read"` or Supabase `getPublicUrl`).
  - Add a dedicated private bucket env var: `INVOICE_STORAGE_BUCKET` (or reuse `STORAGE_BUCKET` with a dedicated private `uploadPrivateBuffer` path and **no** `public-read` ACL).
  - Storage key pattern: `invoices/<fiscalYear>/<safeInvoiceNumber>.pdf` (e.g. `invoices/2026-27/LM-2026-27-000001.pdf`).
- **Signed URL & Proxy Download Flow:**
  - Extend `packages/storage` (or shared storage module used by `student-web`, `teacher-web`, `admin-panel`) with:
    - `uploadPrivateFile(buffer, key, "application/pdf")` — S3 `PutObjectCommand` **without** `ACL: "public-read"`, or Supabase `storage.from(bucket).upload(key, buffer, { contentType: "application/pdf", upsert: true })`.
    - `getSignedPrivateFileUrl(key, expiresInSeconds = 120)` — S3 `getSignedUrl` (`@aws-sdk/s3-request-presigner`) or Supabase `storage.from(bucket).createSignedUrl(key, 120)`.
    - `downloadPrivateFile(key)` — fetches buffer directly from S3/Supabase when needed for email attachment retries without regenerating the PDF!
  - **Production Guard:** Refuse `"local"` storage for invoices in `NODE_ENV === "production"` (Vercel serverless FS is ephemeral and `public/uploads` is publicly accessible). In local dev/test, store in a non-public `.data/invoices/` directory outside `public/` and stream via the authenticated download route.

---

## 7. Email Sending

- **Provider & Reuse:** Use **Resend** (`resend@^6.22.1`, already in root `package.json:67` and `packages/auth`) via a shared `packages/live-classes` or `packages/auth/src/invoice-email.ts` helper (or `apps/teacher-web/src/lib/zoho-mailer.ts` if SMTP is preferred—configurable, with Resend as primary recommended transactional sender because `student-web` processes all payments and has no Zoho dependency).
- **Important Bug Fix While Reusing:** Always check `{ data, error }` returned by `resend.emails.send(...)` (existing `teacher-web/src/lib/email.ts:78-100` ignores `{ error }`!). Set `AbortSignal.timeout(10_000)`.
- **Payload & Template:**
  - `from`: `process.env.INVOICE_EMAIL_FROM`
  - `to`: payer's `User.email`
  - `subject`: `Invoice ${invoice.invoiceNumber} from ${sellerName}`
  - `attachments`: `[{ filename: "${invoiceNumber}.pdf", content: pdfBuffer, contentType: "application/pdf" }]` (plus a link to the authenticated portal invoices page—never a long-lived public PDF URL).
- **Isolation & Retries:**
  - Invoice creation, PDF upload, and email sending run **outside** the `settlePayment` / `settleRecordingPayment` database transaction (`after` commit), wrapped in `try/catch`.
  - If email sending fails: update `Invoice.emailStatus = "FAILED_EMAIL"`, increment `attempts`, store a redacted short `lastError`, and **never** throw back to the payment verification or webhook response. The `Payment` stays `SUCCESS`.

---

## 8. Trigger Design, Idempotency & Retries

```
Checkout Verify / Cashfree Webhook / Reconcile Cron
   └─▶ settlePayment() / settleRecordingPayment()  [DB Transaction: PaymentOrder=PAID, Payment=SUCCESS]
          │ (returns settled paymentId when newly paid, or existing paymentId)
          ▼
   ensureInvoiceForPayment(paymentId)  [Non-blocking, outside payment Tx]
          ├─ Step A (Idempotent DB Claim):
          │   • Check Invoice by paymentId (@unique). If already PDF uploaded & email SENT -> return.
          │   • If missing, run Tx: increment InvoiceSequence + create Invoice (status: DRAFT, emailStatus: PENDING).
          │   • Concurrent trigger hits @unique(paymentId) -> reads existing Invoice row.
          ├─ Step B (PDF Generation + Private Upload, if !pdfStoragePath):
          │   • Generate PDF buffer via pdf-lib -> upload to private bucket -> update Invoice (pdfStoragePath, pdfGeneratedAt, status: ISSUED).
          │   • On failure: mark status = PDF_FAILED, save redacted lastError, increment attempts, log error (do NOT fail payment!).
          └─ Step C (Atomic Email Claim + Send, if pdfStoragePath && emailStatus in [PENDING, FAILED_EMAIL]):
              • Conditional update: claim emailStatus = SENDING (or lock with attempts < MAX) where emailStatus IN (PENDING, FAILED_EMAIL) so 2 concurrent webhooks cannot send 2 emails!
              • Send email via Resend with PDF attachment.
              • On success: update emailStatus = SENT, emailSentAt = now(), lastError = null.
              • On failure: update emailStatus = FAILED_EMAIL, attempts += 1, save redacted lastError.
```

- **Retry Paths:**
  1. **Automated Cron Retry:** Add `processPendingInvoices({ limit: 25 })` inside the existing 10-minute payment reconciliation cron (`apps/student-web/src/app/api/cron/reconcile-payments/route.ts` under `withCronLock`)—or a dedicated step in it—to pick up:
     - `Payment` rows with `status = "SUCCESS"` (non-refund) missing an `Invoice` row (in case the serverless process crashed right after commit).
     - `Invoice` rows with `status = "PDF_FAILED"` or `emailStatus = "FAILED_EMAIL"` where `attempts < 5`.
  2. **Manual Admin Retry:** Wire `"Resend Invoice"` / `"Generate / Retry"` buttons in `apps/admin-panel/src/app/(dashboard)/invoices/page.tsx` -> `POST /api/admin/invoices/[id]/resend` (also regenerates PDF first if `pdfStoragePath` is missing).

---

## 9. Access Control, API Routes & UI

- **Strict Ownership Enforcement:**
  - **Student / Teacher Download:** `GET /api/invoices/[id]/download` (in `student-web` & `teacher-web`) and `GET /api/v1/invoices/[id]/download` (in `student-web` for `student-mobile`):
    - Requires authenticated session (`requireAuth` / `requireMobileAuth`).
    - Queries `db.invoice.findUnique({ where: { id } })`.
    - Verifies **`invoice.userId === auth.user.sub`**; otherwise returns **`403`** or **`404`** (consistent 404 prevents ID enumeration).
    - Checks `invoice.pdfStoragePath`; generates a short-lived (120s) signed URL (or streams the PDF with `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="..."`, `Cache-Control: private, no-store`).
  - **Student / Teacher List:** `GET /api/invoices` (filtered strictly by `where: { userId: auth.user.sub }`) + `GET /api/v1/invoices` for mobile.
  - **Admin Panel:**
    - `GET /api/admin/invoices/[id]/download`: calls `requireApiAdmin(request, "invoices:manage")` -> downloads/streams or redirects to 120s signed URL for any invoice.
    - `POST /api/admin/invoices/[id]/resend`: calls `requireApiAdmin(request, "invoices:manage")` + `assertSameOrigin()` -> retries PDF/email and records `AdminAuditLog` (`INVOICE_RESENT`).
    - `POST /api/admin/payments/[id]/invoice`: generates missing invoice for a `SUCCESS` `Payment` (wires the existing dead `"Generate Invoice"` button).
- **UI Places:**
  - **Student Portal (`packages/student-portal/src/screens/Wallet.tsx` & `Help.tsx`):** Show a "Receipts & Invoices" table/section listing the student's invoices with a Download PDF button (and update `Help.tsx:102` FAQ).
  - **Teacher Portal (`apps/teacher-web/src/app/teacher/earnings/page.tsx` or `/teacher/invoices`):** Show any teacher-paid invoices (`userId === teacher.id`) with Download PDF.
  - **Admin Panel (`apps/admin-panel/src/app/(dashboard)/invoices/page.tsx` & `payments/[id]/page.tsx`):** Wire the existing `"PDF"` button, add `"Resend Email"` button, display `emailStatus` badge, and link each `Payment` detail page to its `Invoice`.

---

## 10. Refunds & Credit Notes

- **Scope Decision:** Automated GST **Credit Note PDF generation is marked OUT OF SCOPE for Phase 1**, while preserving full compatibility with the existing schema (`InvoiceStatus.CREDIT_NOTE`, `Invoice.creditNoteNumber` at `schema.prisma:629,890`):
  - **Phase 1 Behaviour on Refund:**
    1. Exclude `"refund:*"` `Payment` rows (`gatewayPaymentId.startsWith("refund:")`) from invoice generation.
    2. When `refundPaymentOrder` (`packages/live-classes/src/payment-refunds.ts`) completes a full refund (`REFUNDED`), update any linked `Invoice.status` to `CANCELLED` (or leave `ISSUED` with an admin badge `"Refunded — Credit Note Needed"` so accounting knows to issue a credit note in Phase 2).
  - **Phase 2 (Optional Follow-up):** Generate sequential Credit Note numbers (`LM-CN/<FY>/000001`) linked to the original `Invoice.creditNoteNumber` and email a Credit Note PDF on full/partial refunds.

---

## 11. Security & Privacy

- **Zero Secrets or PII in Logs:** Never log `payerEmail`, full names, GSTINs, signed URLs, or storage credentials in `@repo/logger` (`log` / `requestLogger`). Log only `{ invoiceId, invoiceNumber, paymentId, orderId, userId, emailStatus }` and pass errors through `@repo/logger`'s `redact()` (note: `@repo/logger` does *not* automatically redact standard email addresses—mask or omit emails before calling `log.*`, e.g., never pass `payerEmail` in log fields).
- **Input Validation:** Validate all route params (`id` UUID format via `zod`), pagination limits, and `orderId` formats.
- **Rate Limiting:** Rate-limit `GET /api/.../invoices/[id]/download` (e.g., 30 req/min/user) and `POST /api/admin/invoices/[id]/resend` (e.g., 10 req/min/admin) using existing `rateLimit` / `rateLimitRedis` helpers.
- **CSRF & Cache Headers:** Require `assertSameOrigin()` on admin `POST` actions; return `Cache-Control: private, no-store` on all invoice API and PDF responses.

---

## 12. Test Plan (Checklist Coverage)

Every item from the required checklist will have automated Vitest unit/integration tests (mocking Resend, S3/Supabase storage, and Cashfree):

1. **Payment success creates exactly ONE invoice:** Calling `settlePayment` / `settleRecordingPayment` for a `COIN_PURCHASE` or `RECORDING_FEE` creates `Payment` (`SUCCESS`) and exactly one `Invoice`.
2. **Same webhook sent twice gives ONE invoice and ONE email:** Invoking `handleCashfreeWebhook` twice with identical `PAYMENT_SUCCESS_WEBHOOK` payloads triggers `ensureInvoiceForPayment` safely and verifies Resend `send` is called **once**.
3. **Two payments at the same moment get different invoice numbers:** Concurrent `ensureInvoiceForPayment` calls on two distinct `Payment` rows produce sequential, unique numbers (`LM/2026-27/000001` and `LM/2026-27/000002`) with no collisions.
4. **Amount, tax, and total on the PDF match the `Payment` record:** Extract text from the generated `pdf-lib` buffer and assert `grossAmount + taxAmount === payment.amount` (and invoice number, date, payer name/email, item description, seller details).
5. **Email fails:** Mock Resend rejection/error `{ error: ... }` -> verify `Payment.status` remains `"SUCCESS"`, `Invoice` is saved with `pdfStoragePath` populated and `emailStatus: "FAILED_EMAIL"`, `attempts` increments, and calling retry succeeds and sets `emailStatus: "SENT"`.
6. **PDF generation fails:** Mock `pdf-lib`/storage throw -> verify `Payment.status` remains `"SUCCESS"`, `Invoice.status === "PDF_FAILED"`, `lastError` is recorded (redacted), error is logged, and retry generates/uploads PDF and sends email.
7. **Access control:** Student A calling `GET /api/invoices/[studentBInvoiceId]/download` (and `/api/v1/invoices/...`) receives `403` or `404`; Student A's own invoice succeeds; non-admin calling admin resend receives `401`/`403`.
8. **Failed or pending payments create no invoice:** `PAYMENT_FAILED_WEBHOOK`, `CREATED` orders, `DUPLICATE` recording orders, and `refund:*` `Payment` rows produce zero `Invoice` rows.
9. **Works for both student and teacher payers:** Tested with both `UserRole.STUDENT` (`StudentProfile`) and `UserRole.TEACHER` (`TeacherProfile`, e.g. `REGISTRATION_FEE` payment).

---

## 13. Implementation Phases & Files to Change

### Phase 1: Schema, Env Validation & Private Storage Helper
- `packages/database/prisma/schema.prisma` — Add `InvoiceSequence` model, `InvoiceEmailStatus` enum, `PDF_FAILED` to `InvoiceStatus`, and additive fields/relations on `Invoice`, `Payment`, `User`.
- `packages/database/prisma/migrations/<timestamp>_add_invoice_generation/migration.sql` — Additive migration only (`CREATE TABLE`, `ALTER TABLE ADD COLUMN`, `CREATE UNIQUE INDEX`).
- `packages/database/src/index.ts` — Re-export `InvoiceEmailStatus`.
- `apps/student-web/src/env.ts`, `apps/teacher-web/src/env.ts`, `apps/admin-panel/src/env.ts`, `.env.example` — Validate new `INVOICE_*` and `RESEND_API_KEY` env vars (optional feature group when invoicing is disabled, validated if partly set).
- `apps/student-web/src/lib/storage.ts`, `apps/teacher-web/src/lib/storage.ts` (or shared `@repo/storage` / `@repo/live-classes` storage helper) — Add private upload, buffer download, and Supabase/S3 120s signed URL helpers.

### Phase 2: PDF Generator, Tax Calculator, Email Sender & Invoice Service
- `package.json`, `packages/live-classes/package.json` — Add `pdf-lib` (and `@pdf-lib/fontkit` if embedding font for `₹`) and `resend`.
- `packages/live-classes/src/invoice-config.ts` — Read & validate seller details and GST config from `process.env`.
- `packages/live-classes/src/invoice-pdf.ts` — `pdf-lib` GST Tax Invoice / Receipt PDF builder.
- `packages/live-classes/src/invoice-email.ts` — Resend email sender with PDF attachment, checking `{ data, error }`, 10s timeout, masked logging.
- `packages/live-classes/src/invoices.ts` — `ensureInvoiceForPayment`, `retryInvoice`, `processPendingInvoices`, sequential `InvoiceSequence` numbering, GST split math.
- `packages/live-classes/src/index.ts` — Export invoice service functions & types.

### Phase 3: Payment Triggers, Cron Retry & Download/Admin APIs
- `packages/live-classes/src/coin-payments.ts`, `recording-payments.ts`, `payment-webhooks.ts`, `payment-reconciliation.ts` — Return `paymentId` from settlement and invoke `ensureInvoiceForPayment(paymentId)` outside the payment DB transaction (`try/catch` safe).
- `apps/student-web/src/app/api/cron/reconcile-payments/route.ts` — Run `processPendingInvoices()` inside the locked cron run.
- `apps/student-web/src/app/api/invoices/route.ts`, `apps/student-web/src/app/api/invoices/[id]/download/route.ts`, `apps/student-web/src/app/api/v1/invoices/route.ts`, `apps/student-web/src/app/api/v1/invoices/[id]/download/route.ts`.
- `apps/teacher-web/src/app/api/invoices/route.ts`, `apps/teacher-web/src/app/api/invoices/[id]/download/route.ts`.
- `apps/admin-panel/src/app/api/admin/invoices/[id]/download/route.ts`, `apps/admin-panel/src/app/api/admin/invoices/[id]/resend/route.ts`, `apps/admin-panel/src/app/api/admin/payments/[id]/invoice/route.ts`.

### Phase 4: UI Integration & Automated Tests
- `packages/student-portal/src/screens/Wallet.tsx`, `Help.tsx` — Add student invoice list & download button.
- `apps/teacher-web/src/app/teacher/earnings/page.tsx` — Show teacher-paid invoices if any exist.
- `apps/admin-panel/src/app/(dashboard)/invoices/page.tsx`, `payments/[id]/page.tsx` — Wire `"PDF"`, `"Resend"`, and `"Generate Invoice"` buttons + status badges.
- `packages/live-classes/src/invoices.test.ts` + route tests in `apps/student-web` and `apps/admin-panel` covering all 9 checklist items.

---

## 14. Risks, Open Questions & Rollback Plan

### Risks
- **Serverless timeout if PDF + upload + email runs synchronously inside webhook:** Mitigated by keeping `pdf-lib` (<20 ms) + 10s Resend timeout, and ensuring any timeout/error is caught cleanly so the webhook still returns 200 after `Payment` commits (and cron retries the invoice).
- **Supabase Storage private bucket configuration:** Uploading to an existing public bucket won't enforce privacy—a dedicated **private** bucket in Supabase Storage / S3 is required.
- **Missing payer address/state:** Until checkout collects billing state/GSTIN, all invoices default to B2C using `INVOICE_DEFAULT_PLACE_OF_SUPPLY`.

### Open Questions for You Before Implementation
1. **Seller & GST details:** Please share your exact `INVOICE_SELLER_NAME`, `INVOICE_SELLER_GSTIN` (or confirm if not yet GST-registered), `INVOICE_SELLER_ADDRESS`, `INVOICE_SELLER_STATE`, `INVOICE_SAC_CODE`, `INVOICE_GST_RATE_PCT` (e.g., `18`), and whether current coin/recording prices are **GST-inclusive** (`true`, matching `payments/[id]/page.tsx:35-38`).
2. **Email provider:** Confirm using **Resend** (`RESEND_API_KEY` + verified `INVOICE_EMAIL_FROM` domain) vs Zoho SMTP.
3. **Refunds / Credit Notes:** Confirm **Phase 1 = mark refunded invoices clearly / out-of-scope for Credit Note PDFs**, or whether you want Credit Note PDFs included in Phase 1.
4. **Teacher payments:** Confirm whether teachers currently have any fee/subscription checkout flow to build, or if teacher payer support only needs to handle future `Payment` rows tied to a `TEACHER` `User`.

### Rollback Plan
1. Disable invoice auto-triggering via feature flag (`INVOICE_ENABLED="false"`) or revert the merge commit on `main` (`git revert <hash>` / Vercel Instant Rollback).
2. Because all schema changes are strictly **additive** (new `InvoiceSequence` table and nullable/defaulted columns on `Invoice`), existing checkout, coin crediting, recording unlocks, and refunds continue working untouched without rolling back the database migration.
