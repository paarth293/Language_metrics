# International payments, currency, coins and tax — audit, plan, and status

Branch: `payment-fix`. Written 2026-12-08. **International checkout is NOT production-ready** (see §7).

## 1. How money flows today

```
Student picks pack (COIN_PACKAGES, 1 coin = ₹1)           packages/api-contracts/src/wallet.ts
  └─ resolveCoinPackage(): INR only, price from server list  (rejects any other currency)
      └─ createCoinPaymentOrder()                            packages/live-classes/src/coin-payments.ts
          ├─ PaymentOrder row CREATED (amount = whole rupees, currency "INR")
          └─ createCashfreeOrder()  order_currency hard-coded "INR"
Cashfree checkout (browser)
  ├─ webhook  /api/webhooks/cashfree  HMAC-SHA256 + 5-min timestamp  ┐
  ├─ verify   /api/payments/verify-payment (asks Cashfree, not the browser) ├─ settlePayment() — one DB transaction:
  └─ cron     /api/cron/reconcile-payments (10 min)                  ┘   order CREATED→PAID (conditional UPDATE)
                                                                         + Payment row (amount = paise, SUCCESS)
                                                                         + credit() coins, idempotencyKey cashfree:<orderId>
  └─ after(): ensureInvoiceForPayment() → Invoice (GST from env) → PDF (pdf-lib) → private storage → Zoho/Resend email
Class booking: coins held (HOLD) → settled by LiveKit webhook → Booking.amountPaid/commissionAmount/teacherEarnings (COINS, 30% commission)
Teacher: earnings read from Booking aggregates; Payout rows (Int, no currency) created by admin
Refund: admin → refundPaymentOrder(): claim REFUND_PENDING → Cashfree refund (whole rupees) → reverse coins → Payment refund row
Teacher rate currency: TeacherRate.currency; rateInInrPaise() converts to INR at booking time with live Frankfurter rate (@repo/currency)
```

## 2. What is already strong (keep, do not rewrite)

- Payment truth comes from Cashfree (signed webhook, server-side fetch), never from the browser.
- Idempotency at three layers: guarded status transitions (`payment-order-status.ts`), `Payment.gatewayPaymentId @unique`, `CoinTransaction.idempotencyKey @unique`.
- Coins credited only inside the settlement transaction; refunds claim before calling the gateway.
- Invoice pipeline exists end to end (sequence per fiscal year, private PDF, retry, email fallback).

## 3. Findings

| # | Sev | Finding | Where |
|---|-----|---------|-------|
| F1 | High | **Every payer is treated as Indian.** With no `billingState`, place of supply falls back to `INVOICE_DEFAULT_PLACE_OF_SUPPLY`, so a foreign payer would get an Indian GST invoice. No country field existed anywhere. | `invoices.ts` `resolvePayerDetails` |
| F2 | High | **Dashboard "commission earned" is the same query as "total revenue".** | `apps/admin-panel/src/lib/analytics.ts:11-23` |
| F3 | High (verify on data) | **Unit mismatch.** `Booking.amountPaid/commissionAmount/teacherEarnings` are *coins* (`classPrice()` divides paise by 100) but the admin payments list/detail format them with `formatInr` (÷100), understating LM/teacher share ~100×; the detail page also back-calculates 18% GST on a coin spend. Not verified against production rows. | `admin-panel .../payments/page.tsx`, `payments/[id]/page.tsx:35-38` |
| F4 | Med | `@repo/currency` uses JS floats, stores no rate, falls back to any cached rate *forever* ("stale beats broken"), and `rateInInrPaise()` does not record the rate used for a booking. | `packages/currency/src/index.ts` |
| F5 | Med | Four money units coexist (rupees Int on `PaymentOrder`, paise on `Payment`/`Invoice`, coins on `Booking`/`CoinTransaction`) and no Decimal columns. | schema |
| F6 | Med | Gateway layer is INR-only by construction: `order_currency: "INR"`, `amount !== order.amount * 100`, refund API takes whole rupees. | `cashfree.ts`, `coin-payments.ts`, `payment-refunds.ts` |
| F7 | Med | AED (required) is not in `CURRENCIES` and not covered by Frankfurter/ECB. | `@repo/currency` |
| F8 | Med | No place to record gateway fee, settlement currency/amount, FX gain/loss, or reporting rate; admin has no per-currency view. | schema, admin |
| F9 | Low | GST rate must be an integer percent; odd-rate CGST/SGST split uses `floor(rate/2)`. Fine at 18%. | `invoice-config.ts`, `invoice-pdf.ts` |
| F10 | Low | `Payout` has no currency; payouts are implicitly INR. | schema |

Security review of the existing INR path found no new defects: admin refund is permission-gated and audit-logged, the webhook verifies signature and freshness, and amounts/packages are resolved server-side. International work must preserve all of this.

