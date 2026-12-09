import { describe, expect, it } from "vitest";
import { INVOICE_TRANSACTION_KINDS, getInvoiceConfig, type InvoiceTransactionKind } from "./invoice-config";
import {
  TRANSACTION_KIND_INFO,
  computeInvoiceTax,
  resolveInvoiceTransactionKind,
  type InvoiceTaxPolicyInput,
} from "./invoice-tax-policy";

const base = {
  gstRatePct: 18,
  configPricesTaxInclusive: true,
  sellerState: "Bihar",
  placeOfSupply: "Maharashtra", // inter-state unless overridden
} satisfies Omit<InvoiceTaxPolicyInput, "kind" | "collectedPaise">;

const calc = (kind: InvoiceTransactionKind, collectedPaise: number, over: Partial<InvoiceTaxPolicyInput> = {}) =>
  computeInvoiceTax({ ...base, kind, collectedPaise, ...over });

describe("transaction-specific GST treatment", () => {
  // The acceptance table: kind -> displayed price -> taxable, GST, final.
  it.each([
    ["COMPLETE_COURSE", "EXCLUSIVE", 118_000, 100_000, 18_000], // Rs 1,000 + 18% = Rs 1,180 collected
    ["WALLET_TOPUP", "INCLUSIVE", 10_000, 8_475, 1_525],
    ["DEMO_CLASS", "INCLUSIVE", 10_000, 8_475, 1_525],
    ["HOURLY_CLASS", "INCLUSIVE", 10_000, 8_475, 1_525],
  ] as const)("%s is GST %s: collected %i -> taxable %i + GST %i", (kind, method, collected, taxable, gst) => {
    const r = calc(kind, collected);
    expect(r.pricingMethod).toBe(method);
    expect(r.tax.grossAmount).toBe(taxable);
    expect(r.tax.taxAmount).toBe(gst);
    expect(r.tax.totalAmount).toBe(collected);
  });

  it("does not depend on INVOICE_PRICES_TAX_INCLUSIVE for the four specified kinds", () => {
    for (const kind of ["COMPLETE_COURSE", "WALLET_TOPUP", "DEMO_CLASS", "HOURLY_CLASS"] as const) {
      const on = calc(kind, 10_000, { configPricesTaxInclusive: true });
      const off = calc(kind, 10_000, { configPricesTaxInclusive: false });
      expect(off, kind).toEqual(on);
    }
  });

  it("follows the configured method only for kinds with no fixed rule", () => {
    for (const kind of ["RECORDING_ACCESS", "REGISTRATION_FEE"] as const) {
      expect(TRANSACTION_KIND_INFO[kind].pricing).toBeNull();
      expect(calc(kind, 11_800, { configPricesTaxInclusive: true }).pricingMethod).toBe("INCLUSIVE");
      expect(calc(kind, 11_800, { configPricesTaxInclusive: false }).pricingMethod).toBe("EXCLUSIVE");
    }
  });

  it("splits intra-state supply into CGST + SGST that sum to the tax", () => {
    const { tax } = calc("WALLET_TOPUP", 10_000, { placeOfSupply: " bihar " });
    expect(tax).toMatchObject({ intraState: true, cgstPct: 9, sgstPct: 9, igstPct: 0, igstAmount: 0 });
    expect(tax.cgstAmount).toBe(762);
    expect(tax.sgstAmount).toBe(763); // odd paise goes to SGST
    expect(tax.cgstAmount + tax.sgstAmount).toBe(tax.taxAmount);
  });

  it("charges IGST for inter-state supply and no CGST/SGST", () => {
    const { tax } = calc("COMPLETE_COURSE", 118_000);
    expect(tax).toMatchObject({ intraState: false, igstPct: 18, igstAmount: 18_000, cgstPct: 0, sgstPct: 0, cgstAmount: 0, sgstAmount: 0 });
  });

  it("never lets the invoice total differ from the amount collected, and never charges GST twice", () => {
    for (const kind of INVOICE_TRANSACTION_KINDS) {
      for (const place of ["Bihar", "Maharashtra"]) {
        for (const configInclusive of [true, false]) {
          for (let paise = 1; paise <= 3_000; paise += 7) {
            const { tax } = calc(kind, paise, { placeOfSupply: place, configPricesTaxInclusive: configInclusive });
            const ctx = `${kind} ${place} ${paise}`;
            expect(tax.totalAmount, ctx).toBe(paise);
            expect(tax.grossAmount + tax.taxAmount, ctx).toBe(paise);
            expect(tax.taxAmount, ctx).toBeGreaterThanOrEqual(0);
            expect(tax.cgstAmount + tax.sgstAmount + tax.igstAmount, ctx).toBe(tax.taxAmount);
          }
        }
      }
    }
  });

  it("recovers the exact exclusive price for any price a course checkout could have charged", () => {
    for (let price = 100; price <= 500_000; price += 137) {
      const collected = price + Math.round((price * 18) / 100); // what checkout charges: price + GST
      const { tax } = calc("COMPLETE_COURSE", collected);
      expect(tax.grossAmount, `price ${price}`).toBe(price);
      expect(tax.taxAmount, `price ${price}`).toBe(Math.round((price * 18) / 100));
    }
  });

  it("keeps decimal rounding consistent on awkward amounts", () => {
    // 99.99 inclusive: GST = round(9999 * 18/118) = 1525 (15.25), taxable 84.74.
    const r = calc("WALLET_TOPUP", 9_999);
    expect([r.tax.grossAmount, r.tax.taxAmount]).toEqual([8_474, 1_525]);
    expect(calc("WALLET_TOPUP", 1).tax.totalAmount).toBe(1); // 1 paise: no negative taxable
    expect(calc("WALLET_TOPUP", 1).tax.grossAmount).toBeGreaterThanOrEqual(0);
  });

  it("invoices a kind confirmed as non-taxable at 0% with no tax lines", () => {
    const r = calc("WALLET_TOPUP", 10_000, { nonTaxableKinds: ["WALLET_TOPUP"] });
    expect(r.effectiveGstRatePct).toBe(0);
    expect(r.tax).toMatchObject({ grossAmount: 10_000, taxAmount: 0, totalAmount: 10_000, cgstPct: 0, sgstPct: 0, igstPct: 0 });
    // Other kinds are unaffected.
    expect(calc("DEMO_CLASS", 10_000, { nonTaxableKinds: ["WALLET_TOPUP"] }).tax.taxAmount).toBe(1_525);
  });

  it("rejects non-positive or fractional collected amounts instead of inventing a split", () => {
    for (const bad of [0, -100, 10.5, Number.NaN]) {
      expect(() => calc("WALLET_TOPUP", bad)).toThrow(RangeError);
    }
  });
});

