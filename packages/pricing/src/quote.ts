/**
 * Coin-purchase quoting. The one place that turns "N coins for this customer"
 * into a payable amount:
 *
 *   coins -> INR base value (1 coin = ₹1)
 *         -> presentment currency (recorded FX rate)
 *         -> tax (tax engine)
 *         -> gateway (routing)
 *
 * The result is an immutable snapshot: it is persisted with the order, and
 * every later step (verification, ledger, invoice, refund, reporting) reads
 * the snapshot instead of recomputing from today's rates. The number of coins
 * never depends on the currency.
 */
import { createHash } from "node:crypto";
import { isSupportedCurrency } from "@repo/currency";
import { defaultCurrencyFor, type CountryAuthority } from "./context";
import { ACCOUNTING_CURRENCY, FxUnavailableError, type FxRateService } from "./fx";
import { D, dec, formatGatewayAmount, roundToCurrency, toMinorUnits } from "./money";
import { selectGateway, type GatewayCapability, DEFAULT_GATEWAYS } from "./routing";
import { calculateTax, type TaxComponent, type TaxConfig, type TaxTreatment } from "./tax";

/**
 * 1 coin = ₹1. Must equal COIN_VALUE_INR in @repo/api-contracts (this package
 * stays free of that package's zod dependency; a parity test in
 * @repo/live-classes keeps the two in step).
 */
export const COIN_VALUE_INR = "1";

export const MIN_COINS = 1;
export const MAX_COINS = 100_000;
export const QUOTE_TTL_MS = 15 * 60_000;

export interface QuoteRequest {
  coins: number;
  /** Resolved server-side (see resolveBillingCountry); never copied from a request body. */
  billingCountry: string | null;
  billingCountryAuthority: CountryAuthority;
  billingState?: string | null;
  /** The customer's manual currency choice; honoured only if supported for their country. */
  requestedCurrency?: string | null;
  customerTaxId?: string | null;
  isBusiness?: boolean;
}

export interface QuoteDeps {
  fx: FxRateService;
  taxConfig: TaxConfig;
  gateways?: readonly GatewayCapability[];
  now?: () => Date;
}

export interface PricingSnapshot {
  version: 1;
  coins: number;
  coinValueInr: string;
  baseCurrency: "INR";
  /** coins x coinValueInr, INR major units. */
  baseAmountInr: string;
  currency: string;
  billingCountry: string;
  billingState: string | null;
  fx: { rate: string; customerRate: string; markupBps: number; provider: string; asOf: string; fetchedAt: string; rateId: string | null; degraded: boolean };
  /** Price after FX, before/including tax per `pricesTaxInclusive`. Major units. */
  quotedAmount: string;
  tax: {
    treatment: TaxTreatment;
    taxableAmount: string;
    taxAmount: string;
    components: TaxComponent[];
    pricesTaxInclusive: boolean;
    registrationRef: string | null;
    requiresProfessionalVerification: boolean;
    notes: string[];
  };
  totalAmount: string;
  totalMinor: number;
  /** Amount string exactly as the gateway expects it. */
  gatewayAmount: string;
  gateway: string;
  createdAt: string;
  expiresAt: string;
}

export interface Quote {
  snapshot: PricingSnapshot;
  /** SHA-256 over the canonical snapshot; stored with the order to prove it was not edited. */
  hash: string;
}

export type QuoteBlockCode =
  | "INVALID_COINS"
  | "BILLING_COUNTRY_UNVERIFIED"
  | "UNSUPPORTED_COUNTRY"
  | "UNSUPPORTED_CURRENCY"
  | "NO_GATEWAY_FOR_CURRENCY"
  | "FX_UNAVAILABLE"
  | "TAX_BLOCKED";

export type QuoteResult =
  | { ok: true; quote: Quote }
  | { ok: false; code: QuoteBlockCode; message: string; detail?: string };

const fail = (code: QuoteBlockCode, message: string, detail?: string): QuoteResult => ({ ok: false, code, message, detail });

