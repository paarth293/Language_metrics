// The new @repo/pricing engine must agree with what the live Indian flow and
// invoices already do, so wiring it in later cannot change an Indian customer's
// price or invoice.
import { describe, expect, it } from "vitest";
import { COIN_VALUE_INR } from "@repo/api-contracts";
import { COIN_VALUE_INR as PRICING_COIN_VALUE, calculateTax } from "@repo/pricing";
import { calculateInvoiceAmounts } from "./invoice-pdf";

describe("@repo/pricing parity with the existing Indian flow", () => {
  it("uses the same coin value", () => {
    expect(PRICING_COIN_VALUE).toBe(String(COIN_VALUE_INR));
  });

  it.each([true, false])("matches calculateInvoiceAmounts (taxInclusive=%s) to the paise", (inclusive) => {
    const config = { india: { gstRatePct: "18", sellerState: "Karnataka", sacCode: "x", pricesTaxInclusive: inclusive }, export: {}, destinations: {} };
    for (const place of ["Karnataka", "Maharashtra"]) {
      for (const rupees of [1, 3, 7, 49, 99, 100, 101, 333, 500, 999, 1000, 12345, 100000]) {
        const old = calculateInvoiceAmounts({ amountPaise: rupees * 100, gstRatePct: 18, taxInclusive: inclusive, sellerState: "Karnataka", placeOfSupply: place });
        const next = calculateTax({ currency: "INR", amount: String(rupees), billingCountry: "IN", placeOfSupplyState: place }, config);
        if (next.status !== "ok") throw new Error("blocked");
        const paise = (v: string) => Math.round(Number(v) * 100);
        expect({ gross: paise(next.taxableAmount), tax: paise(next.taxAmount), total: paise(next.totalAmount) }, `${rupees} ${place}`)
          .toEqual({ gross: old.grossAmount, tax: old.taxAmount, total: old.totalAmount });
        expect(next.components.map((c) => c.type)).toEqual(old.intraState ? ["CGST", "SGST"] : ["IGST"]);
        if (old.intraState) {
          expect(paise(next.components[0]!.amount)).toBe(old.cgstAmount);
          expect(paise(next.components[1]!.amount)).toBe(old.sgstAmount);
        }
      }
    }
  });
});
