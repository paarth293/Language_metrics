/**
 * Invoice configuration read strictly from environment variables.
 *
 * Seller legal name, GSTIN, address, SAC code, GST rate, state, fallback place
 * of supply, and email sender are never hardcoded.
 */

export interface InvoiceConfig {
  enabled: boolean;
  prefix: string;
  sellerName: string;
  sellerGstin: string | null;
  /** Optional, shown in the invoice header when configured. */
  sellerPan: string | null;
  sellerPhone: string | null;
  sellerEmail: string | null;
  sellerAddress: string;
  sellerState: string;
  sacCode: string;
  gstRatePct: number;
  pricesTaxInclusive: boolean;
  defaultPlaceOfSupply: string;
  emailFrom: string;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function isInvoicingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.INVOICE_ENABLED ?? "").trim().toLowerCase() === "true";
}

function requireNonEmpty(env: Record<string, string | undefined>, name: string, missing: string[]): string {
  const value = (env[name] ?? "").trim();
  if (!value) missing.push(name);
  return value;
}

export function getInvoiceConfig(env: Record<string, string | undefined> = process.env): InvoiceConfig {
  const enabled = isInvoicingEnabled(env);
  const missing: string[] = [];

  const sellerName = requireNonEmpty(env, "INVOICE_SELLER_NAME", missing);
  const sellerAddress = requireNonEmpty(env, "INVOICE_SELLER_ADDRESS", missing);
  const sellerState = requireNonEmpty(env, "INVOICE_SELLER_STATE", missing);
  const sacCode = requireNonEmpty(env, "INVOICE_SAC_CODE", missing);
  const gstRateRaw = requireNonEmpty(env, "INVOICE_GST_RATE_PCT", missing);
  const taxInclusiveRaw = requireNonEmpty(env, "INVOICE_PRICES_TAX_INCLUSIVE", missing);
  const defaultPlaceOfSupply = requireNonEmpty(env, "INVOICE_DEFAULT_PLACE_OF_SUPPLY", missing);
  const emailFrom = requireNonEmpty(env, "INVOICE_EMAIL_FROM", missing);

  if (missing.length > 0) {
    throw new Error(`Missing required invoice env configuration: ${missing.join(", ")}`);
  }

  if (!/^(100|[1-9]?\d)$/.test(gstRateRaw)) {
    throw new Error("INVOICE_GST_RATE_PCT must be an integer between 0 and 100");
  }
  const gstRatePct = Number.parseInt(gstRateRaw, 10);

  if (taxInclusiveRaw !== "true" && taxInclusiveRaw !== "false") {
    throw new Error('INVOICE_PRICES_TAX_INCLUSIVE must be "true" or "false"');
  }

  const rawPrefix = (env.INVOICE_PREFIX ?? "").trim();
  const prefix = rawPrefix || "LM";
  const sellerGstin = (env.INVOICE_SELLER_GSTIN ?? "").trim() || null;
  const sellerPan = (env.INVOICE_SELLER_PAN ?? "").trim() || null;
  const sellerPhone = (env.INVOICE_SELLER_PHONE ?? "").trim() || null;
  const sellerEmail = (env.INVOICE_SELLER_EMAIL ?? "").trim() || null;

  return {
    enabled,
    prefix,
    sellerName,
    sellerGstin,
    sellerPan,
    sellerPhone,
    sellerEmail,
    sellerAddress,
    sellerState,
    sacCode,
    gstRatePct,
    pricesTaxInclusive: taxInclusiveRaw === "true",
    defaultPlaceOfSupply,
    emailFrom,
  };
}

/** Indian Financial Year (Apr 1 - Mar 31) in Asia/Kolkata, e.g. "2026-27". */
export function getIndianFiscalYear(date: Date = new Date()): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endShort}`;
}

export function formatInvoiceNumber(prefix: string, fiscalYear: string, sequenceNumber: number): string {
  return `${prefix}/${fiscalYear}/${String(sequenceNumber).padStart(6, "0")}`;
}