/** JSON with object keys sorted at every depth, so the hash does not depend on key order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function hashSnapshot(snapshot: PricingSnapshot): string {
  return createHash("sha256").update(canonicalJson(snapshot)).digest("hex");
}

export async function quoteCoinPurchase(req: QuoteRequest, deps: QuoteDeps): Promise<QuoteResult> {
  const now = (deps.now ?? (() => new Date()))();
  const gateways = deps.gateways ?? DEFAULT_GATEWAYS;

  if (!Number.isInteger(req.coins) || req.coins < MIN_COINS || req.coins > MAX_COINS) {
    return fail("INVALID_COINS", `Coins must be a whole number between ${MIN_COINS} and ${MAX_COINS}.`);
  }
  if (!req.billingCountry || (req.billingCountryAuthority !== "VERIFIED" && req.billingCountryAuthority !== "PROVIDER")) {
    return fail("BILLING_COUNTRY_UNVERIFIED", "Confirm your billing country to see the price.", req.billingCountry ?? undefined);
  }
  const country = req.billingCountry;

  // Indian customers always pay in INR on the existing flow.
  const currency = country === "IN" ? ACCOUNTING_CURRENCY : (req.requestedCurrency ?? defaultCurrencyFor(country));
  if (!currency) return fail("UNSUPPORTED_COUNTRY", `We cannot yet sell to customers in ${country}.`);
  if (!isSupportedCurrency(currency)) return fail("UNSUPPORTED_CURRENCY", `${currency} is not a supported currency.`);

  const route = selectGateway(currency, country, gateways);
  if (!route.ok) return fail("NO_GATEWAY_FOR_CURRENCY", `Payments in ${currency} are not available for ${country} yet.`);

  const baseInr = dec(req.coins).mul(dec(COIN_VALUE_INR));
  let fx;
  try {
    fx = await deps.fx.resolve(currency);
  } catch (error) {
    if (error instanceof FxUnavailableError) return fail("FX_UNAVAILABLE", "Pricing in this currency is temporarily unavailable. Please try again shortly.", error.code);
    throw error;
  }
  const quoted = roundToCurrency(baseInr.mul(new D(fx.customerRate)), currency);

  const tax = calculateTax(
    { currency, amount: quoted, billingCountry: country, placeOfSupplyState: req.billingState, customerTaxId: req.customerTaxId, isBusiness: req.isBusiness },
    deps.taxConfig,
  );
  if (tax.status === "blocked") return fail("TAX_BLOCKED", tax.message, tax.reason);

  const snapshot: PricingSnapshot = {
    version: 1,
    coins: req.coins,
    coinValueInr: COIN_VALUE_INR,
    baseCurrency: "INR",
    baseAmountInr: baseInr.toString(),
    currency,
    billingCountry: country,
    billingState: req.billingState?.trim() || null,
    fx: {
      rate: fx.rate.rate, customerRate: fx.customerRate, markupBps: fx.markupBps, provider: fx.rate.provider,
      asOf: fx.rate.asOf.toISOString(), fetchedAt: fx.rate.fetchedAt.toISOString(), rateId: fx.rate.id ?? null, degraded: fx.degraded,
    },
    quotedAmount: quoted.toString(),
    tax: {
      treatment: tax.treatment, taxableAmount: tax.taxableAmount, taxAmount: tax.taxAmount, components: tax.components,
      pricesTaxInclusive: tax.pricesTaxInclusive, registrationRef: tax.registrationRef,
      requiresProfessionalVerification: tax.requiresProfessionalVerification, notes: tax.notes,
    },
    totalAmount: tax.totalAmount,
    totalMinor: toMinorUnits(tax.totalAmount, currency),
    gatewayAmount: formatGatewayAmount(tax.totalAmount, currency),
    gateway: route.gateway,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + QUOTE_TTL_MS).toISOString(),
  };
  return { ok: true, quote: { snapshot, hash: hashSnapshot(snapshot) } };
}
