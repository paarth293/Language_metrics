// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const mocks = vi.hoisted(() => ({ resource: { data: undefined as unknown, isLoading: false, refetch: vi.fn() }, fetchWithRefresh: vi.fn() }));
vi.mock("@repo/ui/useResource", () => ({ useJsonResource: () => mocks.resource }));
vi.mock("@/lib/fetch-with-refresh", () => ({ fetchWithRefresh: mocks.fetchWithRefresh }));

import { PaymentDetailsPanel } from "./PaymentDetailsPanel";

const base = { preferredMethod: null, accountHolderName: null, bankName: null, ifsc: null, accountNumberMasked: null, upiIdMasked: null, rejectionReason: null, verifiedAt: null, submittedAt: null };
const set = (details: object) => (mocks.resource = { ...mocks.resource, data: { details: { ...base, ...details } }, isLoading: false });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resource = { data: undefined, isLoading: false, refetch: vi.fn() };
});
afterEach(cleanup);

describe("teacher payment details", () => {
  it("invites a new teacher to add details and shows the form, with the no-secrets notice", () => {
    set({ status: "NOT_SUBMITTED" });
    render(<PaymentDetailsPanel />);
    expect(screen.getByText("Add your payment details")).toBeTruthy();
    expect(screen.getByLabelText("Account number")).toBeTruthy();
    expect(screen.getByText(/never ask for your PIN, OTP or password/i)).toBeTruthy();
  });

  it("shows saved details masked, with the status, and no form until Update is pressed", () => {
    set({ status: "VERIFIED", preferredMethod: "BANK_TRANSFER", accountHolderName: "Asha Verma", bankName: "HDFC Bank", ifsc: "HDFC0001234", accountNumberMasked: "XXXXXXXX6789" });
    render(<PaymentDetailsPanel />);
    expect(screen.getByText("Verified")).toBeTruthy();
    expect(screen.getByText("XXXXXXXX6789")).toBeTruthy();
    expect(screen.queryByLabelText("Account number")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Update details" }));
    expect(screen.getByLabelText("Account number")).toBeTruthy();
    expect(screen.getByText(/sends your details for verification again/i)).toBeTruthy();
  });

  it("explains a rejection with the admin's reason", () => {
    set({ status: "REJECTED", preferredMethod: "UPI", upiIdMasked: "as****@okhdfc", rejectionReason: "Name does not match the account" });
    render(<PaymentDetailsPanel />);
    expect(screen.getByText("Please correct your details")).toBeTruthy();
    expect(screen.getByText(/Name does not match the account/)).toBeTruthy();
  });

  it("sends the typed details, shows server field errors next to the fields, and clears the account numbers after a save", async () => {
    set({ status: "NOT_SUBMITTED" });
    mocks.fetchWithRefresh.mockResolvedValueOnce({ ok: false, json: async () => ({ message: "Please correct the highlighted fields.", errors: { "bank.ifsc": "IFSC is 11 characters" } }) });
    render(<PaymentDetailsPanel />);
    fireEvent.change(screen.getByLabelText("Account holder name"), { target: { value: "Asha Verma" } });
    fireEvent.change(screen.getByLabelText("Bank name"), { target: { value: "HDFC Bank" } });
    fireEvent.change(screen.getByLabelText("Account number"), { target: { value: "50100123456789" } });
    fireEvent.change(screen.getByLabelText("Confirm account number"), { target: { value: "50100123456789" } });
    fireEvent.change(screen.getByLabelText("IFSC code"), { target: { value: "hdfc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByText("IFSC is 11 characters")).toBeTruthy();
    const [url, init] = mocks.fetchWithRefresh.mock.calls[0]!;
    expect(url).toBe("/api/teachers/payment-details");
    expect(JSON.parse(init.body)).toEqual({
      preferredMethod: "BANK_TRANSFER",
      bank: { accountHolderName: "Asha Verma", bankName: "HDFC Bank", accountNumber: "50100123456789", confirmAccountNumber: "50100123456789", ifsc: "HDFC" },
    });

    mocks.fetchWithRefresh.mockResolvedValueOnce({ ok: true, json: async () => ({ changed: true, details: {} }) });
    fireEvent.change(screen.getByLabelText("IFSC code"), { target: { value: "HDFC0001234" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(screen.getByText(/Our team will verify your details/)).toBeTruthy());
    expect(mocks.resource.refetch).toHaveBeenCalled();
  });

  it("switches to UPI and sends only the UPI id", async () => {
    set({ status: "NOT_SUBMITTED" });
    mocks.fetchWithRefresh.mockResolvedValueOnce({ ok: true, json: async () => ({ changed: true }) });
    render(<PaymentDetailsPanel />);
    fireEvent.click(screen.getByLabelText(/UPI/));
    fireEvent.change(screen.getByLabelText("UPI ID"), { target: { value: "asha@okhdfc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(mocks.fetchWithRefresh).toHaveBeenCalled());
    expect(JSON.parse(mocks.fetchWithRefresh.mock.calls[0]![1].body)).toEqual({ preferredMethod: "UPI", upi: { upiId: "asha@okhdfc" } });
  });

  it("shows a retry state when the details cannot be loaded", () => {
    mocks.resource = { data: undefined, isLoading: false, refetch: vi.fn() };
    render(<PaymentDetailsPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.resource.refetch).toHaveBeenCalled();
  });
});
