/**
 * Invoice configuration read strictly from environment variables.
 *
 * Seller legal name, GSTIN, address, SAC code, GST rate, state, fallback place
 * of supply, and email sender are never hardcoded.
 */

/**
 * What an invoice is for. Drives the GST pricing method (see `invoice-tax-policy.ts`).
 * Kept here so config can name kinds without importing the policy module.
 */
export const INVOICE_TRANSACTION_KINDS = [
  "WALLET_TOPUP",
  "COMPLETE_COURSE",
  "DEMO_CLASS",
  "HOURLY_CLASS",
  "RECORDING_ACCESS",
  "REGISTRATION_FEE",
] as const;
export type InvoiceTransactionKind = (typeof INVOICE_TRANSACTION_KINDS)[number];

/** Shown in the invoice header when INVOICE_SELLER_WEBSITE is not set. */
export const DEFAULT_SELLER_WEBSITE = "www.languagemetrics.in";

export interface InvoiceConfig {
  enabled: boolean;
  prefix: string;
  sellerName: string;
  sellerGstin: string | null;
  /** Optional, shown in the invoice header when configured. */
  sellerPan: string | null;
  sellerPhone: string | null;
  sellerEmail: string | null;
  /** Printed under the seller address; defaults to DEFAULT_SELLER_WEBSITE. */
  sellerWebsite: string;
  sellerAddress: string;
  sellerState: string;
  sacCode: string;
  gstRatePct: number;
  pricesTaxInclusive: boolean;
  /**
   * Transaction kinds whose GST liability has been confirmed as nil by the
   * business's tax adviser. They are invoiced at 0% (no tax lines). Empty by
   * default: every kind is treated as taxable at `gstRatePct`.
   */
  nonTaxableKinds: InvoiceTransactionKind[];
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

function parseNonTaxableKinds(raw: string | undefined): InvoiceTransactionKind[] {
  const names = (raw ?? "").split(",").map((n) => n.trim().toUpperCase()).filter(Boolean);
  const unknown = names.filter((n) => !(INVOICE_TRANSACTION_KINDS as readonly string[]).includes(n));
  if (unknown.length > 0) {
    throw new Error(
      `INVOICE_NON_TAXABLE_KINDS has unknown kind(s): ${unknown.join(", ")}. Allowed: ${INVOICE_TRANSACTION_KINDS.join(", ")}`,
    );
  }
  return [...new Set(names)] as InvoiceTransactionKind[];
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
  const sellerWebsite = (env.INVOICE_SELLER_WEBSITE ?? "").trim() || DEFAULT_SELLER_WEBSITE;
  const nonTaxableKinds = parseNonTaxableKinds(env.INVOICE_NON_TAXABLE_KINDS);

  return {
    enabled,
    prefix,
    sellerName,
    sellerGstin,
    sellerPan,
    sellerPhone,
    sellerEmail,
    sellerWebsite,
    sellerAddress,
    sellerState,
    sacCode,
    gstRatePct,
    pricesTaxInclusive: taxInclusiveRaw === "true",
    nonTaxableKinds,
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