## 4. Gateway position (needs confirmation — not verified here)

I cannot confirm from the repo what the Cashfree merchant account is enabled for. Before any non-INR order is created, confirm with Cashfree in writing: international card acceptance, presentment currencies, settlement currency (INR?), refund-in-original-currency behaviour, webhook payload for non-INR orders, and export-of-services (purpose code) handling. If Cashfree cannot present the currencies, evaluate Stripe (Indian merchant eligibility for cross-border education services is a Stripe decision) — routing is already provider-agnostic (`routing.ts`), a second gateway is configuration plus an adapter, not a redesign. Until then only `cashfree / INR / IN` is routable.

## 5. Tax position (assumptions needing a qualified professional)

- **India (domestic):** GST at the existing configured rate, CGST+SGST vs IGST by seller state vs place of supply. Parity-tested to the paise against the current invoice maths. Open question: GST *time of supply* for prepaid coins (voucher-like) — confirm with an adviser.
- **Foreign customers:** the engine refuses to quote until an operator configures (a) the export-of-services treatment (`ZERO_RATED_LUT` needs an active LUT; or pay IGST and claim refund) and (b) a decision per destination country (collect VAT/GST/sales tax under a stated registration, or consciously not collect). No rates, thresholds or registrations are invented in code. Reverse charge is supported for business customers with a tax id, but tax-id validation (e.g. VIES) is not implemented.
- Every non-Indian result carries `requiresProfessionalVerification: true`.

## 6. What this change set implements

New package **`@repo/pricing`** (pure, no I/O, 42 tests):

- `money.ts` — Decimal arithmetic, currency minor units, gateway amount strings; rejects fractional JS numbers.
- `fx.ts` — `FxRateService`: refresh after 6 h, provider-down fallback only within 24 h and flagged `degraded`, otherwise `FxUnavailableError`; request coalescing; optional recorded markup (bps); `ExchangeRateStore` interface; Frankfurter provider that parses rates from text (never via binary float).
- `tax.ts` — configurable engine described in §5.
- `routing.ts` — central gateway selection; a currency is never sent to a gateway not declared able to take it.
- `context.ts` — billing-country resolution: verified/provider = authoritative; IP/locale = suggestion only, cannot price.
- `quote.ts` — `quoteCoinPurchase`: coins → INR base (1 coin = ₹1) → FX → tax → gateway → immutable, hashed `PricingSnapshot`. Coin count never depends on currency.

Database (additive migration `20261208000000_international_pricing_foundation`, **not applied anywhere**): `billingCountry` on both profiles; `ExchangeRate` and `PaymentPricingSnapshot` tables (Decimal, append-only triggers, indexes); nullable gateway/currency/settlement/fee columns on `Payment`; `amountMinor`/`gateway` on `PaymentOrder`; tax/rate/country columns on `Invoice`; `Payout.currency` default `'INR'`. A migration test asserts it is additive and float-free.

Tests: `@repo/pricing` 42; migration 4; live-classes parity test (new engine == existing invoice maths for 52 amount/state combinations, and same coin value). Existing suites: live-classes 149, database 23, currency 17 — all pass; typechecks clean.

## 7. Not done — remaining work and blockers

Not production-ready until all of these are done:

1. **Operator decisions/inputs:** gateway for non-INR (§4); export treatment + LUT reference; per-country tax decisions; FX provider for AED (and any non-ECB currency) plus adding AED to `CURRENCIES`; FX markup policy.
2. **Wiring (not touched, to keep Indian payments unchanged):** Prisma-backed `ExchangeRateStore`; a quote endpoint; persisting the snapshot at order creation; non-INR order creation and amount verification in `settlePayment` using `amountMinor`; refunds in original currency; `Payment`/`Invoice` population from the snapshot; invoice template without Indian GST for exports.
3. **Fix F2 and F3** (needs a look at live data first), then the admin per-currency reporting (revenue by currency, INR at transaction-time rate, gateway fees, FX gain/loss, settlement reconciliation).
4. **Frontend:** billing-country capture, currency/price/tax display from the backend quote on student checkout, teacher earnings currency labelling, admin views. None changed.
5. **Teacher side:** earnings are coins (INR-pegged) so teachers are unaffected by student currency; payout currency stays INR until a payout provider supports otherwise.
6. Sandbox end-to-end tests with the chosen gateway; `npm install` to record the new workspace in `package-lock.json` (the install was interrupted; the workspace link exists locally); `prisma generate` after the migration is reviewed.

## 8. Environment/config required when wiring

Existing: `CASHFREE_*`, `INVOICE_*`. New (proposed): `FX_PROVIDER`, `FX_MAX_AGE_HOURS`, `FX_MARKUP_BPS`, `TAX_EXPORT_TREATMENT`, `TAX_LUT_REFERENCE`, a per-country tax decision file, and gateway capability config. Secrets stay server-side.
