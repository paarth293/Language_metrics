/**
 * Centralised tax calculation. One entry point, `calculateTax`, driven entirely
 * by `TaxConfig` — no rates or country rules live in routes or in the UI.
 *
 * This module deliberately does NOT contain legal conclusions it cannot
 * verify. Anything outside "Indian customer, Indian GST" is refused
 * (`status: "blocked"`) until an operator supplies, in configuration, the
 * treatment their tax adviser has confirmed:
 *
 *   - `export.treatment`   how exports of services are handled under Indian GST
 *   - `destinations[CC]`   whether the destination country's VAT/GST/sales tax
 *                          is collected (with the registration it is collected
 *                          under) or consciously not collected
 *
 * Every non-Indian result carries `requiresProfessionalVerification: true`.
 */
import { D, dec, minorExponent, roundToCurrency, type DecimalInput } from "./money";

export type ExportTreatment = "ZERO_RATED_LUT" | "IGST_PAY_AND_CLAIM_REFUND";

export type DestinationRule =
  | { mode: "NO_COLLECTION_ACKNOWLEDGED"; acknowledgedBy: string; note?: string }
  | {
      mode: "COLLECT";
      taxType: "VAT" | "GST" | "SALES_TAX";
      /** Percentage as a decimal string, e.g. "20". Supplied by the operator, never hard-coded here. */
      ratePct: string;
      /** Registration the tax is collected under (VAT/OSS/GST number). */
      registrationId: string;
      pricesTaxInclusive?: boolean;
      /** Business customers with a tax id are not charged; they self-account. */
      reverseChargeForBusinesses?: boolean;
    };

export interface TaxConfig {
  india: {
    /** Percentage as a decimal string; the existing INVOICE_GST_RATE_PCT. */
    gstRatePct: string;
    sellerState: string;
    sacCode: string;
    pricesTaxInclusive: boolean;
  };
  export: { treatment?: ExportTreatment; lutReference?: string };
  destinations: Record<string, DestinationRule>;
}

export interface TaxInput {
  currency: string;
  /** Price as quoted, in major units of `currency`. */
  amount: DecimalInput;
  /** Verified billing country (ISO 3166-1 alpha-2). Never taken from the browser. */
  billingCountry: string;
  /** Indian place of supply (state name) — required for Indian customers. */
  placeOfSupplyState?: string | null;
  customerTaxId?: string | null;
  isBusiness?: boolean;
}

export interface TaxComponent {
  type: "CGST" | "SGST" | "IGST" | "VAT" | "GST" | "SALES_TAX";
  /** Percentage, decimal string. */
  ratePct: string;
  /** Major units of the quote currency, decimal string. */
  amount: string;
}

export type TaxTreatment =
  | "INDIA_GST_INTRA_STATE"
  | "INDIA_GST_INTER_STATE"
  | "EXPORT_ZERO_RATED_LUT"
  | "EXPORT_IGST_PAY_AND_CLAIM_REFUND"
  | "DESTINATION_TAX_COLLECTED"
  | "DESTINATION_REVERSE_CHARGE"
  | "DESTINATION_NO_COLLECTION_ACKNOWLEDGED";

export type TaxBlockReason =
  | "INVALID_COUNTRY"
  | "PLACE_OF_SUPPLY_MISSING"
  | "EXPORT_TREATMENT_NOT_CONFIGURED"
  | "DESTINATION_TAX_NOT_CONFIGURED"
  | "INVALID_TAX_CONFIG";

export type TaxResult =
  | {
      status: "ok";
      treatment: TaxTreatment;
      billingCountry: string;
      currency: string;
      /** Amount the tax is charged on (ex-tax), major units. */
      taxableAmount: string;
      taxAmount: string;
      /** What the customer pays, major units. */
      totalAmount: string;
      components: TaxComponent[];
      pricesTaxInclusive: boolean;
      /** Registration/LUT reference the invoice must show, when relevant. */
      registrationRef: string | null;
      requiresProfessionalVerification: boolean;
      notes: string[];
    }
  | { status: "blocked"; reason: TaxBlockReason; message: string; billingCountry: string };

const normalizeState = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

function blocked(billingCountry: string, reason: TaxBlockReason, message: string): TaxResult {
  return { status: "blocked", reason, message, billingCountry };
}

/** Split an amount into ex-tax and tax for one percentage, rounding to the currency's minor unit. */
function applyRate(amount: DecimalInput, ratePct: string, inclusive: boolean, currency: string) {
  const price = roundToCurrency(amount, currency);
  const rate = dec(ratePct);
  if (rate.isNegative() || rate.gt(100)) throw new RangeError("Tax rate out of range");
  if (rate.isZero()) return { taxable: price, tax: new D(0), total: price };
  if (inclusive) {
    const tax = roundToCurrency(price.mul(rate).div(rate.plus(100)), currency);
    return { taxable: price.minus(tax), tax, total: price };
  }
  const tax = roundToCurrency(price.mul(rate).div(100), currency);
  return { taxable: price, tax, total: price.plus(tax) };
}

