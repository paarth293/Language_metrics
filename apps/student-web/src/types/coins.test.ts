import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as contracts from "@repo/api-contracts";
import * as lean from "@repo/api-contracts/coin-packages";
import { COIN_PACKAGES } from "./coins";

// Client components import the coin rules from "@repo/api-contracts/coin-packages"
// so the wallet does not pull every zod schema into the page bundle. These tests
// pin that split: same code behind both entries, same prices, and no zod.
describe("coin packages entry point", () => {
  it("is the same code as the main entry, not a copy", () => {
    expect(lean.COIN_PACKAGES).toBe(contracts.COIN_PACKAGES);
    expect(lean.resolveCoinPackage).toBe(contracts.resolveCoinPackage);
    expect(lean.isValidCustomTopUp).toBe(contracts.isValidCustomTopUp);
    expect(COIN_PACKAGES).toBe(contracts.COIN_PACKAGES);
  });

  it("keeps the published prices and top-up bounds exactly as they were", () => {
    expect(lean.COIN_PACKAGES).toEqual([
      { id: "tier1", coins: 100, priceInr: 100, name: "Basic Pack" },
      { id: "tier2", coins: 500, priceInr: 500, name: "Popular Pack" },
      { id: "tier3", coins: 1000, priceInr: 1000, name: "Pro Pack" },
    ]);
    expect(lean.COIN_VALUE_INR).toBe(1);
    expect([lean.MIN_CUSTOM_TOPUP_INR, lean.MAX_CUSTOM_TOPUP_INR]).toEqual([1, 100_000]);
  });

  it("still rejects tampered or ambiguous orders", () => {
    expect(lean.resolveCoinPackage({ packageId: "tier2", amount: 100 })).toBeNull();
    expect(lean.resolveCoinPackage({ packageId: "tier1", customAmountInr: 100 })).toBeNull();
    expect(lean.resolveCoinPackage({ packageId: "tier1", currency: "USD" })).toBeNull();
    expect(lean.resolveCoinPackage({ customAmountInr: 100_001 })).toBeNull();
    expect(lean.resolveCoinPackage({ customAmountInr: 250 })).toEqual({ id: "custom", coins: 250, priceInr: 250, name: "Custom amount" });
    expect(lean.resolveCoinPackage({ packageId: "tier3" })).toBe(lean.COIN_PACKAGES[2]);
  });

  it("does not import zod (that is the point of the split)", () => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed path to a source file inside this repo.
    const source = readFileSync(new URL("../../../../packages/api-contracts/src/coin-packages.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from\s+["']zod["']/);
    expect(source).not.toMatch(/from\s+["']\.\/(auth|booking|discovery|live|wallet|chat)["']/);
  });
});
