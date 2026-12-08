# Invoice PDF redesign (reference-based)

The invoice PDF generated after every verified payment now follows the approved
reference layout. Only the **renderer** changed; the payment -> invoice
pipeline (`ensureInvoiceForPayment`, numbering, storage, email, retries, access
control) is the existing one.

`comparison-reference-before-after.png`: reference | previous design | new design.
`sample-*.pdf` are real output of the renderer with fictional data
(`sample-igst.png` is a page preview).

## What changed

| File | Change |
| --- | --- |
| `packages/live-classes/src/invoice-pdf.ts` | New A4 renderer; tax maths (`calculateInvoiceAmounts`) unchanged |
| `packages/live-classes/src/invoice-format.ts` | New: money formatting, GST state codes, amount in words, IST dates |
| `packages/live-classes/src/invoice-assets.ts` | New: embedded Noto Sans subset (OFL) + trimmed Language Metrics logo, inlined as base64 |
| `packages/live-classes/src/invoice-config.ts` | Optional `INVOICE_SELLER_PAN/PHONE/EMAIL` |
| `packages/live-classes/src/invoices.ts` | Passes seller fields to the PDF and the payment reference to the email |
| `packages/auth/src/invoice-email.ts` | Email shows payment reference and "Paid in full"; Zoho -> Resend fallback untouched |
| `.env.example` | Documents the three optional variables |
| `packages/live-classes/package.json`, `package-lock.json` | `@pdf-lib/fontkit` (needed to embed a TrueType font) |
| `invoice-pdf.test.ts`, `invoice-pdf.test-utils.ts`, `invoices.test.ts` | New renderer tests; text extraction now decodes the fonts' ToUnicode maps |

No Prisma schema, migration, payment-gateway or route changes.

## How it matches the reference

Outer grey frame; logo top-left with bold company block (address, phone, PAN,
GSTIN) and a light "TAX INVOICE" title bottom-right; two-column details grid
(`INVOICE#`/`DATE`/`TERMS`/`DUE DATE`/order id | state, payment ref, account type,
email, place of supply); grey `Bill To` / `Ship To` bars; items table with
`Qty | Rate | IGST (% Amt) | Amount` (CGST + SGST for intra-state, no tax columns
for a Bill of Supply); `Total In Words` and `Notes` beside a totals box
(`Sub Total`, tax, bold `Total`, red `Payment Made`, `Balance Due`) whose left edge
lines up with the Rate column; `Authorized Signatory` box; computer-generated note.

Text is real, selectable text in an embedded Noto Sans subset, so the rupee sign
renders and the PDF is searchable. Multi-page invoices repeat the table header and
keep totals + signature together. Long names, e-mails and addresses wrap or
hard-break instead of overflowing. Characters the font lacks (emoji, non-Latin
scripts) are dropped / shown as `?` rather than failing the invoice.

## Needs your input (not invented)

- **Billing address.** The database stores only `billingState` per user, so Bill To
  shows name, email, state and "India". Street address, city and PIN cannot be shown.
- **Seller details.** Set `INVOICE_SELLER_PAN`, `INVOICE_SELLER_PHONE`,
  `INVOICE_SELLER_EMAIL` if they should appear. CIN / TAN are not supported.
- **Authorised signature / stamp.** The box carries the label only; no signature image is configured.
- **E-invoicing (IRN, Ack No., signed QR) and the "scan to view" QR.** Not generated: needs
  IRP registration (if applicable to the business) and has no data source today.
- **Ship To** repeats the customer (as in the reference); services have no shipping address.
- **Non-Latin names** (e.g. Devanagari) need an extra font to print.

## Known limits / blockers

- Invoices are still created in **INR only** (`currency: "INR"` is fixed in
  `createOrFetchInvoiceRecord`). The renderer is currency-aware (ISO code, minor units,
  amount in words) but international checkout, exchange-rate snapshots and the
  export-of-services / LUT tax treatment live in the unmerged international-pricing work
  (`payment-fix`: `@repo/pricing` + an unapplied migration). Wiring invoices to it, and
  confirming the legal wording for zero-rated exports, is a follow-up.
- Existing invoices keep their stored PDF (old design); only new invoices use the new one.
  Regenerating old ones is a deliberate, separate decision.
- `package-lock.json` was edited by hand (fontkit only) because the monorepo has an
  unrelated `student-mobile` peer-dependency conflict that makes `npm install` rewrite
  the whole lock. Run `npm install --legacy-peer-deps` once if you prefer npm to normalise it.

## Verification

- `packages/live-classes`: 160 tests pass (existing payment -> invoice -> PDF -> email,
  duplicate webhook, failed-payment and retry tests, plus 11 new renderer/format tests);
  `tsc --noEmit` clean.
- `apps/student-web` invoice route tests (4) and `apps/admin-panel` invoice tests (2) pass.
- PDFs were rasterised with PyMuPDF and compared against the reference image
  (IGST, CGST+SGST, no-tax, USD, very long text, 3-page invoice).
- No real payments, e-mails or production data were used.
