import { describe, expect, it } from "vitest";
import { isUuid } from "./ids";

describe("isUuid", () => {
  it("accepts a UUID in either case", () => {
    expect(isUuid("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isUuid("AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE")).toBe(true);
  });

  it.each([
    "",
    "abc",
    "1",
    "11111111-1111-4111-8111-11111111111", // one character short
    "11111111-1111-4111-8111-1111111111111", // one character long
    "11111111111141118111111111111111", // no dashes
    "11111111-1111-4111-8111-11111111111g",
    " 11111111-1111-4111-8111-111111111111",
    "11111111-1111-4111-8111-111111111111\n",
    "../../etc/passwd",
  ])("rejects %j", (value) => {
    expect(isUuid(value)).toBe(false);
  });

  it("rejects values that are not strings", () => {
    expect(isUuid(undefined)).toBe(false);
    expect(isUuid(null)).toBe(false);
    expect(isUuid(42)).toBe(false);
    expect(isUuid({})).toBe(false);
  });
});
