import { describe, expect, it, vi } from "vitest";
import { withDbRetry } from "./index";

describe("withDbRetry", () => {
  it("retries once on transient connection errors and returns the second attempt", async () => {
    const err = Object.assign(new Error("Server has closed the connection."), { code: "P1017" });
    const fn = vi.fn().mockRejectedValueOnce(err).mockResolvedValueOnce("ok");

    await expect(withDbRetry(fn, { delayMs: 1 })).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("does not retry non-transient application errors", async () => {
    const err = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    const fn = vi.fn().mockRejectedValueOnce(err);

    await expect(withDbRetry(fn, { delayMs: 1 })).rejects.toThrow("Unique constraint failed");
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
