import { describe, expect, it } from "vitest";
import { calculateTax, type TaxConfig } from "./tax";

const base: TaxConfig = {
  india: { gstRatePct: "18", sellerState: "Karnataka", sacCode: "999293", pricesTaxInclusive: true },
  export: {},
  destinations: {},
};
const intl = (over: Partial<TaxConfig> = {}): TaxConfig => ({ ...base, export: { treatment: "ZERO_RATED_LUT", lutReference: "LUT-TEST" }, ...over });

describe("India GST", () => {
  it("intra-state, tax-inclusive: CGST + SGST carved out of the price", () => {
    const r = calculateTax({ currency: "INR", amount: "100", billingCountry: "IN", placeOfSupplyState: " karnataka " }, base);
    expect(r).toMatchObject({ status: "ok", treatment: "INDIA_GST_INTRA_STATE", taxableAmount: "84.75", taxAmount: "15.25", totalAmount: "100" });
    if (r.status === "ok") expect(r.components.map((c) => [c.type, c.ratePct, c.amount])).toEqual([["CGST", "9", "7.62"], ["SGST", "9", "7.63"]]);
  });
  it("inter-state uses IGST", () => {
    const r = calculateTax({ currency: "INR", amount: "500", billingCountry: "in", placeOfSupplyState: "Maharashtra" }, base);
    expect(r).toMatchObject({ status: "ok", treatment: "INDIA_GST_INTER_STATE", taxAmount: "76.27", totalAmount: "500" });
    if (r.status === "ok") expect(r.components).toEqual([{ type: "IGST", ratePct: "18", amount: "76.27" }]);
  });
  it("tax-exclusive adds GST on top; taxable + tax === total", () => {
    const r = calculateTax({ currency: "INR", amount: "100", billingCountry: "IN", placeOfSupplyState: "Delhi" }, { ...base, india: { ...base.india, pricesTaxInclusive: false } });
    expect(r).toMatchObject({ taxableAmount: "100", taxAmount: "18", totalAmount: "118" });
  });
  it("requires a place of supply", () => {
    expect(calculateTax({ currency: "INR", amount: "100", billingCountry: "IN" }, base)).toMatchObject({ status: "blocked", reason: "PLACE_OF_SUPPLY_MISSING" });
  });
  it("matches the existing paise-based invoice maths for a range of amounts", () => {
    for (const rupees of [1, 7, 99, 100, 333, 1000, 12345]) {
      const paise = rupees * 100;
      const taxPaise = Math.round((paise * 18) / 118); // calculateInvoiceAmounts, inclusive
      const r = calculateTax({ currency: "INR", amount: String(rupees), billingCountry: "IN", placeOfSupplyState: "Goa" }, base);
      expect(r.status === "ok" && Math.round(Number(r.taxAmount) * 100)).toBe(taxPaise);
    }
  });
});

describe("international", () => {
  it("is blocked until an export treatment is configured", () => {
    expect(calculateTax({ currency: "USD", amount: "1.17", billingCountry: "US" }, base)).toMatchObject({ status: "blocked", reason: "EXPORT_TREATMENT_NOT_CONFIGURED" });
  });
  it("is blocked for a country with no destination decision, never assumed tax-free", () => {
    expect(calculateTax({ currency: "GBP", amount: "0.93", billingCountry: "GB" }, intl())).toMatchObject({ status: "blocked", reason: "DESTINATION_TAX_NOT_CONFIGURED" });
  });
  it("eligible export with an acknowledged no-collection decision charges no Indian GST", () => {
    const r = calculateTax({ currency: "USD", amount: "1.17", billingCountry: "US" }, intl({ destinations: { US: { mode: "NO_COLLECTION_ACKNOWLEDGED", acknowledgedBy: "tax-adviser" } } }));
    expect(r).toMatchObject({ status: "ok", treatment: "DESTINATION_NO_COLLECTION_ACKNOWLEDGED", taxAmount: "0", totalAmount: "1.17", requiresProfessionalVerification: true, registrationRef: "LUT-TEST" });
  });
  it("collects configured destination tax on top of the price", () => {
    const r = calculateTax({ currency: "EUR", amount: "10", billingCountry: "DE" }, intl({ destinations: { DE: { mode: "COLLECT", taxType: "VAT", ratePct: "19", registrationId: "OSS-TEST" } } }));
    expect(r).toMatchObject({ status: "ok", treatment: "DESTINATION_TAX_COLLECTED", taxableAmount: "10", taxAmount: "1.9", totalAmount: "11.9", registrationRef: "OSS-TEST" });
  });
  it("reverse charge for a business with a tax id, otherwise tax is collected", () => {
    const cfg = intl({ destinations: { DE: { mode: "COLLECT", taxType: "VAT", ratePct: "19", registrationId: "OSS", reverseChargeForBusinesses: true } } });
    expect(calculateTax({ currency: "EUR", amount: "10", billingCountry: "DE", isBusiness: true, customerTaxId: "DE123" }, cfg)).toMatchObject({ treatment: "DESTINATION_REVERSE_CHARGE", taxAmount: "0", totalAmount: "10" });
    expect(calculateTax({ currency: "EUR", amount: "10", billingCountry: "DE", isBusiness: true }, cfg)).toMatchObject({ treatment: "DESTINATION_TAX_COLLECTED" });
  });
  it("rejects invalid countries and invalid configured rates", () => {
    expect(calculateTax({ currency: "USD", amount: "1", billingCountry: "USA" }, intl())).toMatchObject({ status: "blocked", reason: "INVALID_COUNTRY" });
    expect(calculateTax({ currency: "EUR", amount: "10", billingCountry: "DE" }, intl({ destinations: { DE: { mode: "COLLECT", taxType: "VAT", ratePct: "250", registrationId: "x" } } }))).toMatchObject({ status: "blocked", reason: "INVALID_TAX_CONFIG" });
  });
});
