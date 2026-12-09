/**
 * Gateway selection, server-side only. A currency is never sent to a gateway
 * that has not been declared able to process it for that customer country.
 *
 * Capabilities are configuration, not assumptions: what Cashfree (or any other
 * provider) can actually settle depends on the merchant account's enabled
 * products and must be confirmed with the provider before a row is enabled.
 */
export interface GatewayCapability {
  id: "cashfree" | "stripe" | (string & {});
  enabled: boolean;
  /** Presentment currencies the gateway is enabled for on our merchant account. */
  currencies: readonly string[];
  /** Customer countries it may serve; "*" for any. */
  countries: readonly string[] | "*";
}

/** Today's production reality: Cashfree, INR, Indian customers. Everything else is opt-in. */
export const DEFAULT_GATEWAYS: readonly GatewayCapability[] = [
  { id: "cashfree", enabled: true, currencies: ["INR"], countries: ["IN"] },
];

export type GatewayChoice =
  | { ok: true; gateway: string }
  | { ok: false; reason: "NO_GATEWAY_FOR_CURRENCY" };

export function selectGateway(currency: string, country: string, gateways: readonly GatewayCapability[] = DEFAULT_GATEWAYS): GatewayChoice {
  const match = gateways.find(
    (g) => g.enabled && g.currencies.includes(currency) && (g.countries === "*" || g.countries.includes(country)),
  );
  return match ? { ok: true, gateway: match.id } : { ok: false, reason: "NO_GATEWAY_FOR_CURRENCY" };
}

/** Currencies a customer in `country` may be offered: those some enabled gateway can charge them in. */
export function payableCurrencies(country: string, gateways: readonly GatewayCapability[] = DEFAULT_GATEWAYS): string[] {
  const out = new Set<string>();
  for (const g of gateways) {
    if (!g.enabled || (g.countries !== "*" && !g.countries.includes(country))) continue;
    g.currencies.forEach((c) => out.add(c));
  }
  return [...out];
}
