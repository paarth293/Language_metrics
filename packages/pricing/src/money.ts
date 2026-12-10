/**
 * Decimal-safe money arithmetic. Nothing in this package multiplies, divides
 * or rounds a monetary value with JavaScript numbers: amounts and rates are
 * Decimal (arbitrary precision) in memory and strings at every boundary.
 */
import Decimal from "decimal.js";
import { getCurrencyInfo } from "@repo/currency";

/** Independent clone so global Decimal settings elsewhere cannot change our rounding. */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type DecimalValue = InstanceType<typeof D>;

export type DecimalInput = string | number | DecimalValue;

/** Numbers are accepted for integers (coin counts, bps) only; fractions must be strings. */
export function dec(value: DecimalInput): DecimalValue {
  if (typeof value === "number" && !Number.isInteger(value)) {
    throw new TypeError("Fractional monetary values must be passed as strings, not numbers");
  }
  return new D(value);
}

export function minorExponent(currency: string): number {
  return getCurrencyInfo(currency).decimals;
}

/** Round a major-unit amount to the currency's smallest unit (half-up) and return it as a Decimal. */
export function roundToCurrency(amountMajor: DecimalInput, currency: string): DecimalValue {
  return dec(amountMajor).toDecimalPlaces(minorExponent(currency), D.ROUND_HALF_UP);
}

/** Major units -> integer minor units (what gateways and ledgers want). */
export function toMinorUnits(amountMajor: DecimalInput, currency: string): number {
  const minor = roundToCurrency(amountMajor, currency).mul(new D(10).pow(minorExponent(currency)));
  if (!minor.isInteger() || !minor.abs().lte(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("Amount does not fit in a safe integer of minor units");
  }
  return minor.toNumber();
}

export function fromMinorUnits(minor: number | string | bigint, currency: string): DecimalValue {
  return new D(minor.toString()).div(new D(10).pow(minorExponent(currency)));
}

/** Fixed-scale string for a major-unit amount, e.g. "1.17" (USD) or "200" (JPY). Safe for gateways. */
export function formatGatewayAmount(amountMajor: DecimalInput, currency: string): string {
  return roundToCurrency(amountMajor, currency).toFixed(minorExponent(currency));
}
