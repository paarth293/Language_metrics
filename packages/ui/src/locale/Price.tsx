"use client";

/**
 * A price: always the INR amount (what is actually charged or paid), with an
 * estimate in the viewer's currency beside it.
 */
import * as React from "react";
import { DISPLAY_CURRENCIES, formatEstimate, formatInDeviceLocale, formatInrPaise } from "./price-helpers";
import { cn } from "../cn";
import { useLocalePreferences } from "./LocaleProvider";

/** "≈ $10.79" for an INR amount, or null for INR viewers and when there is no usable rate. */
export function useEstimate(inrPaise: number | null | undefined): string | null {
  const { currency, rates } = useLocalePreferences();
  if (inrPaise === null || inrPaise === undefined) return null;
  const estimate = formatEstimate(inrPaise, currency, rates);
  return estimate ? `≈ ${estimate}` : null;
}

export function Price({
  inrPaise,
  className,
  estimateClassName,
  stacked,
}: {
  inrPaise: number;
  className?: string;
  estimateClassName?: string;
  /** Estimate on its own line under the INR amount. */
  stacked?: boolean;
}) {
  const estimate = useEstimate(inrPaise);
  return (
    <span className={cn("tabular-nums", className)}>
      {formatInrPaise(inrPaise)}
      {estimate && (
        <span className={cn(stacked ? "block" : "ml-1.5", "text-[0.75em] font-medium opacity-75", estimateClassName)}>{estimate}</span>
      )}
    </span>
  );
}

/** Just the estimate, on its own line, for a figure whose INR amount is already shown. */
export function Estimate({ inrPaise, className }: { inrPaise: number | null | undefined; className?: string }) {
  const estimate = useEstimate(inrPaise);
  return estimate ? <span className={cn("block text-[12px] font-medium tabular-nums opacity-75", className)}>{estimate}</span> : null;
}

/** One-click switch of the display currency. Renders nothing outside a provider. */
export function CurrencySelect({ className, label = "Show prices in" }: { className?: string; label?: string }) {
  const { provided, currency, save } = useLocalePreferences();
  const [error, setError] = React.useState<string | null>(null);
  if (!provided) return null;
  return (
    <label className={cn("inline-flex items-center gap-2 text-[12px] text-text-muted", className)}>
      <span>{label}</span>
      <select
        value={currency}
        onChange={(e) => {
          setError(null);
          void save({ currency: e.target.value }).then((r) => !r.ok && setError(r.error));
        }}
        className="h-8 rounded-lg border border-border bg-surface px-2 text-[12px] font-semibold text-text focus-ring"
      >
        {DISPLAY_CURRENCIES.map((c) => (
          <option key={c.code} value={c.code}>
            {c.code} — {c.label}
          </option>
        ))}
      </select>
      {error && <span role="alert" className="text-danger">{error}</span>}
    </label>
  );
}

/**
 * Says what the estimates are worth: when the rates were published, whether they
 * are out of date, and that INR is what actually moves.
 */
export function RatesNote({ className, settles = "You pay in INR." }: { className?: string; settles?: string }) {
  const { currency, rates } = useLocalePreferences();
  if (currency === "INR") return null;
  const usable = rates.status !== "unavailable" && Boolean(rates.rates[currency]);
  return (
    <p className={cn("text-[11px] leading-relaxed text-text-subtle", className)}>
      {usable ? (
        <>
          {currency} amounts are estimates. {settles} Exchange rates updated {rates.updatedAt ? formatInDeviceLocale(rates.updatedAt) : "recently"}
          {rates.status === "stale" && <strong className="font-semibold text-danger"> — these may be out of date</strong>}.
          {rates.attribution && (
            <>
              {" "}
              <a href={rates.attribution.url} target="_blank" rel="noreferrer" className="underline">
                {rates.attribution.label}
              </a>
            </>
          )}
        </>
      ) : (
        <>Exchange rates are unavailable right now, so only INR is shown. {settles}</>
      )}
    </p>
  );
}
