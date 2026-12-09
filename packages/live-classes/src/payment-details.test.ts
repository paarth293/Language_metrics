import { describe, expect, it } from "vitest";
import { destinationLabel, validatePaymentDetails } from "./payment-details";

const bank = {
  accountHolderName: "Asha Verma",
  bankName: "HDFC Bank",
  accountNumber: "123456789012",
  confirmAccountNumber: "123456789012",
  ifsc: "HDFC0001234",
};

const errorsOf = (raw: unknown) => {
  const r = validatePaymentDetails(raw);
  if (r.ok) throw new Error("expected validation to fail");
  return r.errors;
};

describe("validatePaymentDetails: format only, never proof of ownership", () => {
  it("accepts a complete bank account and normalises it", () => {
    const r = validatePaymentDetails({
      preferredMethod: "BANK_TRANSFER",
      bank: { ...bank, accountNumber: "1234 5678 9012", confirmAccountNumber: "123456789012", ifsc: "hdfc0001234", accountHolderName: "  Asha   Verma " },
    });
    expect(r).toEqual({
      ok: true,
      data: { preferredMethod: "BANK_TRANSFER", bank: { accountHolderName: "Asha Verma", bankName: "HDFC Bank", accountNumber: "123456789012", ifsc: "HDFC0001234" }, upiId: undefined },
    });
  });

  it("accepts a UPI id and lower-cases it", () => {
    const r = validatePaymentDetails({ preferredMethod: "UPI", upi: { upiId: "Asha.Verma@OkHdfcBank" } });
    expect(r).toMatchObject({ ok: true, data: { preferredMethod: "UPI", upiId: "asha.verma@okhdfcbank" } });
  });

  it("accepts both and honours the preferred method", () => {
    const r = validatePaymentDetails({ preferredMethod: "UPI", bank, upi: { upiId: "asha@ybl" } });
    expect(r).toMatchObject({ ok: true, data: { preferredMethod: "UPI", upiId: "asha@ybl" } });
  });

  it("rejects a bad IFSC", () => {
    for (const ifsc of ["HDFC1001234", "HDF0001234", "HDFC000123", "1234A001234", ""]) {
      expect(errorsOf({ preferredMethod: "BANK_TRANSFER", bank: { ...bank, ifsc } })["bank.ifsc"], ifsc).toBeTruthy();
    }
  });

  it("rejects account numbers of the wrong length, letters, or one repeated digit", () => {
    for (const accountNumber of ["12345678", "1234567890123456789", "12345678901A", "000000000000"]) {
      expect(errorsOf({ preferredMethod: "BANK_TRANSFER", bank: { ...bank, accountNumber, confirmAccountNumber: accountNumber } })["bank.accountNumber"], accountNumber).toBeTruthy();
    }
  });

  it("requires the confirmation to match", () => {
    expect(errorsOf({ preferredMethod: "BANK_TRANSFER", bank: { ...bank, confirmAccountNumber: "123456789013" } })["bank.confirmAccountNumber"]).toMatch(/do not match/);
  });

  it("rejects malformed UPI ids", () => {
    for (const upiId of ["asha", "asha@", "@ybl", "asha@1bank", "a b@ybl", "asha@@ybl"]) {
      expect(errorsOf({ preferredMethod: "UPI", upi: { upiId } })["upi.upiId"], upiId).toBeTruthy();
    }
  });

  it("needs details for the method it prefers", () => {
    expect(errorsOf({ preferredMethod: "UPI", bank })["upi.upiId"]).toBeTruthy();
    expect(errorsOf({ preferredMethod: "BANK_TRANSFER", upi: { upiId: "asha@ybl" } })["bank.accountNumber"]).toBeTruthy();
    expect(errorsOf({ bank })["preferredMethod"]).toBeTruthy();
    expect(errorsOf({ preferredMethod: "UPI" })._form).toBeTruthy();
    expect(errorsOf(null)._form).toBeTruthy();
  });

  it("never accepts a PIN, OTP, password or card code, wherever it is hidden", () => {
    for (const bad of [
      { preferredMethod: "UPI", upi: { upiId: "asha@ybl", upiPin: "1234" } },
      { preferredMethod: "UPI", upi: { upiId: "asha@ybl" }, otp: "123456" },
      { preferredMethod: "BANK_TRANSFER", bank: { ...bank, netBankingPassword: "x" } },
      { preferredMethod: "BANK_TRANSFER", bank, cvv: "123" },
    ]) {
      expect(errorsOf(bad)._form).toMatch(/PIN, OTP or password/);
    }
  });

  it("does not echo the account number back in an error", () => {
    const errors = errorsOf({ preferredMethod: "BANK_TRANSFER", bank: { ...bank, accountNumber: "9999", confirmAccountNumber: "9999" } });
    expect(JSON.stringify(errors)).not.toContain("9999");
  });
});

describe("destinationLabel", () => {
  it("shows the bank and last four digits, or the masked UPI id", () => {
    expect(destinationLabel({ preferredMethod: "BANK_TRANSFER", bankName: "HDFC Bank", accountNumberLast4: "9012", upiIdMasked: null })).toBe("HDFC Bank XXXXXXXX9012");
    expect(destinationLabel({ preferredMethod: "UPI", bankName: null, accountNumberLast4: null, upiIdMasked: "as****@ybl" })).toBe("as****@ybl");
  });
});
