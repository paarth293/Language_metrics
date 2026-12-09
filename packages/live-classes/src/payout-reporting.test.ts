import { describe, expect, it } from "vitest";
import { csvCell, payoutsToCsv, PAYOUT_CSV_HEADER, type PayoutReportRow } from "./payout-reporting";

describe("csvCell", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell('Asha "AV" Verma, Jr')).toBe('"Asha ""AV"" Verma, Jr"');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
  });
  it("keeps formulas inert in a spreadsheet", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell("+91 98765")).toBe("'+91 98765");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
  });
  it("leaves numbers, negatives, dates and empties alone", () => {
    expect(csvCell(400)).toBe("400");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(null)).toBe("");
    expect(csvCell(new Date("2026-12-09T10:00:00Z"))).toBe("2026-12-09T10:00:00.000Z");
  });
});

describe("payoutsToCsv", () => {
  const row: PayoutReportRow = {
    id: "id-1", teacherId: "t", teacherName: "=cmd|' /C calc'!A0", teacherEmail: "a@b.co", payoutReference: "LMP-2026-000001", amount: 400, status: "PAID",
    methodLabel: "Bank transfer", destinationMasked: "HDFC Bank XXXXXXXX6789", utr: "UTR123456", paidAt: new Date("2026-12-09T10:00:00Z"),
    createdAt: new Date("2026-12-09T09:00:00Z"), receiptNumber: "LMR/2026-27/000001", hasReceipt: true, failureReason: null,
  };
  it("has the header, one line per payout, CRLF endings, and never exposes a full account number", () => {
    const csv = payoutsToCsv([row]);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe(PAYOUT_CSV_HEADER.join(","));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("LMP-2026-000001");
    expect(lines[1]).toContain("XXXXXXXX6789");
    expect(lines[1]).toContain("'=cmd");
  });
});