export function calculateTax(input: TaxInput, config: TaxConfig): TaxResult {
  const country = input.billingCountry?.trim().toUpperCase();
  if (!country || !/^[A-Z]{2}$/.test(country)) {
    return blocked(String(input.billingCountry), "INVALID_COUNTRY", "A verified billing country is required.");
  }
  try {
    return country === "IN" ? indiaGst(input, config, country) : internationalTax(input, config, country);
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) {
      return blocked(country, "INVALID_TAX_CONFIG", "Tax configuration is invalid.");
    }
    throw error;
  }
}

function indiaGst(input: TaxInput, config: TaxConfig, country: string): TaxResult {
  const place = input.placeOfSupplyState?.trim();
  if (!place) return blocked(country, "PLACE_OF_SUPPLY_MISSING", "Billing state is required for Indian customers.");
  const { gstRatePct, pricesTaxInclusive, sellerState } = config.india;
  const { taxable, tax, total } = applyRate(input.amount, gstRatePct, pricesTaxInclusive, input.currency);
  const intra = normalizeState(sellerState) === normalizeState(place);
  const rate = dec(gstRatePct);
  const components: TaxComponent[] = [];
  if (!tax.isZero() || rate.isZero()) {
    if (intra) {
      // Same split as the existing invoice code: CGST rounds down, SGST takes the remainder.
      const cgst = tax.div(2).toDecimalPlaces(minorExponent(input.currency), D.ROUND_DOWN);
      components.push(
        { type: "CGST", ratePct: rate.div(2).toString(), amount: cgst.toString() },
        { type: "SGST", ratePct: rate.div(2).toString(), amount: tax.minus(cgst).toString() },
      );
    } else {
      components.push({ type: "IGST", ratePct: rate.toString(), amount: tax.toString() });
    }
  }
  return {
    status: "ok",
    treatment: intra ? "INDIA_GST_INTRA_STATE" : "INDIA_GST_INTER_STATE",
    billingCountry: country,
    currency: input.currency,
    taxableAmount: taxable.toString(),
    taxAmount: tax.toString(),
    totalAmount: total.toString(),
    components,
    pricesTaxInclusive,
    registrationRef: null,
    requiresProfessionalVerification: false,
    notes: [],
  };
}

function internationalTax(input: TaxInput, config: TaxConfig, country: string): TaxResult {
  const exportTreatment = config.export.treatment;
  if (!exportTreatment) {
    return blocked(country, "EXPORT_TREATMENT_NOT_CONFIGURED", "International sales are disabled until the GST export-of-services treatment is configured.");
  }
  const rule = config.destinations[country];
  if (!rule) {
    return blocked(country, "DESTINATION_TAX_NOT_CONFIGURED", `No tax decision is configured for customers in ${country}.`);
  }

  const notes = [
    exportTreatment === "ZERO_RATED_LUT"
      ? "Export of services, zero-rated under LUT; Indian GST not charged."
      : "Export of services; IGST paid by the supplier with refund claimed. Not charged to the customer.",
    "Requires verification by a qualified tax professional before production use.",
  ];
  const base = { status: "ok" as const, billingCountry: country, currency: input.currency, requiresProfessionalVerification: true };

  if (rule.mode === "NO_COLLECTION_ACKNOWLEDGED") {
    const price = roundToCurrency(input.amount, input.currency).toString();
    return { ...base, treatment: "DESTINATION_NO_COLLECTION_ACKNOWLEDGED", taxableAmount: price, taxAmount: "0", totalAmount: price, components: [], pricesTaxInclusive: false, registrationRef: config.export.lutReference ?? null, notes: [...notes, `Destination tax not collected (acknowledged by ${rule.acknowledgedBy}).`] };
  }

  if (rule.reverseChargeForBusinesses && input.isBusiness && input.customerTaxId?.trim()) {
    const price = roundToCurrency(input.amount, input.currency).toString();
    return { ...base, treatment: "DESTINATION_REVERSE_CHARGE", taxableAmount: price, taxAmount: "0", totalAmount: price, components: [], pricesTaxInclusive: false, registrationRef: rule.registrationId, notes: [...notes, "Reverse charge: customer accounts for the tax. Customer tax id is not validated by this service."] };
  }

  const inclusive = rule.pricesTaxInclusive ?? false;
  const { taxable, tax, total } = applyRate(input.amount, rule.ratePct, inclusive, input.currency);
  return {
    ...base,
    treatment: "DESTINATION_TAX_COLLECTED",
    taxableAmount: taxable.toString(),
    taxAmount: tax.toString(),
    totalAmount: total.toString(),
    components: [{ type: rule.taxType, ratePct: dec(rule.ratePct).toString(), amount: tax.toString() }],
    pricesTaxInclusive: inclusive,
    registrationRef: rule.registrationId,
    notes,
  };
}
