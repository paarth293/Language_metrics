// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PortalProvider } from "@repo/student-portal";
import { LocaleProvider } from "@repo/ui/locale";
import { __resetCacheForTests } from "@repo/ui/resource-cache";
import WalletPage from "./page";

const preferences = {
  role: "STUDENT",
  timeZone: "America/New_York",
  timeZoneIsManual: true,
  currency: "USD",
  currencyIsChosen: true,
  zoneAffectsAvailability: false,
};
const current = {
  base: "INR",
  status: "current",
  updatedAt: "2026-12-11T00:00:00.000Z",
  rates: { USD: "0.012" },
  attribution: { label: "Rates By Exchange Rate API", url: "https://www.exchangerate-api.com" },
};
const unavailable = { base: "INR", status: "unavailable", updatedAt: null, rates: {}, attribution: null };

const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 503, json: async () => body });

function open(rates: unknown) {
  const orders: unknown[] = [];
  const fetchMock = vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
    const url = String(input);
    if (url.includes("/preferences")) return reply({ preferences, rates });
    if (url.includes("/create-order")) {
      orders.push(JSON.parse(init!.body!));
      // Refused, so the test never needs the Cashfree script.
      return reply({ error: "Payments are unavailable right now." }, false);
    }
    if (url.includes("/invoices")) return reply({ invoices: [] });
    return reply({ balance: 250, heldBalance: 0, transactions: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <PortalProvider basePath="">
      <LocaleProvider endpoint="/api/students/preferences">
        <WalletPage />
      </LocaleProvider>
    </PortalProvider>
  );
  return orders;
}

afterEach(() => {
  cleanup();
  __resetCacheForTests();
  vi.unstubAllGlobals();
});

it("shows estimates beside rupee prices but orders only by pack, in INR", async () => {
  const orders = open(current);

  // 500 coins is ₹500, about $6.00.
  fireEvent.click(await screen.findByRole("button", { name: /500\s*coins\s*₹500\s*≈ \$6\.00/ }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("You will be charged ₹500 (INR), about $6.00");
  expect(dialog.textContent).toContain("USD amounts are estimates");

  fireEvent.click(screen.getByRole("button", { name: "Pay ₹500" }));

  await waitFor(() => expect(orders).toHaveLength(1));
  // No currency and no converted amount: the server prices the pack itself.
  expect(orders[0]).toEqual({ packageId: "tier2" });
});

it("still sells coins in INR when exchange rates are unavailable", async () => {
  const orders = open(unavailable);

  fireEvent.click(await screen.findByRole("button", { name: /500\s*coins\s*₹500/ }));
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(dialog.textContent).toContain("Exchange rates are unavailable right now"));
  expect(dialog.textContent).not.toContain("$");

  fireEvent.click(screen.getByRole("button", { name: "Pay ₹500" }));
  await waitFor(() => expect(orders).toEqual([{ packageId: "tier2" }]));
});