describe("resolveInvoiceTransactionKind", () => {
  it("maps payment types and booking types to invoice kinds", () => {
    expect(resolveInvoiceTransactionKind({ type: "COIN_PURCHASE" })).toBe("WALLET_TOPUP");
    expect(resolveInvoiceTransactionKind({ type: "RECORDING_FEE" })).toBe("RECORDING_ACCESS");
    expect(resolveInvoiceTransactionKind({ type: "REGISTRATION_FEE" })).toBe("REGISTRATION_FEE");
    expect(resolveInvoiceTransactionKind({ type: "BOOKING", booking: { type: "COURSE" } })).toBe("COMPLETE_COURSE");
    expect(resolveInvoiceTransactionKind({ type: "BOOKING", booking: { type: "DEMO" } })).toBe("DEMO_CLASS");
    expect(resolveInvoiceTransactionKind({ type: "BOOKING", booking: { type: "HOURLY" } })).toBe("HOURLY_CLASS");
  });

  it("returns null when the kind cannot be determined", () => {
    expect(resolveInvoiceTransactionKind({ type: "BOOKING" })).toBeNull();
    expect(resolveInvoiceTransactionKind({ type: "BOOKING", booking: { type: null } })).toBeNull();
    expect(resolveInvoiceTransactionKind({ type: "SOMETHING_NEW" })).toBeNull();
  });
});

describe("invoice config additions", () => {
  const env = {
    INVOICE_SELLER_NAME: "Language Metrics", INVOICE_SELLER_ADDRESS: "Bagha", INVOICE_SELLER_STATE: "Bihar",
    INVOICE_SAC_CODE: "999293", INVOICE_GST_RATE_PCT: "18", INVOICE_PRICES_TAX_INCLUSIVE: "true",
    INVOICE_DEFAULT_PLACE_OF_SUPPLY: "Bihar", INVOICE_EMAIL_FROM: "LM <billing@languagemetrics.in>",
  };

  it("defaults to every kind taxable and the configured website", () => {
    const c = getInvoiceConfig(env);
    expect(c.nonTaxableKinds).toEqual([]);
    expect(c.sellerWebsite).toBe("www.languagemetrics.in");
    expect(getInvoiceConfig({ ...env, INVOICE_SELLER_WEBSITE: "lm.example" }).sellerWebsite).toBe("lm.example");
  });

  it("parses INVOICE_NON_TAXABLE_KINDS and fails loudly on a typo", () => {
    expect(getInvoiceConfig({ ...env, INVOICE_NON_TAXABLE_KINDS: " wallet_topup , DEMO_CLASS,wallet_topup" }).nonTaxableKinds).toEqual(["WALLET_TOPUP", "DEMO_CLASS"]);
    expect(() => getInvoiceConfig({ ...env, INVOICE_NON_TAXABLE_KINDS: "WALLET_TOPUPS" })).toThrow(/unknown kind/);
  });
});
