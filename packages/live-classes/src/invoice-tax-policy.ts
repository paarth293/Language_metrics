/**
 * Transaction-specific GST treatment for invoices. This is the ONLY place that
 * decides how GST is applied to a given kind of transaction; routes, webhooks
 * and the frontend never calculate tax themselves.
 *
 *   Transaction      Pricing method   Treatment
 *   Complete course  GST exclusive    18% is added on top of the course price
 *   Wallet top-up    GST inclusive    18% is extracted from the displayed amount
 *   Demo class       GST inclusive    18% is extracted from the displayed amount
 *   Hourly class     GST inclusive    18% is extracted from the displayed amount
 *   Recording / registration fee      follow INVOICE_PRICES_TAX_INCLUSIVE
 *
 * Invariant (the one that matters): the invoice total ALWAYS equals the amount
 * actually collected (`Payment.amount`, in paise). The pricing method decides
 * how that collected amount is split into taxable value + GST — it never
 * changes what the customer paid. For a GST-exclusive sale the customer was
 * charged price + GST, so the price is recovered from the collected total and
 * the split is checked to reproduce it exactly (e.g. 1,18,000 -> 1,00,000 +
 * 18,000), never recomputed on top of it.
 *
 * All amounts are integer paise.
 */

import type { InvoiceTransactionKind } from "./invoice-config";
import { calculateInvoiceAmounts, type InvoiceTaxBreakdown } from "./invoice-pdf";

export type GstPricingMethod = "INCLUSIVE" | "EXCLUSIVE";

export interface TransactionKindInfo {
  /** Item name printed in the Description column. */
  label: string;
  /** `null` = follow `INVOICE_PRICES_TAX_INCLUSIVE`. */
  pricing: GstPricingMethod | null;
}

export const TRANSACTION_KIND_INFO: Record<InvoiceTransactionKind, TransactionKindInfo> = {
  WALLET_TOPUP: { label: "Wallet Coin Top-up", pricing: "INCLUSIVE" },
  COMPLETE_COURSE: { label: "Complete Course Purchase", pricing: "EXCLUSIVE" },
  DEMO_CLASS: { label: "Demo Class", pricing: "INCLUSIVE" },
  HOURLY_CLASS: { label: "Hourly Class", pricing: "INCLUSIVE" },
  RECORDING_ACCESS: { label: "Class Recording Access", pricing: null },
  REGISTRATION_FEE: { label: "Teacher Platform Registration Fee", pricing: null },
};

/**
 * Maps a settled `Payment` to its invoice kind. Returns null for a payment
 * whose kind cannot be determined (e.g. a BOOKING payment with no booking type),
 * which callers must treat as "do not invoice automatically".
 */
export function resolveInvoiceTransactionKind(payment: {
  type: string;
  booking?: { type?: string | null } | null;
}): InvoiceTransactionKind | null {
  switch (payment.type) {
    case "COIN_PURCHASE":
      return "WALLET_TOPUP";
    case "RECORDING_FEE":
      return "RECORDING_ACCESS";
    case "REGISTRATION_FEE":
      return "REGISTRATION_FEE";
    case "BOOKING":
      switch (payment.booking?.type) {
        case "COURSE":
          return "COMPLETE_COURSE";
        case "DEMO":
          return "DEMO_CLASS";
        case "HOURLY":
          return "HOURLY_CLASS";
        default:
          return null;
      }
    default:
      return null;
  }
}

export interface InvoiceTaxPolicyInput {
  kind: InvoiceTransactionKind;
  /** Amount actually collected from the customer, in paise. */
  collectedPaise: number;
  /** Configured GST rate (INVOICE_GST_RATE_PCT). */
  gstRatePct: number;
  /** INVOICE_PRICES_TAX_INCLUSIVE; only consulted for kinds with no fixed rule. */
  configPricesTaxInclusive: boolean;
  nonTaxableKinds?: readonly InvoiceTransactionKind[];
  sellerState: string;
  placeOfSupply: string;
}

export interface InvoiceTaxPolicyResult {
  tax: InvoiceTaxBreakdown;
  pricingMethod: GstPricingMethod;
  /** Rate actually applied: 0 when the kind is configured as non-taxable. */
  effectiveGstRatePct: number;
}

/**
 * Finds the price `p` such that `p + round(p * rate / 100) === collected`, i.e.
 * the exclusive price the customer was charged GST on. Falls back to the
 * extraction split when rounding makes an exact match impossible.
 */
function exclusivePriceFromCollected(collected: number, rate: number): number {
  const approx = Math.round((collected * 100) / (100 + rate));
  for (const delta of [0, -1, 1, -2, 2]) {
    const price = approx + delta;
    if (price > 0 && price + Math.round((price * rate) / 100) === collected) return price;
  }
  return approx;
}

export function computeInvoiceTax(input: InvoiceTaxPolicyInput): InvoiceTaxPolicyResult {
  const { kind, collectedPaise } = input;
  if (!Number.isSafeInteger(collectedPaise) || collectedPaise <= 0) {
    throw new RangeError("collectedPaise must be a positive integer number of paise");
  }

  const taxable = !input.nonTaxableKinds?.includes(kind);
  const rate = taxable ? Math.max(0, Math.round(input.gstRatePct)) : 0;
  const fixed = TRANSACTION_KIND_INFO[kind].pricing;
  const pricingMethod: GstPricingMethod = fixed ?? (input.configPricesTaxInclusive ? "INCLUSIVE" : "EXCLUSIVE");
  const common = { gstRatePct: rate, sellerState: input.sellerState, placeOfSupply: input.placeOfSupply };

  const extract = () => calculateInvoiceAmounts({ ...common, amountPaise: collectedPaise, taxInclusive: true });

  let tax: InvoiceTaxBreakdown;
  if (pricingMethod === "INCLUSIVE" || rate === 0) {
    tax = extract();
  } else {
    const price = exclusivePriceFromCollected(collectedPaise, rate);
    tax = calculateInvoiceAmounts({ ...common, amountPaise: price, taxInclusive: false });
    // Rounding gap with no exact price: keep the collected total authoritative.
    if (tax.totalAmount !== collectedPaise) tax = extract();
  }

  return { tax, pricingMethod, effectiveGstRatePct: rate };
}
